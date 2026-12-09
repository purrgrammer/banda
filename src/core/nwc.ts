/**
 * Nostr Wallet Connect (NIP-47): requests to a Lightning wallet and their answers, over relays neither trusts. The
 * connection string names the wallet and holds the key that speaks for the owner, so it is a credential. The protocol
 * is applesauce's (`applesauce-wallet-connect`): it builds a request as the wallet says it reads them (NIP-44, or NIP-04
 * for an older one) and reads the answer. The sockets are the daemon's pool (`relays.ts`), one for each relay.
 *
 * Each wallet the daemon asks has one line (`Line`): one subscription to the wallet's answers on each of its relays,
 * shared by every call, and how the wallet reads a request, learned once. A line is ready on a relay once that relay's
 * socket is open, the subscription has had everything stored (EOSE) and the wallet's way of reading is known; nothing is
 * sent through a relay the line is not ready on, so a call that never found one ready fails `Unreached` with no byte sent.
 * A line holds a copy of the key's bytes while it lives, and zeroes it when it closes: after a minute with nothing asked,
 * when the owner removes the wallet or changes its connection string, and when the daemon stops.
 *
 * What a failure means is its class, since a payment may hang on it: `Unreached`, the wallet never got the request (no
 * EVENT left the daemon); `WalletError`, it answered no; `Unanswered`, it may have acted and nobody knows.
 */
import { finalizeEvent, getPublicKey, type NostrEvent, verifyEvent } from "applesauce-core/helpers";
import { nip04, nip44 } from "applesauce-core/helpers/encryption";
import { normalizeURL } from "applesauce-core/helpers/url";
import type { PublishResponse } from "applesauce-relay";
import { WalletRequestFactory } from "applesauce-wallet-connect/factories";
import {
	getPreferredEncryption,
	getWalletRequestEncryption,
	getWalletResponseRequestId,
	getWalletSupport,
	isValidWalletResponse,
	unlockWalletResponse,
	WALLET_INFO_KIND,
	WALLET_RESPONSE_KIND,
} from "applesauce-wallet-connect/helpers";
import type { Subscription } from "rxjs";
import { relays as daemonRelays, type Relays, relayUrl } from "./relays.ts";

/** A wallet, as its connection string names it. */
export type Nwc = {
	/** The wallet's public key, hex. */
	readonly wallet: string;
	readonly relays: readonly string[];
	readonly secret: Uint8Array;
	/** The public key the connection speaks as: one for each connection string. */
	readonly client: string;
};

export class Unreached extends Error {}
export class Unanswered extends Error {}
export class WalletError extends Error {
	readonly code: string;
	constructor(code: string, message: string) {
		super(message);
		this.code = code;
	}
}

const HEX = /^[0-9a-f]{64}$/;
const MAX_RELAYS = 4;

/** The wallet a connection string names; undefined when it is not a whole one. */
export function nwcOf(text: string): Nwc | undefined {
	const match = /^nostr\+?walletconnect:(?:\/\/)?([0-9a-f]{64})\/?\?(.+)$/i.exec(text.trim());
	if (match === null) return undefined;
	const params = new URLSearchParams(match[2]);
	const secret = (params.get("secret") ?? "").toLowerCase();
	// one relay however it is written: `wss://a`, `wss://a/`, `wss://A:443` take one place, not three
	const relays = [
		...new Set(
			params
				.getAll("relay")
				.filter(relayUrl)
				.map((url) => normalizeURL(url)),
		),
	].slice(0, MAX_RELAYS);
	if (!HEX.test(secret) || relays.length === 0) return undefined;
	try {
		const key = new Uint8Array(Buffer.from(secret, "hex"));
		return { wallet: (match[1] as string).toLowerCase(), relays, secret: key, client: getPublicKey(key) };
	} catch {
		// not a key of the curve
		return undefined;
	}
}

// ---- lines

