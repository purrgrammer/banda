/**
 * Nostr Wallet Connect (NIP-47): one request to a Lightning wallet and its answer, over a relay neither trusts. The
 * connection string names the wallet and holds the key that speaks for the owner, so it is a credential: the daemon reads
 * it for a call and nothing here keeps it. Requests are encrypted as the wallet says it reads them (NIP-44, or NIP-04 for
 * an older one); an answer counts only when the wallet signed it, for this request.
 *
 * What a failure means is its class, since a payment may hang on it: `Unreached`, the wallet never got the request;
 * `WalletError`, it answered no; `Unanswered`, it may have acted and nobody knows.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { schnorr, secp256k1 } from "@noble/curves/secp256k1.js";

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
/** What one message of a relay may weigh. */
const MAX_MESSAGE = 1_000_000;

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const bytesOf = (text: string) => new Uint8Array(Buffer.from(text, "hex"));

/** A relay the daemon may speak to: over TLS, or on this computer. */
function relayUrl(text: string): boolean {
	try {
		const url = new URL(text);
		const here = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
		return !url.username && !url.password && (url.protocol === "wss:" || (url.protocol === "ws:" && here));
	} catch {
		return false;
	}
}

/** The wallet a connection string names; undefined when it is not a whole one. */
export function nwcOf(text: string): Nwc | undefined {
	const match = /^nostr\+?walletconnect:(?:\/\/)?([0-9a-f]{64})\/?\?(.+)$/i.exec(text.trim());
	if (match === null) return undefined;
	const params = new URLSearchParams(match[2]);
	const secret = (params.get("secret") ?? "").toLowerCase();
	const relays = [...new Set(params.getAll("relay"))].filter(relayUrl).slice(0, MAX_RELAYS);
	if (!HEX.test(secret) || relays.length === 0) return undefined;
	try {
		const key = bytesOf(secret);
		return { wallet: (match[1] as string).toLowerCase(), relays, secret: key, client: hex(schnorr.getPublicKey(key)) };
	} catch {
		// not a key of the curve
		return undefined;
	}
}

// ---- encryption

/** What two keys share: the x coordinate of their point, unhashed. */
const sharedOf = (secret: Uint8Array, other: string) =>
	secp256k1.getSharedSecret(secret, bytesOf(`02${other}`)).subarray(1, 33);

/** The NIP-44 key of two parties' conversation. */
export const conversationKey = (secret: Uint8Array, other: string): Uint8Array =>
	createHmac("sha256", "nip44-v2").update(sharedOf(secret, other)).digest();

const keysOf = (conversation: Uint8Array, nonce: Uint8Array) => {
	// HKDF's expand alone: the conversation's key is already its extract
	const blocks: Buffer[] = [];
	for (let n = 1; n <= 3; n++)
		blocks.push(
			createHmac("sha256", conversation)
				.update(blocks.at(-1) ?? "")
				.update(nonce)
				.update(Uint8Array.of(n))
				.digest(),
		);
	const all = Buffer.concat(blocks);
	return { key: all.subarray(0, 32), nonce: all.subarray(32, 44), mac: all.subarray(44, 76) };
};

/** ChaCha20 from its first block: Node's nonce is the counter, then the nonce. */
const chacha = (key: Uint8Array, nonce: Uint8Array, data: Uint8Array) =>
	createCipheriv("chacha20", key, Buffer.concat([Buffer.alloc(4), nonce])).update(data);

const paddedLength = (length: number) => {
	if (length <= 32) return 32;
	const power = 2 ** (Math.floor(Math.log2(length - 1)) + 1);
	const chunk = power <= 256 ? 32 : power / 8;
	return chunk * (Math.floor((length - 1) / chunk) + 1);
};

const macOf = (key: Uint8Array, nonce: Uint8Array, data: Uint8Array) =>
	createHmac("sha256", key).update(nonce).update(data).digest();

