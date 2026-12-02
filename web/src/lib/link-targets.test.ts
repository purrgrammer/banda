/**
 * What a message's markdown keeps as banda's own link, past the sanitizer: a blob, an object's id, an artifact, a source
 * in the app, each in its exact form. Anything else, a script or data URL among them, is left to the sanitizer.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { linkedArtifact, linkedBlob, ownUrl } from "./link-targets.ts";

const hex = (length: number) =>
	fc.string({ unit: fc.constantFrom(..."0123456789abcdef"), minLength: length, maxLength: length });
const key = fc.constantFrom("href", "src");

describe("banda's own links", () => {
	it("never keep a script, data or web URL as written, whatever follows the scheme", () => {
		const scheme = fc.constantFrom("javascript:", "JavaScript:", "data:", "vbscript:", "http://", "https://", "file:");
		fc.assert(
			fc.property(scheme, fc.string(), key, (start, rest, at) => {
				expect(ownUrl(`${start}${rest}`, at)).toBe(false);
			}),
			{ numRuns: pbtRuns(300) },
		);
	});

	it("keep a blob of 64 hex digits and an artifact of 16, and name them; any other length names none", () => {
		fc.assert(
			fc.property(hex(64), hex(16), fc.integer({ min: 0, max: 80 }), key, (sha, id, length, at) => {
				expect(ownUrl(`sha256:${sha}`, at)).toBe(true);
				expect(linkedBlob(`sha256:${sha}`)).toBe(sha);
				expect(ownUrl(`artifact:${id}`, "href")).toBe(true);
				expect(linkedArtifact(`artifact:${id}`)).toBe(id);
				const other = sha.repeat(2).slice(0, length);
				if (length !== 64) expect(linkedBlob(`sha256:${other}`)).toBeUndefined();
				if (length !== 16) expect(linkedArtifact(`artifact:${other}`)).toBeUndefined();
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("keep an artifact only as a link's target, never as an image's source", () => {
		fc.assert(
			fc.property(hex(16), (id) => {
				expect(ownUrl(`artifact:${id}`, "src")).toBe(false);
			}),
		);
	});
});