/** How long a line stays open with nothing asked through it: as long as a relay's socket. */
export const LINE_IDLE_MS = 60_000;
/** The wallets the daemon holds a line to at once; one nothing is asking gives up its place, the least used first. */
export const MAX_LINES = 16;
/** A socket heard from more recently than this is taken to be alive; one quieter is asked a cheap question first. */
export const QUIET_MS = 15_000;
/** How long that cheap question has to be answered, at most. */
export const PROBE_MS = 3_000;
/** How long a subscription has to get what is stored; one that never does is on a socket that only looks open. */
export const CONNECT_MS = 10_000;
/** The least wait before subscribing again after a relay dropped, on top of the pool's own. */
const RESUBSCRIBE_MS = 1_000;
/** How far a wallet's clock may be behind the daemon's, in seconds. */
const SKEW_S = 60;
/**
 * The least a request leaves the wallet before it expires, by the whole seconds its `expiration` is written in. One
 * with less is never sent: it would reach the wallet expired, and the owner be told a payment nobody made is unknown.
 */
const LEAST_MS = 1_000;
/** A filter that matches nothing: what a relay answers at once with EOSE. */
const NOTHING = { ids: ["0".repeat(64)], limit: 0 };

/** Where a line is on one relay: nothing open; asked to open; open and able to send; dropped; closed for good. */
export type LineState = "idle" | "connecting" | "ready" | "degraded" | "closed";
type Scheme = "nip44_v2" | "nip04";

/**
 * A call's one clock: when the owner is told the wallet did not answer, and when its request expires. Every wait of the
 * call ends with it; it is a timer, so nothing reads the time to know whether it passed.
 */
export class Clock {
	/** When it ends (ms): the request's expiration. */
	readonly at: number;
	#expired = false;
	readonly #timer: ReturnType<typeof setTimeout>;
	readonly #wakes = new Set<() => void>();

