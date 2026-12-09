/**
 * Nostr Wallet Connect (NIP-47): one request to a Lightning wallet and its answer, over a relay neither trusts. The
 * connection string names the wallet and holds the key that speaks for the owner, so it is a credential: the daemon reads
 * it for a call and nothing here keeps it. The protocol is applesauce's (`applesauce-wallet-connect`): it builds,
 * encrypts and signs the request as the wallet says it reads them (NIP-44, or NIP-04 for an older one), and checks and
 * reads the answer. The sockets are the daemon's pool (`relays.ts`), one for each relay; a call's client lives as long
 * as the call, so a key is never held by what outlives it.
 *
 * What a failure means is its class, since a payment may hang on it: `Unreached`, the wallet never got the request;
 * `WalletError`, it answered no; `Unanswered`, it may have acted and nobody knows.
 */
import { inspect } from "node:util";
import { getPublicKey } from "applesauce-core/helpers";
import { normalizeURL } from "applesauce-core/helpers/url";
import type { PublishResponse } from "applesauce-relay";
import { WalletConnect } from "applesauce-wallet-connect";
import { WalletRequestFactory } from "applesauce-wallet-connect/factories";
import {
	getPreferredEncryption,
	getWalletResponseRequestId,
	getWalletSupport,
	isValidWalletResponse,
	type TWalletMethod,
	WALLET_INFO_KIND,
	WALLET_RESPONSE_KIND,
	type WalletResponseEvent,
} from "applesauce-wallet-connect/helpers";
import {
	catchError,
	defer,
	EMPTY,
	filter,
	first,
	from,
	ignoreElements,
	map,
	merge,
	mergeMap,
	type Observable,
	share,
	switchMap,
	tap,
	timeout,
} from "rxjs";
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

// ---- one request

export type Asking = {
	readonly signal?: AbortSignal | undefined;
	/** How long the wallet has to answer. */
	readonly ms?: number;
	/** The relays to ask through: the daemon's, unless a test stands in for them. */
	readonly relays?: Relays;
};

/** A relay's word that it did not take the request. It may have passed it on all the same. */
class Refused extends Error {}

/**
 * The least a request leaves the wallet before it expires, by the whole seconds its `expiration` is written in. One
 * with less is never sent: it would reach the wallet expired, and the owner be told a payment nobody made is unknown.
 */
const LEAST_MS = 1_000;

/** What a wallet signed, off a relay that may write anything. */
function signedBy(wallet: string, event: unknown, verify: (event: never) => boolean): boolean {
	try {
		return (
			typeof event === "object" &&
			event !== null &&
			(event as { pubkey?: unknown }).pubkey === wallet &&
			verify(event as never)
		);
	} catch {
		return false;
	}
}

/**
 * applesauce's client, asking as a payment has to be asked. Its own `genericCall` cannot do three things a payment
 * hangs on, so this one replaces it: the request says when it expires, no later than the owner is told the wallet did
 * not answer, which narrows the time a wallet that honours it (NIP-40, by its own clock) can act on it unseen; what is
 * not the wallet's answer to this request (another's signature, bytes its key cannot read, a frame that is no event,
 * an answer to another method) is passed over and the wait goes on; and the subscription is this call's own, closed
 * when it ends. The expiration is a narrowing, not a guarantee: what keeps a payment from being told unpaid when it was
 * paid is `lightning.ts`, which asks the wallet's record after any silence and never sends again on an unknown.
 */
export class Client extends WalletConnect<TWalletMethod> {
	// the key stays out of every way of printing the client: applesauce's own `toJSON` gives it in hex
	override toJSON() {
		return { service: this.service } as unknown as ReturnType<WalletConnect["toJSON"]>;
	}
	override toString() {
		return `WalletConnect(${this.service ?? ""})`;
	}
	[inspect.custom]() {
		return this.toString();
	}

