/**
 * Hiding credentials in text: what a server or a process says goes to the owner, the log or a model with every
 * credential in it hidden.
 */
import { SECRET_MIN } from "./mcp-command.ts";

/** What stands where a credential was. */
export const HIDDEN = "[a credential, hidden]";

/**
 * The ways a request or an answer carries `secret`, so an echo of any is found: as it is, URL- and form-encoded,
 * escaped in JSON (`/` too, as some encoders write it), and in base64 (standard and URL-safe) at each of the three
 * byte offsets it can start at, as in a `Basic` header's `user:secret`: the characters only the secret's bytes decide,
 * its last one or two included. A base64 form shorter than `SECRET_MIN` is left out: it would hide ordinary words.
 */
function spellings(secret: string): string[] {
	const forms = [
		secret,
		encodeURIComponent(secret),
		new URLSearchParams({ s: secret }).toString().slice(2),
		JSON.stringify(secret).slice(1, -1),
		JSON.stringify(secret).slice(1, -1).replaceAll("/", "\\/"),
	];
	const bytes = Buffer.from(secret);
	for (const offset of [0, 1, 2]) {
		const all = Buffer.concat([Buffer.alloc(offset), bytes]);
		// a last byte decides one more character, a last two bytes two: the next shares its bits with what follows
		const whole = Math.floor(all.length / 3) * 4 + (all.length % 3);
		const skip = offset === 0 ? 0 : offset + 1;
		for (const encoding of ["base64", "base64url"] as const) {
			const core = all.toString(encoding).slice(skip, whole);
			if (core.length >= SECRET_MIN) forms.push(core);
		}
	}
	return forms;
}

/**
 * A credential after its scheme on the same line, as an `Authorization` header sends it: a token68 (RFC 6750) of at
 * least `SECRET_MIN` characters that is no word. One of 16 or more is a credential; a shorter one only with a digit,
 * `+/~` or a lower letter before a capital in it, and not a protocol's version: "Basic authentication", "Bearer
 * token_type", "Bearer YOUR_API_KEY" and "Basic HTTP/1.1" stay.
 */
const SCHEME_TOKEN =
	/\b(?:[Bb]earer|[Bb]asic|BEARER|BASIC)[ \t]+((?![A-Za-z]+\/\d[\d.]*(?![\w.~+/=-]))(?=[\w.~+/-]{16}|[\w.~+/-]*(?:\d|[+/~]|[a-z][A-Z]))[\w.~+/-]{8,}=*)/g;

/**
 * The value of a field a credential is named by, in JSON (`"access_token": "…"`) or a form (`refresh_token=…`): an
 * answer that carries tokens banda never held (one a sign-in failed to keep) shows none of them. Only for what goes to
 * the log or the owner (`namedFields`): what a model reads is often about such fields (an API's docs, code that sets
 * `password=`), and a marker in it would end up in a file it writes.
 */
const NAMED_FIELD =
	/(?:"(?:access_token|refresh_token|id_token|client_secret|device_code|code_verifier|api_key|apiKey|password)"\s*:\s*"((?:[^"\\]|\\.)+)"|\b(?:access_token|refresh_token|id_token|client_secret|device_code|code_verifier|api_key|password)=([^&\s"']+))/g;

/** The shortest secret looked for at all, and then only as it is and as a whole token (LiteLLM's `sk-1234`). */
const SHORT_MIN = 4;

/**
 * Where in `text` each of `secrets` is, by the one rule of what is looked for: a secret of `SECRET_MIN` or more in any
 * of its spellings, a shorter one of `SHORT_MIN` or more as it is and alone, a shorter one nowhere. Callers pass every
 * secret they hold, whatever its length: this alone decides.
 */
function secretsIn(text: string, secrets: readonly string[]): [number, number][] {
	const covered: [number, number][] = [];
	// each place it starts, overlapping ones too: "aa" in "aaa" covers all three
	for (const form of new Set(secrets.filter((secret) => secret.length >= SECRET_MIN).flatMap(spellings)))
		for (let at = text.indexOf(form); at !== -1; at = text.indexOf(form, at + 1)) covered.push([at, at + form.length]);
	// a short one only standing alone, as it is: inside a word, or in another spelling, it would hide ordinary text
	for (const secret of new Set(secrets.filter((each) => each.length >= SHORT_MIN && each.length < SECRET_MIN)))
		for (const match of text.matchAll(
			new RegExp(`(?<![\\w-])${secret.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?![\\w-])`, "g"),
		))
			covered.push([match.index, match.index + secret.length]);
	return covered;
}

/** Whether `text` holds any of `secrets`, as `scrub` would find it. */
export const mentions = (text: string, secrets: readonly string[]): boolean => secretsIn(text, secrets).length > 0;

/**
 * `text` with every secret in it hidden, in any of its spellings, and whatever follows `Bearer` or `Basic`, so what a
 * server echoes of a credential reaches nobody; with `namedFields`, the values of fields a credential is named by too.
 * Every character any occurrence covers is hidden, overlapping or nested, so no secret's rest shows past another's.
 */
export function scrub(text: string, secrets: readonly string[], { namedFields = false } = {}): string {
	const covered = secretsIn(text, secrets);
	for (const match of text.matchAll(SCHEME_TOKEN))
		covered.push([match.index + match[0].length - (match[1] as string).length, match.index + match[0].length]);
	for (const match of namedFields ? text.matchAll(NAMED_FIELD) : []) {
		const value = (match[1] ?? match[2]) as string;
		const end = match.index + match[0].length - (match[1] === undefined ? 0 : 1);
		covered.push([end - value.length, end]);
	}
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