	constructor(ms: number) {
		this.at = Date.now() + ms;
		this.#timer = setTimeout(() => {
			this.#expired = true;
			for (const wake of [...this.#wakes]) wake();
		}, ms);
	}
	get expired(): boolean {
		return this.#expired;
	}
	/** Run `wake` when it ends; what it returns stops that. */
	on(wake: () => void): () => void {
		this.#wakes.add(wake);
		return () => this.#wakes.delete(wake);
	}
	stop(): void {
		clearTimeout(this.#timer);
		this.#wakes.clear();
	}
}

/** A request sent and not yet answered. */
type Sent = { readonly at: number; readonly answer: (event: NostrEvent) => void; readonly stop: () => void };

/** What signs and reads for a wallet, over the line's copy of the key; it has no way to give the key back. */
function signerOf(secret: Uint8Array, wallet: string) {
	let shared: Uint8Array | undefined;
	const conversation = (pubkey: string) => {
		if (pubkey !== wallet) throw new Error("a line speaks to its own wallet only");
		shared ??= nip44.getConversationKey(secret, wallet);
		return shared;
	};
	return {
		signer: {
			getPublicKey: async () => getPublicKey(secret),
			signEvent: async (draft: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(draft, secret),
			nip04: {
				encrypt: async (pubkey: string, text: string) => nip04.encrypt(secret, pubkey, text),
				decrypt: async (pubkey: string, text: string) => nip04.decrypt(secret, pubkey, text),
			},
			nip44: {
				encrypt: async (pubkey: string, text: string) => nip44.encrypt(text, conversation(pubkey)),
				decrypt: async (pubkey: string, text: string) => nip44.decrypt(text, conversation(pubkey)),
			},
			toJSON: () => ({}),
		},
		forget: () => shared?.fill(0),
	};
}

/** One wallet at one relay: the shared subscription to its answers there, and whether a request may go out by it. */
class Route {
	readonly url: string;
	#state: LineState = "idle";
	/** How the wallet reads a request, as its info event said; nip04 when it has none. */
	#scheme: Scheme | undefined;
	#held: ReturnType<Relays["hold"]>;
	#subscription: Subscription | undefined;
	#retry: ReturnType<typeof setTimeout> | undefined;
	#connecting: ReturnType<typeof setTimeout> | undefined;
	#probe: Promise<boolean> | undefined;
	/** The requests sent by this relay and not yet answered, by id. */
	readonly #sent = new Map<string, Sent>();
	readonly #line: Line;

	constructor(line: Line, url: string) {
		this.#line = line;
		this.url = url;
	}

	get state(): LineState {
		return this.#state;
	}
	get scheme(): Scheme | undefined {
		return this.#scheme;
	}

	#set(state: LineState) {
		if (this.#state === "closed") return;
		this.#state = state;
		this.#line.changed();
	}

	/** Open the subscription, if nothing is open or waiting to be. */
	open(): void {
		if (this.#state !== "idle") return;
		this.#subscribe();
	}

	#subscribe() {
		this.#retry = undefined;
		if (this.#state === "closed") return;
		this.#held ??= this.#line.relays.hold(this.url);
		const held = this.#held;
		if (held === undefined) return this.#set("idle");
		this.#set("connecting");
		const { wallet, client } = this.#line;
		const now = Math.floor(Date.now() / 1000);
		const filters: Record<string, unknown>[] = [
			{ kinds: [WALLET_RESPONSE_KIND], authors: [wallet], "#p": [client], since: now - SKEW_S },
			{ kinds: [WALLET_INFO_KIND], authors: [wallet], limit: 1 },
		];
		// what was sent before a drop may have been answered while nobody was listening: asked for by its id
		if (this.#sent.size > 0) {
			const since = Math.min(...[...this.#sent.values()].map(({ at }) => at)) - SKEW_S;
			filters.push({ kinds: [WALLET_RESPONSE_KIND], authors: [wallet], "#e": [...this.#sent.keys()], since });
		}
		let info: Scheme | undefined;
		clearTimeout(this.#connecting);
		this.#connecting = setTimeout(() => {
			if (this.#state !== "connecting" || this.#held !== held) return;
			this.#subscription?.unsubscribe();
			this.#line.relays.stale(held.relay);
			this.#dropped();
		}, CONNECT_MS);
		this.#subscription = held.relay.subscription(filters as never, { reconnect: false, resubscribe: false }).subscribe({
			next: (message: unknown) => {
				if (message === "EOSE") {
					if (this.#state !== "connecting") return;
					clearTimeout(this.#connecting);
					this.#scheme = info ?? "nip04";
					return this.#set("ready");
				}
				// anyone may write to a relay, and a relay may write anything: only what the wallet signed is heard
				const event = message as NostrEvent | null;
				if (typeof event !== "object" || event === null || event.pubkey !== wallet) return;
				try {
					if (!verifyEvent(event)) return;
					if (event.kind === WALLET_INFO_KIND) {
						const support = getWalletSupport(event);
						info = support ? getPreferredEncryption(support) : "nip04";
						// a new one counts from now; what is under way was asked as the wallet read then
						if (this.#state === "ready") this.#scheme = info;
					} else if (isValidWalletResponse(event)) {
						const id = getWalletResponseRequestId(event);
						if (id !== undefined) this.#sent.get(id)?.answer(event);
					}
				} catch {
					// what cannot be read is passed over, and the wait goes on
				}
			},
			error: () => this.#dropped(),
			complete: () => this.#dropped(),
		});
	}

	/** The relay dropped, or stopped listening: nothing goes out by it until it is subscribed again. */
	#dropped() {
		this.#subscription = undefined;
		if (this.#state === "closed") return;
		this.#set("degraded");
		this.#probe = undefined;
		// a relay the pool let go of is held again; one that only dropped opens again after the pool's wait
		if (this.#held !== undefined && !this.#line.relays.holds(this.#held.relay)) {
			this.#held.free();
			this.#held = undefined;
		}
		this.#retry ??= setTimeout(() => this.#subscribe(), RESUBSCRIBE_MS);
	}

	/**
	 * Whether a request may go out by this relay now: ready, and its socket heard from lately or answering a cheap
	 * question in time. One that does not answer is a socket that only looks open: the pool lets it go, and the route
	 * waits to be subscribed again.
	 */
	check(clock: Clock): Promise<boolean> {
		if (this.#state !== "ready" || this.#held === undefined) return Promise.resolve(false);
		const { relay } = this.#held;
		// the pool let it go: its socket is closed, whatever the subscription says
		if (!this.#line.relays.holds(relay)) {
			this.#subscription?.unsubscribe();
			this.#dropped();
			return Promise.resolve(false);
		}
		if (Date.now() - relay.lastMessageAt < QUIET_MS) return Promise.resolve(true);
		this.#probe ??= new Promise<boolean>((resolve) => {
			let asked: Subscription | undefined;
			let ended = false;
			const end = (alive: boolean) => {
				if (ended) return;
				ended = true;
				clearTimeout(timer);
				off();
				asked?.unsubscribe();
				this.#probe = undefined;
				if (!alive && this.#state === "ready") {
					this.#subscription?.unsubscribe();
					this.#line.relays.stale(relay);
					this.#dropped();
				}
				resolve(alive && this.#state === "ready");
			};
			const timer = setTimeout(() => end(false), PROBE_MS);
			const off = clock.on(() => end(false));
			asked = relay.req(NOTHING as never).subscribe({
				next: (message: { type?: string }) => {
					if (message.type === "EOSE" || message.type === "CLOSED") end(true);
				},
				error: () => end(false),
			});
			if (ended) asked.unsubscribe();
		});
		return this.#probe;
	}

	/**
	 * Send `request` by this relay, its answer read with `read`. Refused, nothing sent, when the route is not ready at
	 * this moment; from the moment it goes out, anything but the wallet's answer is `Unanswered`.
	 */
	send(
		request: NostrEvent,
		read: (event: NostrEvent) => Promise<unknown>,
		clock: Clock,
		signal: AbortSignal | undefined,
	): Promise<unknown> {
		const held = this.#held;
		if (this.#state !== "ready" || held === undefined)
			return Promise.reject(new Unreached("the wallet's relay could not be reached"));
		if (!held.relay.ready || !held.relay.connected || !this.#line.relays.holds(held.relay))
			return Promise.reject(new Unreached("the wallet's relay could not be reached"));
		return new Promise((resolve, reject) => {
			let settled = false;
			let publishing: Subscription | undefined;
			const end = (settle: () => void) => {
				if (settled) return;
				settled = true;
				off();
				signal?.removeEventListener("abort", unanswered);
				publishing?.unsubscribe();
				this.#sent.delete(request.id);
				settle();
			};
			const unanswered = () => end(() => reject(new Unanswered("the wallet did not answer")));
			const off = clock.on(unanswered);
			signal?.addEventListener("abort", unanswered);
			this.#sent.set(request.id, {
				at: request.created_at,
				answer: (event) => {
					read(event).then(
						(answer) => end(() => resolve(answer)),
						() => {
							// one its key cannot read is not its answer: the wait goes on
						},
					);
				},
				stop: unanswered,
			});
			// from here on the wallet may have it; the relay is ready, so the EVENT goes out as this is subscribed to
			this.#line.sending(this);
			publishing = held.relay.event(request).subscribe({
				// a relay may pass on what it says it refused: nobody knows, and its words go no further
				next: (said: PublishResponse) => {
					if (!said.ok) unanswered();
				},
				// one that says nothing of the request may still have passed it on: the wallet's answer is what counts
				error: () => {},
			});
		});
	}

	close(): void {
		this.#set("closed");
		this.#state = "closed";
		clearTimeout(this.#retry);
		clearTimeout(this.#connecting);
		this.#subscription?.unsubscribe();
		this.#subscription = undefined;
		this.#held?.free();
		this.#held = undefined;
		this.#scheme = undefined;
		// what was sent may have been acted on: nobody will hear now
		for (const { stop } of [...this.#sent.values()]) stop();
	}
}

/**
 * One wallet, for as long as the daemon asks it things: its routes, one for each relay the connection string names, and
 * a copy of the key's bytes, zeroed when it closes.
 */
export class Line {
	readonly wallet: string;
	readonly client: string;
	readonly urls: readonly string[];
	readonly relays: Relays;
	readonly #secret: Uint8Array;
	readonly #signer: ReturnType<typeof signerOf>;
	readonly #routes: Route[];
	readonly #lines: Lines;
	#closed = false;
	#calls = 0;
	#idle: ReturnType<typeof setTimeout> | undefined;
	usedAt = Date.now();
	readonly #waiting = new Set<() => void>();

	constructor(nwc: Nwc, relays: Relays, lines: Lines) {
		this.wallet = nwc.wallet;
		this.client = nwc.client;
		this.urls = [...nwc.relays];
		this.relays = relays;
		this.#lines = lines;
		this.#secret = new Uint8Array(nwc.secret);
		this.#signer = signerOf(this.#secret, nwc.wallet);
		this.#routes = this.urls.map((url) => new Route(this, url));
	}

	/** Where the line is: ready when any relay is; closed for good once closed. */
	get state(): LineState {
		if (this.#closed) return "closed";
		const states = this.#routes.map(({ state }) => state);
		for (const state of ["ready", "connecting", "degraded"] as const) if (states.includes(state)) return state;
		return "idle";
	}
	/** The state on each relay, for a test. */
	get states(): LineState[] {
		return this.#routes.map(({ state }) => state);
	}
	/** Whether the line still holds key bytes, for a test. */
	get holdsKey(): boolean {
		return this.#secret.some((byte) => byte !== 0);
	}
	get busy(): boolean {
		return this.#calls > 0;
	}
	/** A route moved: whoever waits for one to be ready looks again. */
	changed(): void {
		for (const wake of [...this.#waiting]) wake();
	}
	/** A request is about to go out by `route`: a test watches here. */
	sending(route: Route): void {
		this.#lines.onSend?.(this, route.url, route.state);
	}

	/** Ask the wallet: its answer, or the class of why not, by the call's one clock. */
	async ask(method: string, params: object, clock: Clock, signal: AbortSignal | undefined): Promise<unknown> {
		if (this.#closed) throw new Unreached("the wallet's line is closed");
		this.#calls += 1;
		clearTimeout(this.#idle);
		try {
			for (;;) {
				if (signal?.aborted) throw new Unreached("stopped");
				if (this.#closed) throw new Unreached("the wallet's line is closed");
				if (clock.expired) throw new Unreached("the wallet's relay could not be reached");
				for (const route of this.#routes) route.open();
				const route = this.#routes.find(({ state }) => state === "ready");
				if (route === undefined) {
					await this.#change(clock, signal);
					continue;
				}
				if (!(await route.check(clock))) continue;
				const scheme = route.scheme ?? "nip04";
				// the request expires when the caller gives up, in the whole seconds NIP-40 writes it in: a wallet that honours
				// it acts on it no later than the owner is told it did not answer
				const expires = Math.floor(clock.at / 1000);
				if (expires * 1000 - Date.now() < LEAST_MS) throw new Unreached("too little time left to ask");
				const request = await WalletRequestFactory.create(this.wallet, { method, params } as never, scheme)
					.expiration(expires)
					.as(this.#signer.signer as never)
					.sign();
				if (signal?.aborted) throw new Unreached("stopped");
				if (this.#closed) throw new Unreached("the wallet's line is closed");
				// the time signing took counts: in the same tick as the EVENT goes out, it still leaves the wallet a second
				if (clock.expired || expires * 1000 - Date.now() < LEAST_MS) throw new Unreached("too little time left to ask");
				// it may have dropped while the request was signed: then another is looked for, and nothing went out
				if (route.state !== "ready") continue;
				const read = getWalletRequestEncryption(request) === "nip44_v2" ? "nip44" : "nip04";
				const answer = (await route.send(
					request,
					async (event) => {
						if (!verifyEvent(event)) throw new Error("not the wallet's");
						const answer = await unlockWalletResponse(event as never, this.#signer.signer as never, read);
						// an answer of another method says nothing of this one, neither done nor not: it is passed over like
						// noise, and a silence it leaves is the wallet's silence, which a payment looks up
						if ((answer as { result_type?: unknown }).result_type !== method)
							throw new Error("an answer of another method");
						return answer;
					},
					clock,
					signal,
				)) as { error?: { code?: unknown; type?: unknown; message?: unknown } | null; result?: unknown };
				if (answer.error)
					throw new WalletError(
						// NIP-47 names it `code`; applesauce's own wallets, `type`
						String(answer.error.code ?? answer.error.type ?? "OTHER"),
						String(answer.error.message ?? "it gave no reason").slice(0, 300),
					);
				return answer.result;
			}
		} finally {
			this.#calls -= 1;
			this.usedAt = Date.now();
			if (this.#calls === 0 && !this.#closed) this.#idle = setTimeout(() => this.close(), this.#lines.idle);
		}
	}

	/** Until a route moves, the deadline passes or the caller stops. */
	#change(clock: Clock, signal: AbortSignal | undefined): Promise<void> {
		return new Promise((resolve) => {
			const wake = () => {
				off();
				signal?.removeEventListener("abort", wake);
				this.#waiting.delete(wake);
				resolve();
			};
			const off = clock.on(wake);
			signal?.addEventListener("abort", wake);
			this.#waiting.add(wake);
		});
	}

	/** Close for good: every subscription, and the key's bytes zeroed. A call under way ends as what it was. */
	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		clearTimeout(this.#idle);
		for (const route of this.#routes) route.close();
		this.#signer.forget();
		this.#secret.fill(0);
		this.#lines.forget(this);
		this.changed();
	}
}

/** The lines over one pool of relays, by the public key each connection speaks as. */
export class Lines {
	readonly #relays: Relays;
	readonly #lines = new Map<string, Line>();
	readonly idle: number;
	/** Called as each request goes out, for a test. */
	onSend: ((line: Line, url: string, state: LineState) => void) | undefined;

	constructor(relays: Relays, idle = LINE_IDLE_MS) {
		this.#relays = relays;
		this.idle = idle;
	}

	/** `nwc`'s line, opened if there is none; undefined with every place taken by a line in use. */
	line(nwc: Nwc): Line | undefined {
		const known = this.#lines.get(nwc.client);
		const same = known?.wallet === nwc.wallet && known.urls.join(" ") === nwc.relays.join(" ");
		if (known !== undefined && same) return known;
		// the connection string changed: what was held for the old one goes
		known?.close();
		if (this.#lines.size >= MAX_LINES) {
			const free = [...this.#lines.values()].filter((line) => !line.busy).sort((a, b) => a.usedAt - b.usedAt)[0];
			if (free === undefined) return undefined;
			free.close();
		}
		const line = new Line(nwc, this.#relays, this);
		this.#lines.set(nwc.client, line);
		return line;
	}

	/** The line the connection speaking as `client` has, if any. */
	get(client: string): Line | undefined {
		return this.#lines.get(client);
	}
	get all(): Line[] {
		return [...this.#lines.values()];
	}

	forget(line: Line): void {
		if (this.#lines.get(line.client) === line) this.#lines.delete(line.client);
	}

	close(): void {
		for (const line of [...this.#lines.values()]) line.close();
	}
}

const pools = new Map<Relays, Lines>();

/** The lines over `relays`, closed with them. */
export function linesOf(relays: Relays): Lines {
	let lines = pools.get(relays);
	if (lines === undefined) {
		const made = new Lines(relays, relays.idle);
		lines = made;
		pools.set(relays, made);
		relays.closing(() => {
			made.close();
			pools.delete(relays);
		});
	}
	return lines;
}

/** Close the line a connection string has, wherever it is: the owner removed it or gave another. */
export function endWallet(text: string): void {
	const nwc = nwcOf(text);
	if (nwc === undefined) return;
	nwc.secret.fill(0);
	for (const lines of pools.values()) lines.get(nwc.client)?.close();
}

// ---- one request

export type Asking = {
	readonly signal?: AbortSignal | undefined;
	/** How long the wallet has to answer. */
	readonly ms?: number;
	/** The relays to ask through: the daemon's, unless a test stands in for them. */
	readonly relays?: Relays;
};

/** Ask `nwc`'s wallet for `method`: its result. */
export async function askWallet(nwc: Nwc, method: string, params: object, asking: Asking = {}): Promise<unknown> {
	const { signal, ms = 30_000, relays = daemonRelays() } = asking;
	const free = await relays.turn(nwc.client, ms, signal);
	if (free === undefined) throw new Unreached(signal?.aborted ? "stopped" : "the wallet is busy");
	try {
		const line = linesOf(relays).line(nwc);
		if (line === undefined) throw new Unreached("the daemon is asking too many wallets at once");
		// one clock for the call: the owner is told it went unanswered when it ends, and the request expires by then
		const clock = new Clock(ms);
		try {
			return await line.ask(method, params, clock, signal);
		} finally {
			clock.stop();
		}
	} finally {
		free();
	}
}
