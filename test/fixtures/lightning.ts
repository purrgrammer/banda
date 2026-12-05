/** A relay with one Lightning wallet behind it, speaking Nostr Wallet Connect in this process: no network. */
import { randomBytes } from "node:crypto";
import { schnorr } from "@noble/curves/secp256k1.js";
import { conversationKey, decrypt44, encrypt44, type Socket, signed } from "../../src/core/nwc.ts";

export const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const WALLET = new Uint8Array(Buffer.from("11".repeat(32), "hex"));
const CLIENT = new Uint8Array(Buffer.from("22".repeat(32), "hex"));
export const walletKey = hex(schnorr.getPublicKey(WALLET));
export const clientKey = hex(schnorr.getPublicKey(CLIENT));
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
/** What the wallet does with a request: its answer, nothing at all, a stranger's answer in its place, or the relay's lie. */
export type Does = (
	request: Request,
) => { result?: unknown; error?: { code: string; message: string } } | "silent" | "forged" | "refused";

/** A relay with one wallet behind it; `down`, one that cannot be reached. */
export function relay(does: Does, asked: Request[] = [], down = false): () => Socket {
	return () => {
		const target = new EventTarget();
		const say = (message: unknown) =>
			queueMicrotask(() => target.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) })));
		queueMicrotask(() => target.dispatchEvent(new Event(down ? "error" : "open")));
		const at = Math.floor(Date.now() / 1000);
		return {
			addEventListener: target.addEventListener.bind(target) as Socket["addEventListener"],
			close: () => {},
			send: (data) => {
				const [type, about] = JSON.parse(String(data));
				if (type === "REQ" && about === "info")
					say([
						"EVENT",
						"info",
						signed(WALLET, { kind: 13194, created_at: at, tags: [["encryption", "nip44_v2 nip04"]], content: "" }),
					]);
				if (type !== "EVENT") return;
				const request = JSON.parse(decrypt44(conversationKey(WALLET, clientKey), about.content)) as Request;
				asked.push(request);
				const answer = does(request);
				if (answer === "silent") return;
				// the relay passed it on, and says it did not
				if (answer === "refused") return say(["OK", about.id, false, "blocked"]);
				const forged = answer === "forged";
				say([
					"EVENT",
					"answer",
					signed(forged ? new Uint8Array(randomBytes(32)) : WALLET, {
						kind: 23195,
						created_at: at,
						tags: [["e", about.id]],
						content: encrypt44(
							conversationKey(WALLET, clientKey),
							JSON.stringify(forged ? { result: { preimage: "00" } } : answer),
						),
					}),
				]);
			},
		};
	};
}
