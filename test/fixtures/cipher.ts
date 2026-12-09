/**
 * The test wallet's own NIP-44 v2 and NIP-04, on Node's crypto alone: nothing shared with what the daemon ciphers with
 * (applesauce over `nostr-tools` and `@noble/*`), so a fault an upgrade brings to one side shows in every test.
 */
import { createCipheriv, createDecipheriv, createECDH, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** What two keys share: the x coordinate of their point, unhashed. */
function sharedOf(secret: Uint8Array, other: string): Buffer {
	const ecdh = createECDH("secp256k1");
	ecdh.setPrivateKey(secret);
	return ecdh.computeSecret(Buffer.from(`02${other}`, "hex"));
}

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
	const padded = Buffer.alloc(2 + paddedLength(plain.length));
	padded.writeUInt16BE(plain.length);
	plain.copy(padded, 2);
	const keys = keysOf(conversation, nonce);
	const data = chacha(keys.key, keys.nonce, padded);
	return Buffer.concat([Uint8Array.of(2), nonce, data, macOf(keys.mac, nonce, data)]).toString("base64");
}

export function decrypt44(conversation: Uint8Array, payload: string): string {
	const all = Buffer.from(payload, "base64");
	if (all.length < 99 || all[0] !== 2) throw new Error("not a NIP-44 message");
	const nonce = all.subarray(1, 33);
	const data = all.subarray(33, -32);
	const keys = keysOf(conversation, nonce);
	if (!timingSafeEqual(macOf(keys.mac, nonce, data), all.subarray(-32))) throw new Error("not from this conversation");
	const padded = chacha(keys.key, keys.nonce, data);
	const length = padded.readUInt16BE();
	const plain = padded.subarray(2, 2 + length);
	if (length === 0 || plain.length !== length || padded.length !== 2 + paddedLength(length))
		throw new Error("a message badly padded");
	return plain.toString("utf8");
}

export function encrypt04(secret: Uint8Array, other: string, text: string): string {
	const iv = randomBytes(16);
	const cipher = createCipheriv("aes-256-cbc", sharedOf(secret, other), iv);
	const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
	return `${data.toString("base64")}?iv=${iv.toString("base64")}`;
}

export function decrypt04(secret: Uint8Array, other: string, payload: string): string {
	const [data = "", iv = ""] = payload.split("?iv=");
	const cipher = createDecipheriv("aes-256-cbc", sharedOf(secret, other), Buffer.from(iv, "base64"));
	return Buffer.concat([cipher.update(Buffer.from(data, "base64")), cipher.final()]).toString("utf8");
}