export function encrypt44(conversation: Uint8Array, text: string, nonce: Uint8Array = randomBytes(32)): string {
	const plain = Buffer.from(text, "utf8");
	if (plain.length < 1 || plain.length > 65_535) throw new Error("the request is too large");
	const padded = Buffer.alloc(2 + paddedLength(plain.length));
	padded.writeUInt16BE(plain.length);
	plain.copy(padded, 2);
	const keys = keysOf(conversation, nonce);
	const data = chacha(keys.key, keys.nonce, padded);
	return Buffer.concat([Uint8Array.of(2), nonce, data, macOf(keys.mac, nonce, data)]).toString("base64");
}

export function decrypt44(conversation: Uint8Array, payload: string): string {
	const all = Buffer.from(payload, "base64");
	if (payload.startsWith("#") || all.length < 99 || all[0] !== 2) throw new Error("not a NIP-44 message");
	const nonce = all.subarray(1, 33);
	const data = all.subarray(33, -32);
	const keys = keysOf(conversation, nonce);
	if (!timingSafeEqual(macOf(keys.mac, nonce, data), all.subarray(-32))) throw new Error("not from this conversation");
	const padded = chacha(keys.key, keys.nonce, data);
	const short = padded.readUInt16BE();
	const [from, length] = short === 0 ? [6, padded.readUInt32BE(2)] : [2, short];
	const plain = padded.subarray(from, from + length);
	if (length === 0 || plain.length !== length || padded.length !== from + paddedLength(length))
		throw new Error("a message badly padded");
	return plain.toString("utf8");
}

function encrypt04(shared: Uint8Array, text: string): string {
	const iv = randomBytes(16);
	const cipher = createCipheriv("aes-256-cbc", shared, iv);
	const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
	return `${data.toString("base64")}?iv=${iv.toString("base64")}`;
}

function decrypt04(shared: Uint8Array, payload: string): string {
	const [data = "", iv = ""] = payload.split("?iv=");
	const cipher = createDecipheriv("aes-256-cbc", shared, Buffer.from(iv, "base64"));
	return Buffer.concat([cipher.update(Buffer.from(data, "base64")), cipher.final()]).toString("utf8");
}

// ---- events

type Event = {
	readonly id: string;
	readonly pubkey: string;
	readonly created_at: number;
	readonly kind: number;
	readonly tags: readonly (readonly string[])[];
	readonly content: string;
	readonly sig: string;
};

const idOf = (event: Omit<Event, "id" | "sig">) =>
	createHash("sha256")
		.update(JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]))
		.digest("hex");

export function signed(secret: Uint8Array, event: Pick<Event, "kind" | "tags" | "content" | "created_at">): Event {
	const whole = { ...event, pubkey: hex(schnorr.getPublicKey(secret)) };
	const id = idOf(whole);
	return { ...whole, id, sig: hex(schnorr.sign(bytesOf(id), secret)) };
}

/** Whether `value` is an event of `kind` that `author` signed. */
function isFrom(value: unknown, author: string, kind: number): value is Event {
	const event = value as Event | null;
	try {
		return (
			event?.pubkey === author &&
			event.kind === kind &&
			typeof event.content === "string" &&
			Array.isArray(event.tags) &&
			idOf(event) === event.id &&
			schnorr.verify(bytesOf(event.sig), bytesOf(event.id), bytesOf(author))
		);
	} catch {
		return false;
	}
}

// ---- one request

/** What is used of a WebSocket, so a test can stand in for a relay. */
export type Socket = Pick<WebSocket, "send" | "close" | "addEventListener">;
export type Asking = {
	readonly signal?: AbortSignal | undefined;
	/** How long the wallet has to answer. */
	readonly ms?: number;
	readonly open?: (relay: string) => Socket;
};

const INFO = 13194;
const REQUEST = 23194;
const ANSWER = 23195;

/** Ask `nwc`'s wallet for `method`: its result. Another relay is tried only while the request was never sent. */
export async function askWallet(nwc: Nwc, method: string, params: object, asking: Asking = {}): Promise<unknown> {
	let unreached: Unreached | undefined;
	for (const relay of nwc.relays)
		try {
			return await askAt(relay, nwc, method, params, asking);
		} catch (error) {
			if (!(error instanceof Unreached) || asking.signal?.aborted) throw error;
			unreached = error;
		}
	throw unreached ?? new Unreached("the wallet has no relay");
}

