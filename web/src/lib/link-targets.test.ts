/**
 * What a message's markdown keeps as banda's own link, past the sanitizer: a blob, an object's id, an artifact, a source
 * in the app, each in its exact form. Anything else, a script or data URL among them, is left to the sanitizer.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { isSourceHref } from "../app/where.ts";
import { linkedArtifact, linkedBlob, linkKind, OWN_SCHEMES, ownUrl } from "./link-targets.ts";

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

	it("name no scheme that runs or reads what it holds among their own, and the blob's among them", () => {
		// the sanitizer keeps every scheme in this list as written, so one that runs a script or names a local file must never join it
		const unsafe = ["javascript", "data", "vbscript", "file", "blob"];
		expect(OWN_SCHEMES.filter((scheme) => unsafe.includes(scheme))).toEqual([]);
		expect(OWN_SCHEMES).toContain("sha256");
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

/** A scheme as a hostile message could write it: any case, with whitespace or control characters anywhere in it. */
const hostile = (scheme: string) =>
	fc
		.tuple(
			fc.array(fc.boolean(), { minLength: scheme.length, maxLength: scheme.length }),
			fc.array(fc.constantFrom("", "", "", " ", "\t", "\n", "\r", "\u0000", "\u001f", "\u007f"), {
				minLength: scheme.length + 1,
				maxLength: scheme.length + 1,
			}),
		)
		.map(([upper, noise]) =>
			Array.from(scheme)
				.map((char, n) => `${noise[n]}${upper[n] ? char.toUpperCase() : char}`)
				.join("")
				.concat(noise[scheme.length] ?? ""),
		);
const tail = fc.oneof(
	fc.string(),
	fc.constantFrom(
		"javascript:alert(1)",
		"//evil.example/",
		"data:text/html,<script>",
		"0123456789abcdef",
		"x".repeat(64),
	),
);

describe("how a message's link is drawn", () => {
	it("never gives an artifact, a blob, a script or a data link an href to follow, however it is written", () => {
		fc.assert(
			fc.property(
				fc.constantFrom("artifact", "sha256", "javascript", "data", "vbscript").chain(hostile),
				tail,
				(scheme, rest) => {
					const link = linkKind(`${scheme}:${rest}`);
					expect(link.kind).not.toBe("external");
					expect(link.kind).not.toBe("source");
				},
			),
			{ numRuns: pbtRuns(500) },
		);
	});

	it("names an artifact only by an id of exactly 16 hex digits, and a blob only by 64", () => {
		fc.assert(
			fc.property(hex(16), hex(64), tail, (id, sha, rest) => {
				expect(linkKind(`artifact:${id}`)).toEqual({ kind: "artifact", id });
				expect(linkKind(`sha256:${sha}`)).toEqual({ kind: "blob", sha });
				const artifact = linkKind(`artifact:${rest}`);
				expect(artifact.kind).toBe("artifact");
				if (!/^[0-9a-f]{16}$/.test(rest)) expect(artifact).toEqual({ kind: "artifact", id: undefined });
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("opens a web page as an external link", () => {
		fc.assert(
			fc.property(fc.webUrl(), (url) => {
				expect(linkKind(url)).toEqual({ kind: "external", href: url });
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("draws a path with no scheme as its words, and keeps a fragment as the app's own route", () => {
		const segment = fc.stringMatching(/^[A-Za-z0-9_.-]{1,12}$/);
		const lead = fc.constantFrom("", "/", "./", "../", "//");
		fc.assert(
			fc.property(lead, fc.array(segment, { minLength: 1, maxLength: 4 }), (start, parts) => {
				const path = `${start}${parts.join("/")}`;
				fc.pre(!/^[a-z][a-z0-9+.-]*:/i.test(path));
				expect(linkKind(path)).toEqual({ kind: "words" });
				// a fragment is the app's own route: a source when it names one (`#/a/<slug>`, `#/g/<n>`, `#/artifact/<id>`), else a link
				const fragment = `#/${parts.join("/")}`;
				expect(linkKind(fragment)).toEqual(
					isSourceHref(fragment) ? { kind: "source", href: fragment } : { kind: "external", href: fragment },
				);
			}),
			{ numRuns: pbtRuns(200) },
		);
		for (const fragment of ["#/a/ada", "#/g/3", "#/artifact/0123456789abcdef"])
			expect(linkKind(fragment)).toEqual({ kind: "source", href: fragment });
	});
});