	override genericCall<Method extends TWalletMethod>(
		method: Method["method"],
		params: Method["request"]["params"],
		options: { timeout?: number } = {},
	): Observable<Method["response"] | Method["error"]> {
		const wallet = this.service;
		if (wallet === undefined) throw new Error("WalletConnect is not connected to a service");
		const ms = options.timeout ?? this.defaultTimeout;
		let asked: string | undefined;
		// one clock for the call: the owner is told it went unanswered at the deadline, and the request expires by then,
		// in the whole seconds NIP-40 writes it in
		let deadline = Date.now() + ms;
		const heard = defer(() =>
			from(
				this.subscriptionMethod(this.relays, [
					{ kinds: [WALLET_RESPONSE_KIND], authors: [wallet], "#p": [getPublicKey(this.secret)] },
					{ kinds: [WALLET_INFO_KIND], authors: [wallet], limit: 1 },
				]),
			),
		).pipe(
			// anyone may write to a relay, and a relay may write anything: only what the wallet signed is heard
			filter((event) =>
				typeof event === "string" ? event === "EOSE" : signedBy(wallet, event, (each) => this.verifyEvent(each)),
			),
			share(),
		);
		const answers = heard.pipe(
			filter((event): event is WalletResponseEvent => typeof event !== "string" && isValidWalletResponse(event)),
			filter((event) => getWalletResponseRequestId(event) === asked),
			mergeMap((event) => this.handleResponseEvent<Method>(event).catch(() => undefined)),
			// an answer of another method says nothing of this one, neither done nor not: it is passed over like noise, and
			// a silence it leaves is the wallet's silence, which a payment looks up
			filter(
				(answer): answer is Awaited<ReturnType<typeof this.handleResponseEvent<Method>>> =>
					answer !== undefined && answer.result_type === method,
			),
		);
		const ask = heard.pipe(
			// how the wallet reads a request: its info event says, and one with none is an older wallet
			first((event) => typeof event === "string" || event.kind === WALLET_INFO_KIND),
			map((event) => (typeof event === "string" ? null : getWalletSupport(event))),
			switchMap((support) => {
				const expires = Math.floor(deadline / 1000);
				// too late to ask: nothing is sent, so the call is Unreached (another relay may be tried, with its own time)
				if (expires * 1000 - Date.now() < LEAST_MS) throw new Error("too little time left to ask");
				return WalletRequestFactory.create(
					wallet,
					{ method, params },
					support ? getPreferredEncryption(support) : "nip04",
				)
					.expiration(expires)
					.as(this.signer)
					.sign();
			}),
			tap((request) => {
				asked = request.id;
			}),
			switchMap((request) => from(this.publishMethod(this.relays, request))),
			ignoreElements(),
		);
		// the answers first: the subscription is open before anything is asked
		return defer(() => {
			deadline = Date.now() + ms;
			return merge(answers, ask).pipe(timeout({ first: new Date(deadline) }));
		});
	}
}

/** Ask `nwc`'s wallet for `method`: its result. Another relay is tried only while the request was never sent. */
export async function askWallet(nwc: Nwc, method: string, params: object, asking: Asking = {}): Promise<unknown> {
	const { signal, ms = 30_000, relays = daemonRelays() } = asking;
	const free = await relays.turn(nwc.client, ms, signal);
	if (free === undefined) throw new Unreached(signal?.aborted ? "stopped" : "the wallet is busy");
	try {
		let unreached: Unreached | undefined;
		for (const relay of nwc.relays)
			try {
				return await askAt(relay, nwc, method, params, { signal, ms, relays });
			} catch (error) {
				if (!(error instanceof Unreached) || signal?.aborted) throw error;
				unreached = error;
			}
		throw unreached ?? new Unreached("the wallet has no relay");
	} finally {
		free();
	}
}

function askAt(
	url: string,
	nwc: Nwc,
	method: string,
	params: object,
	{ signal, ms, relays }: { signal: AbortSignal | undefined; ms: number; relays: Relays },
): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const held = relays.hold(url);
		if (held === undefined) return reject(new Unreached("the wallet's relay is not one the daemon speaks to"));
		const { relay, free } = held;
		let sent = false;
		let asking: { unsubscribe: () => void } | undefined;
		let ended = false;
		const end = (settle: () => void) => {
			if (ended) return;
			ended = true;
			signal?.removeEventListener("abort", stopped);
			asking?.unsubscribe();
			free();
			settle();
		};
		const fail = (why: string) =>
			end(() => reject(sent ? new Unanswered("the wallet did not answer") : new Unreached(why)));
		const stopped = () => fail("stopped");
		if (signal?.aborted) return stopped();
		// one that dropped is waiting to be tried again: nothing is asked of it meanwhile
		if (!relay.ready) return fail("the wallet's relay could not be reached");
		signal?.addEventListener("abort", stopped);

		const client = new Client({
			secret: nwc.secret,
			service: nwc.wallet,
			// the owner's connection string names the relays: none the wallet names is taken
			relays: [url],
			acceptRelayHint: false,
			subscriptionMethod: (_relays, filters) => relay.subscription(filters, { reconnect: false, resubscribe: false }),
			publishMethod: (_relays, event) =>
				defer(() => {
					// from here on the wallet may have it
					sent = true;
					return relay.event(event);
				}).pipe(
					// a relay may pass on what it says it refused: nobody knows, and its words go no further
					tap((said: PublishResponse) => {
						if (!said.ok) throw new Refused();
					}),
					// one that says nothing of the request may still have passed it on: the wallet's answer is what counts
					catchError((error: unknown) => {
						if (error instanceof Refused) throw error;
						return relay.connected ? EMPTY : Promise.reject(error);
					}),
				),
		});
		asking = client.genericCall<TWalletMethod>(method, params, { timeout: ms }).subscribe({
			next: ({
				error,
				result,
			}: {
				error: { code?: unknown; type?: unknown; message?: unknown } | null;
				result: unknown;
			}) =>
				end(() =>
					error
						? reject(
								new WalletError(
									// NIP-47 names it `code`; applesauce's own wallets, `type`
									String(error.code ?? error.type ?? "OTHER"),
									String(error.message ?? "it gave no reason").slice(0, 300),
								),
							)
						: resolve(result),
				),
			error: () => fail("the wallet's relay could not be reached"),
			complete: () => fail("the wallet's relay closed"),
		});
		// one that settled as it was subscribed to
		if (ended) asking.unsubscribe();
	});
}
