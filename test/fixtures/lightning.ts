/** A relay with one Lightning wallet behind it, speaking Nostr Wallet Connect in this process: no network. */
import { randomBytes } from "node:crypto";
import { finalizeEvent, getPublicKey, type NostrEvent } from "applesauce-core/helpers";
import { Relays } from "../../src/core/relays.ts";
import { conversationKey, decrypt04, decrypt44, encrypt04, encrypt44 } from "./cipher.ts";

export const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const WALLET = new Uint8Array(Buffer.from("11".repeat(32), "hex"));
const CLIENT = new Uint8Array(Buffer.from("22".repeat(32), "hex"));
export const walletKey = getPublicKey(WALLET);
export const clientKey = getPublicKey(CLIENT);
export const TOKEN = `nostr+walletconnect://${walletKey}?relay=wss%3A%2F%2Frelay.example&secret=${hex(CLIENT)}`;

/** An invoice of BOLT 11's bytes: 1,500 sats, "Museum ticket", payable for an hour from now. */
export function invoice(madeAt = Math.floor(Date.now() / 1000)): string {
	const alphabet = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
	const words: number[] = [];
	for (let n = 6; n >= 0; n--) words.push(Math.floor(madeAt / 32 ** n) % 32);
	const bits = [...Buffer.from("Museum ticket")].map((byte) => byte.toString(2).padStart(8, "0")).join("");
	const note = (bits.match(/.{1,5}/g) ?? []).map((five) => Number.parseInt(five.padEnd(5, "0"), 2));
	words.push(alphabet.indexOf("d"), Math.floor(note.length / 32), note.length % 32, ...note, ...Array(104).fill(0));
	const prefix = "lnbc15u";
	const values = [...prefix].map((each) => each.charCodeAt(0));
	const polymod = (all: readonly number[]) => {
		const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
		let sum = 1;
		for (const value of all) {
			const top = sum >>> 25;
			sum = ((sum & 0x1ffffff) << 5) ^ value;
			for (const [bit, generator] of generators.entries()) if ((top >>> bit) & 1) sum ^= generator;
		}
		return sum;
	};
	const sum = polymod([...values.map((v) => v >>> 5), 0, ...values.map((v) => v & 31), ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
	for (let n = 5; n >= 0; n--) words.push((sum >>> (5 * n)) & 31);
	return `${prefix}1${words.map((word) => alphabet[word]).join("")}`;
}

export type Request = { method: string; params: Record<string, unknown> };
/**
 * What the wallet does with a request: its answer (of the method asked, unless it names another), nothing at all, a
 * stranger's answer in its place, an answer under its name that it never signed, or the relay's lie.
 */
export type Does = (
	request: Request,
) =>
	| { result_type?: string; result?: unknown; error?: { code: string; message: string } }
	| "silent"
	| "forged"
	| "posed"
	| "refused";

type Frame = [type: string, ...rest: unknown[]];
/** A socket as the relay holds it: what the daemon sent through it, and whether it is still open. */
export type FakeSocket = {
	readonly url: string;
	readonly frames: Frame[];
	open: boolean;
	/** Write `message` to the daemon as the relay would, JSON unless it is text already. */
	say(message: unknown, after?: number): void;
};
type Filter = { kinds?: number[]; authors?: string[]; ids?: string[]; since?: number; limit?: number } & {
	[tag: `#${string}`]: string[] | undefined;
};
const matches = (filter: Filter, event: NostrEvent) =>
	(filter.kinds === undefined || filter.kinds.includes(event.kind)) &&
	(filter.authors === undefined || filter.authors.includes(event.pubkey)) &&
	(filter.ids === undefined || filter.ids.includes(event.id)) &&
	(filter.since === undefined || event.created_at >= filter.since) &&
	Object.entries(filter).every(
		([key, values]) =>
			!key.startsWith("#") ||
			event.tags.some(([name, value]) => name === key.slice(1) && (values as string[]).includes(value as string)),
	);

export type FakeRelay = {
	/** The daemon's relays, opening this one whatever the address. */
	readonly relays: Relays;
	/** What opens a socket to it. */
	readonly socket: typeof WebSocket;
	/** Every socket the daemon opened, in order. */
	readonly sockets: FakeSocket[];
	/** The requests that reached the wallet, as they were sent. */
	readonly requests: NostrEvent[];
	/** Whether the relay can be reached: a socket opened while it is down fails. */
	down: boolean;
	/** The relay cuts every socket it holds, as a network does. */
	drop(): void;
	/** The relay keeps its sockets open and says nothing more on them: a socket that only looks alive. */
	mute: boolean;
	/** The wallet answers `request` now, as it does in `does`: stored, and given to whoever listens for it. */
	answer(request: NostrEvent, answer: { result?: unknown; error?: { code: string; message: string } }): void;
	/** The relay sends `frame(id)` on every subscription it holds, whatever it is. */
	junk(frame: (id: string) => unknown): void;
	/** The wallet says anew how it reads a request. */
	inform(scheme: Scheme): void;
	/** Called with every frame a socket sends, as it is sent. */
	onFrame: ((frame: Frame) => void) | undefined;
};

/** How the wallet says it reads a request; `none`, a wallet that says nothing. */
type Scheme = "nip44_v2" | "nip04" | "none";

/** A relay with one wallet behind it. */
export function fakeRelay(
	does: Does,
	asked: Request[] = [],
	{
		down = false,
		scheme = "nip44_v2" as Scheme,
		idle,
		lag = 0,
		noise = () => [],
	}: {
		down?: boolean;
		scheme?: Scheme;
		idle?: number;
		/** How long the relay takes to give what it stored: the wallet's info, and the end of it. */
		lag?: number;
		/** What the relay writes to a subscription before the wallet's answer, as it goes on the wire, whatever it is. */
		noise?: (subscription: string) => string[];
	} = {},
): FakeRelay {
	const sockets: (FakeSocket & {
		cut(): void;
		readonly subscribed: Map<string, Filter[]>;
	})[] = [];
	const requests: NostrEvent[] = [];
	const at = Math.floor(Date.now() / 1000);
	// the wallet ciphers on its own: nothing of what the daemon ciphers with
	const shared = conversationKey(WALLET, clientKey);
	const infoOf = (scheme: Scheme, created = at) =>
		finalizeEvent(
			{
				kind: 13194,
				created_at: created,
				tags: scheme === "nip04" ? [] : [["encryption", "nip44_v2 nip04"]],
				content: "pay_invoice get_balance make_invoice lookup_invoice list_transactions get_info",
			},
			WALLET,
		);
	const info = infoOf(scheme);
	const stored: NostrEvent[] = scheme === "none" ? [] : [info];

	// what rxjs asks of a WebSocket
	class Socket {
		readyState = 0;
		onopen: ((event: unknown) => void) | null = null;
		onerror: ((event: unknown) => void) | null = null;
		onclose: ((event: unknown) => void) | null = null;
		onmessage: ((event: unknown) => void) | null = null;
		readonly frames: Frame[] = [];
		readonly subscribed = new Map<string, Filter[]>();
		readonly url: string;

		constructor(url: string) {
			this.url = url;
			sockets.push(this);
			queueMicrotask(() => {
				if (this.readyState !== 0) return;
				if (fake.down) return this.cut();
				this.readyState = 1;
				this.onopen?.({ type: "open" });
			});
		}
		get open() {
			return this.readyState === 1;
		}
		cut() {
			if (this.readyState > 1) return;
			const opened = this.readyState === 1;
			this.readyState = 3;
			if (!opened) this.onerror?.({ type: "error" });
			this.onclose?.({ type: "close", wasClean: false, code: 1006, reason: "" });
		}
		close() {
			if (this.readyState > 1) return;
			this.readyState = 3;
			queueMicrotask(() => this.onclose?.({ type: "close", wasClean: true, code: 1000, reason: "" }));
		}
		say(message: unknown, after = 0) {
			const data = typeof message === "string" ? message : JSON.stringify(message);
			const say = () => this.open && !fake.mute && this.onmessage?.({ data });
			if (after > 0) setTimeout(say, after);
			else queueMicrotask(say);
		}
		send(data: string) {
			const frame = JSON.parse(data) as Frame;
			this.frames.push(frame);
			fake.onFrame?.(frame);
			const [type, about, ...filters] = frame;
			if (type === "CLOSE") this.subscribed.delete(String(about));
			if (type === "REQ") {
				const wanted = filters as Filter[];
				this.subscribed.set(String(about), wanted);
				for (const event of stored)
					if (wanted.some((filter) => filter.limit !== 0 && matches(filter, event)))
						this.say(["EVENT", about, event], lag);
				this.say(["EOSE", about], lag);
			}
			if (type !== "EVENT") return;
			const event = about as NostrEvent;
			const old = event.tags.some(([name, value]) => name === "encryption" && value === "nip04");
			const request = JSON.parse(
				old ? decrypt04(WALLET, clientKey, event.content) : decrypt44(shared, event.content),
			) as Request;
			asked.push(request);
			requests.push(event);
			const answer = does(request);
			// the relay passed it on, and says it did not
			if (answer === "refused") return this.say(["OK", event.id, false, "blocked: not for you"]);
			this.say(["OK", event.id, true, ""]);
			if (answer === "silent") return;
			publish(answerOf(event, answer));
		}
	}

	/** The wallet's answer to `event`, as it signs it; a stranger's, or one under its name it never signed, for a lie. */
	const answerOf = (event: NostrEvent, answer: Exclude<ReturnType<Does>, "silent" | "refused">): NostrEvent => {
		const old = event.tags.some(([name, value]) => name === "encryption" && value === "nip04");
		const request = JSON.parse(
			old ? decrypt04(WALLET, clientKey, event.content) : decrypt44(shared, event.content),
		) as Request;
		const forged = answer === "forged" || answer === "posed";
		const text = JSON.stringify({
			result_type: request.method,
			...(forged ? { result: { preimage: "00" } } : answer),
		});
		const signed = finalizeEvent(
			{
				kind: 23195,
				created_at: Math.floor(Date.now() / 1000),
				tags: [
					["p", clientKey],
					["e", event.id],
				],
				content: old ? encrypt04(WALLET, clientKey, text) : encrypt44(shared, text),
			},
			forged ? new Uint8Array(randomBytes(32)) : WALLET,
		);
		// a copy: the signing marks its event as checked, and one off the wire carries no such mark
		return { ...signed, ...(answer === "posed" ? { pubkey: walletKey } : {}) };
	};
	/** Kept by the relay, and given to every subscription that wants it. */
	const publish = (event: NostrEvent) => {
		stored.push(event);
		for (const socket of sockets)
			for (const [id, filters] of socket.subscribed)
				if (filters.some((filter) => matches(filter, event))) {
					// what else the relay writes, before an answer
					if (event.kind === 23195) for (const each of noise(id)) socket.say(each);
					socket.say(["EVENT", id, event]);
				}
	};

	const fake: FakeRelay = {
		relays: new Relays({
			WebSocket: Socket as unknown as typeof WebSocket,
			...(idle === undefined ? {} : { idle }),
		}),
		socket: Socket as unknown as typeof WebSocket,
		sockets,
		requests,
		down,
		drop: () => {
			for (const socket of sockets) socket.cut();
		},
		mute: false,
		answer: (request, answer) => publish(answerOf(request, answer)),
		junk: (frame) => {
			for (const socket of sockets) for (const id of socket.subscribed.keys()) socket.say(frame(id));
		},
		inform: (scheme) => publish(infoOf(scheme, Math.floor(Date.now() / 1000) + 1)),
		onFrame: undefined,
	};
	return fake;
}

/** The daemon's relays over a relay with one wallet behind it; `down`, one that cannot be reached. */
export const relay = (does: Does, asked: Request[] = [], down = false): Relays =>
	fakeRelay(does, asked, { down }).relays;