function askAt(relay: string, nwc: Nwc, method: string, params: object, asking: Asking): Promise<unknown> {
	const { signal, ms = 30_000, open = (url) => new WebSocket(url) } = asking;
	return new Promise((resolve, reject) => {
		let sent: Event | undefined;
		let modern = false;
		const socket = open(relay);
		const end = (settle: () => void) => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", stopped);
			try {
				socket.close();
			} catch {}
			settle();
		};
		const fail = (why: string) =>
			end(() => reject(sent === undefined ? new Unreached(why) : new Unanswered("the wallet did not answer")));
		const stopped = () => fail("stopped");
		const timer = setTimeout(() => fail("the wallet's relay did not answer"), ms);
		signal?.addEventListener("abort", stopped);
		if (signal?.aborted) return stopped();

		const publish = () => {
			if (sent !== undefined) return;
			const now = Math.floor(Date.now() / 1000);
			const text = JSON.stringify({ method, params });
			const request = signed(nwc.secret, {
				kind: REQUEST,
				created_at: now,
				tags: [
					["p", nwc.wallet],
					["encryption", modern ? "nip44_v2" : "nip04"],
					// a wallet that gets it later does nothing: no payment happens after the owner was told it did not answer
					["expiration", String(now + Math.ceil(ms / 1000))],
				],
				content: modern
					? encrypt44(conversationKey(nwc.secret, nwc.wallet), text)
					: encrypt04(sharedOf(nwc.secret, nwc.wallet), text),
			});
			socket.send(JSON.stringify(["REQ", "answer", { kinds: [ANSWER], authors: [nwc.wallet], "#e": [request.id] }]));
			// from here on the wallet may have it
			sent = request;
			socket.send(JSON.stringify(["EVENT", request]));
		};

		socket.addEventListener("open", () =>
			socket.send(JSON.stringify(["REQ", "info", { kinds: [INFO], authors: [nwc.wallet], limit: 1 }])),
		);
		socket.addEventListener("error", () => fail("the wallet's relay could not be reached"));
		socket.addEventListener("close", () => fail("the wallet's relay closed"));
		socket.addEventListener("message", ({ data }: { data: unknown }) => {
			if (typeof data !== "string" || data.length > MAX_MESSAGE) return;
			let message: unknown;
			try {
				message = JSON.parse(data);
			} catch {
				return;
			}
			if (!Array.isArray(message)) return;
			const [type, about, event] = message as unknown[];
			if (about === "info" && sent === undefined) {
				if (type === "EVENT" && isFrom(event, nwc.wallet, INFO)) {
					const schemes = event.tags.find(([name]) => name === "encryption")?.[1] ?? "";
					modern = schemes.split(/[ ,]+/).includes("nip44_v2");
				} else if (type !== "EOSE" && type !== "CLOSED") return;
				return publish();
			}
			if (type === "OK" && sent !== undefined && about === sent.id && event === false) {
				// a relay may pass on what it says it refused: nobody knows, and its words go no further
				return fail("refused");
			}
			if (type !== "EVENT" || about !== "answer" || sent === undefined || !isFrom(event, nwc.wallet, ANSWER)) return;
			const asked = sent.id;
			if (!event.tags.some(([name, value]) => name === "e" && value === asked)) return;
			let answer: { result?: unknown; error?: { code?: unknown; message?: unknown } | null };
			try {
				answer = JSON.parse(
					event.content.includes("?iv=")
						? decrypt04(sharedOf(nwc.secret, nwc.wallet), event.content)
						: decrypt44(conversationKey(nwc.secret, nwc.wallet), event.content),
				) as typeof answer;
			} catch {
				return;
			}
			const { error, result } = answer;
			end(() =>
				error
					? reject(
							new WalletError(
								String(error.code ?? "OTHER"),
								String(error.message ?? "it gave no reason").slice(0, 300),
							),
						)
					: resolve(result),
			);
		});
	});
}
