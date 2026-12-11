/**
 * Hiding credentials in text: what a server or a process says goes to the owner, the log or a model with every
 * credential in it hidden.
 */
import { SECRET_MIN } from "./mcp-command.ts";

/** What stands where a credential was. */
export const HIDDEN = "[a credential, hidden]";

/**
 * The ways a request carries `secret`, so an echo of any is found: as it is, URL- and form-encoded, and in base64
 * (standard and URL-safe) at each of the three byte offsets it can start at, as in a `Basic` header's `user:secret`:
 * the characters only the secret's bytes decide. A base64 form shorter than `SECRET_MIN` is left out: it would hide
 * ordinary words.
 */
function spellings(secret: string): string[] {
	const forms = [secret, encodeURIComponent(secret), new URLSearchParams({ s: secret }).toString().slice(2)];
	const bytes = Buffer.from(secret);
	for (const offset of [0, 1, 2]) {
		const all = Buffer.concat([Buffer.alloc(offset), bytes]);
		const whole = Math.floor(all.length / 3) * 4;
		const skip = offset === 0 ? 0 : offset + 1;
		for (const encoding of ["base64", "base64url"] as const) {
			const core = all.toString(encoding).slice(skip, whole);
			if (core.length >= SECRET_MIN) forms.push(core);
		}
	}
	return forms;
}

/**
 * A credential after its scheme, as an `Authorization` header sends it: a token68 (RFC 6750) of at least `SECRET_MIN`
 * characters that is no word, a digit, `+/=_~` or a lower letter before a capital in it ("Basic authentication" stays).
 */
const SCHEME_TOKEN =
	/\b(?:[Bb]earer|[Bb]asic|BEARER|BASIC)\s+((?=[\w.~+/=-]*(?:\d|[+/=_~]|[a-z][A-Z]))[\w.~+/-]{8,}=*)/g;

/**
 * `text` with every secret in it hidden, in any of its spellings, and whatever follows `Bearer` or `Basic`, so what a
 * server echoes of a credential reaches nobody. Every character any occurrence covers is hidden, overlapping or nested,
 * so no secret's rest shows past another's.
 */
export function scrub(text: string, secrets: readonly string[]): string {
	const covered: [number, number][] = [];
	// each place it starts, overlapping ones too: "aa" in "aaa" covers all three
	for (const form of new Set(secrets.filter((secret) => secret !== "").flatMap(spellings)))
		for (let at = text.indexOf(form); at !== -1; at = text.indexOf(form, at + 1)) covered.push([at, at + form.length]);
	for (const match of text.matchAll(SCHEME_TOKEN))
		covered.push([match.index + match[0].length - (match[1] as string).length, match.index + match[0].length]);
	covered.sort((a, b) => a[0] - b[0]);
	let out = "";
	let from = 0;
	for (let i = 0; i < covered.length; ) {
		const start = covered[i]?.[0] as number;
		let end = covered[i]?.[1] as number;
		for (i++; i < covered.length && (covered[i]?.[0] as number) <= end; i++)
			end = Math.max(end, covered[i]?.[1] as number);
		out += `${text.slice(from, start)}${HIDDEN}`;
		from = end;
	}
	return out + text.slice(from);
}
