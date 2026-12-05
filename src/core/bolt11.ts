/**
 * What a Lightning invoice (BOLT 11) says it asks for, read from its own bytes, so a payment's card never shows an
 * amount an agent or a server gave. Its checksum is checked; its signature is the wallet's to check. Pure.
 */
export type Invoice = {
	/** In sats, rounded up; absent when the invoice leaves the amount to the payer. */
	readonly amount?: number;
	readonly note?: string;
	/** When it stops being payable (ms). */
	readonly expires: number;
};

const ALPHABET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
/** Millisats in one unit of an amount, by its multiplier; a pico amount is a tenth of one. */
const MSATS: { readonly [multiplier: string]: number } = { "": 1e11, m: 1e8, u: 1e5, n: 100, p: 0.1 };
const CHECKSUM = 6;
const SIGNATURE = 104;

function checksum(values: readonly number[]): number {
	const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
	let sum = 1;
	for (const value of values) {
		const top = sum >>> 25;
		sum = ((sum & 0x1ffffff) << 5) ^ value;
		for (const [bit, generator] of generators.entries()) if ((top >>> bit) & 1) sum ^= generator;
	}
	return sum;
}

const numberOf = (words: readonly number[]) => words.reduce((total, word) => total * 32 + word, 0);

function textOf(words: readonly number[]): string {
	const bytes: number[] = [];
	let held = 0;
	let bits = 0;
	for (const word of words) {
		held = (held << 5) | word;
		bits += 5;
		if (bits < 8) continue;
		bits -= 8;
		bytes.push((held >>> bits) & 0xff);
		held &= (1 << bits) - 1;
	}
	return new TextDecoder().decode(new Uint8Array(bytes));
}

/** Words whoever is paid wrote, as one line of what a person reading them would see, bounded. */
export const noteOf = (text: string): string =>
	text
		.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
		.replace(/[\p{Cf}\p{Co}\p{Cn}\p{Cs}]/gu, "")
		.trim()
		.slice(0, 200);

/** The invoice `text` is, or nothing when it is not a whole one. */
export function invoiceOf(text: unknown): Invoice | undefined {
	if (typeof text !== "string") return undefined;
	const whole = text
		.trim()
		.replace(/^lightning:/i, "")
		.toLowerCase();
	const split = whole.lastIndexOf("1");
	const prefix = whole.slice(0, split);
	const named = /^ln(?:bcrt|bc|tbs|tb)(?:(\d+)([munp]?))?$/.exec(prefix);
	const words = [...whole.slice(split + 1)].map((character) => ALPHABET.indexOf(character));
	if (named === null || words.includes(-1) || words.length < 7 + SIGNATURE + CHECKSUM) return undefined;
	const codes = [...prefix].map((character) => character.charCodeAt(0));
	if (checksum([...codes.map((code) => code >>> 5), 0, ...codes.map((code) => code & 31), ...words]) !== 1)
		return undefined;
	const data = words.slice(0, -(SIGNATURE + CHECKSUM));
	let note: string | undefined;
	let lasts: number | undefined;
	for (let at = 7; at + 3 <= data.length; ) {
		const end = at + 3 + numberOf(data.slice(at + 1, at + 3));
		const field = data.slice(at + 3, end);
		const tag = ALPHABET[data[at] ?? 0];
		if (tag === "d") note ??= noteOf(textOf(field));
		if (tag === "x") lasts ??= numberOf(field);
		at = end;
	}
	return {
		...(named[1] === undefined ? {} : { amount: Math.ceil((Number(named[1]) * (MSATS[named[2] ?? ""] ?? 0)) / 1000) }),
		...(note === undefined || note === "" ? {} : { note }),
		expires: (numberOf(data.slice(0, 7)) + (lasts ?? 3600)) * 1000,
	};
}
