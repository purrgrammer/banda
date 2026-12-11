/**
 * What a server echoes of a credential is hidden whichever way it is spelled and whatever else is hidden beside it:
 * a secret inside a longer one, an overlap, its URL, form and base64 spellings, a token after `Bearer` or `Basic`
 * nobody named; and words that only look like those stay.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { redact } from "../src/core/custom-provider.ts";
import { HIDDEN, scrub } from "../src/core/scrub.ts";
import { pbtRuns } from "./pbt.ts";

describe("scrub", () => {
	it("hides a long secret whole when a shorter one inside it comes first", () => {
		const long = "ghp_outer1234INNERsecret5678tail";
		const short = "1234INNERsecret5678";
		expect(scrub(`token ${long} refused`, [short, long])).toBe(`token ${HIDDEN} refused`);
		expect(scrub(`token ${long} refused`, [long, short])).toBe(`token ${HIDDEN} refused`);
	});

	it("hides two secrets that overlap as one stretch, none of either showing", () => {
		expect(scrub("xxABCDEFGHIJKLMNyy", ["ABCDEFGHIJ", "GHIJKLMN"])).toBe(`xx${HIDDEN}yy`);
	});

	it("hides a secret URL-encoded and form-encoded, as a request body or query carries it", () => {
		const secret = "p@ss w/rd+x!y=1";
		const query = `client_secret=${encodeURIComponent(secret)}`;
		const form = new URLSearchParams({ client_secret: secret }).toString();
		expect(scrub(`${query} and ${form}`, [secret])).toBe(`client_secret=${HIDDEN} and client_secret=${HIDDEN}`);
	});

	it("hides a secret base64-encoded at any offset, as a Basic header's user:secret carries it", () => {
		const secret = "s3cr3t-client-value";
		for (const user of ["a", "ab", "abc", "client-id-0001"]) {
			for (const encoding of ["base64", "base64url"] as const) {
				const encoded = Buffer.from(`${user}:${secret}`).toString(encoding);
				const out = scrub(`echo ${encoded} back`, [secret]);
				expect(out, `${user} ${encoding}`).toContain(HIDDEN);
				// what is left of the encoding decodes to the user and at most two of the secret's bytes
				expect(out.replace(HIDDEN, "").length, `${user} ${encoding}`).toBeLessThan(`echo ${encoded} back`.length - 16);
			}
		}
	});

	it("hides whatever token follows Bearer or Basic, named or not, and leaves words", () => {
		expect(scrub("you sent Bearer eyJhbGciOi.J9x2.abc and Basic dXNlcjpwYXNz", [])).toBe(
			`you sent Bearer ${HIDDEN} and Basic ${HIDDEN}`,
		);
		expect(scrub("authorization: bearer abcDEFghiJKL", [])).toBe(`authorization: bearer ${HIDDEN}`);
		const words = "Basic authentication is required; the bearer of this token, Bearer tokens.";
		expect(scrub(words, [])).toBe(words);
		// scrubbing again changes nothing
		const once = scrub("Bearer abc123def456", ["abc123def456"]);
		expect(scrub(once, ["abc123def456"])).toBe(once);
	});

	it("leaves no secret's characters showing, whatever text and secrets surround it", () => {
		const piece = fc.stringMatching(/^[A-Za-z0-9_-]{8,16}$/);
		fc.assert(
			fc.property(
				fc.array(piece, { minLength: 1, maxLength: 4 }),
				fc.array(fc.nat(), { maxLength: 6 }),
				(secrets, cuts) => {
					// secrets spliced into one another, so some sit inside or across others
					let text = secrets.join(" ");
					for (const cut of cuts) {
						const secret = secrets[cut % secrets.length] as string;
						const at = cut % (text.length + 1);
						text = `${text.slice(0, at)}${secret}${text.slice(at)}`;
					}
					const out = scrub(text, secrets);
					for (const secret of secrets) expect(out).not.toContain(secret);
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});
});

describe("scrub, after the review of #240", () => {
	it("a secret overlapping itself is hidden at every place it starts", () => {
		expect(scrub("<ababababab>", ["abababab"])).toBe(`<${HIDDEN}>`);
	});

	it("a scheme hides only a token on its own line, whole, and long ones whatever their letters", () => {
		const heading = "## Basic\n\nversion2 of the API";
		expect(scrub(heading, [])).toBe(heading);
		// the token is what token68 allows: a lookahead past its "=" would hide the start and show "x1"
		expect(scrub("Bearer abcdefgh=x1", [])).toBe("Bearer abcdefgh=x1");
		expect(scrub("BEARER ABCDEFGHIJKLMNOP", [])).toBe(`BEARER ${HIDDEN}`);
		expect(scrub("Bearer abcdefghijklmnopq", [])).toBe(`Bearer ${HIDDEN}`);
		for (const words of ["Bearer token_type", "Bearer YOUR_API_KEY", "Basic HTTP/1.1"])
			expect(scrub(words, [])).toBe(words);
	});

	it("a base64 spelling hides the last characters only the secret decides", () => {
		// "xy" ends the secret at each offset: its last base64 characters show none of it
		for (const user of ["u", "us", "use"]) {
			const encoded = Buffer.from(`${user}:s3cretvaluexy`).toString("base64");
			const left = scrub(encoded, ["s3cretvaluexy"]).split(HIDDEN);
			const tail = left.at(-1) ?? "";
			expect(tail.replace(/=+$/, "").length, user).toBeLessThanOrEqual(1);
		}
	});

	it("a JSON-escaped spelling is hidden, its slashes escaped or not", () => {
		const secret = '1//0gAbc-def_ghi/jkl"mno';
		expect(scrub(JSON.stringify({ token: secret }), [secret])).toBe(`{"token":"${HIDDEN}"}`);
		const slashed = JSON.stringify(secret).slice(1, -1).replaceAll("/", "\\/");
		expect(scrub(`token: ${slashed}`, [secret])).toBe(`token: ${HIDDEN}`);
	});

	it("leaves a field a credential is named by as it is: what the model reads is often about such fields", () => {
		for (const text of [
			'{"access_token": "string"}',
			'{"password":"must be at least 8 characters"}',
			'password=os.environ["DB_PASS"]',
			"client = OpenAI(api_key=api_key)",
		])
			expect(scrub(text, [])).toBe(text);
	});

	it("a secret of four to seven characters is hidden only as a whole token; a shorter one, nowhere", () => {
		expect(scrub("the master key sk-1234 was refused", ["sk-1234"])).toBe(`the master key ${HIDDEN} was refused`);
		expect(scrub("not sk-12345 nor xsk-1234 nor sk-1234_x", ["sk-1234"])).toBe(
			"not sk-12345 nor xsk-1234 nor sk-1234_x",
		);
		// as it is alone: no encoded spelling of so short a secret is looked for
		expect(scrub(`key ${encodeURIComponent("p@s/1")}`, ["p@s/1"])).toBe(`key ${encodeURIComponent("p@s/1")}`);
		expect(scrub("a banana", ["a"])).toBe("a banana");
		// a dash joins a token as a letter does: "sk-1234-x" and "x-sk-1234" are other tokens
		expect(scrub("sk-1234-x and x-sk-1234", ["sk-1234"])).toBe("sk-1234-x and x-sk-1234");
		// the secret is matched as written, its "." no wildcard
		expect(scrub("aXbc, a.bc", ["a.bc"])).toBe(`aXbc, ${HIDDEN}`);
		// three characters are no key: nothing is hidden
		expect(scrub("key abc here", ["abc"])).toBe("key abc here");
		expect(scrub("key abcdefgh", ["abcdefg", "abcdefgh"])).toBe(`key ${HIDDEN}`);
	});
});

describe("redact", () => {
	it("hides the value of a field a credential is named by, in JSON or a form, as scrub does not", () => {
		expect(redact('{"access_token":"kA7fQ2mZp9","refresh_token": "rT5g","id_token":"eyJ.x","expires":1}', [])).toBe(
			`{"access_token":"${HIDDEN}","refresh_token": "${HIDDEN}","id_token":"${HIDDEN}","expires":1}`,
		);
		expect(redact("grant_type=refresh&refresh_token=rT5gH8&id_token=abc&client_id=x", [])).toBe(
			`grant_type=refresh&refresh_token=${HIDDEN}&id_token=${HIDDEN}&client_id=x`,
		);
	});

	it("is scrub, with key-shaped words hidden too", () => {
		expect(redact("Bearer abc.d3f9x and sk-1234567890abcdef", ["zzzz"])).toBe(`Bearer ${HIDDEN} and ${HIDDEN}`);
		expect(redact("the key myownkey was refused", ["myownkey"])).toBe(`the key ${HIDDEN} was refused`);
	});
});
