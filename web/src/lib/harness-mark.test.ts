/**
 * A harness's mark is its own logo, else its provider's, else the terminal: a mark that did not load gives way to the
 * next, never a blank. And every mark banda's own harnesses name is a file the app carries.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { markSource } from "./harness-mark.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const name = fc.option(fc.constantFrom("pi", "claude-code", "anthropic", "openai"), { nil: undefined });

describe("a harness's mark", () => {
	it("is the first of its own logo and its provider's that did not fail, else the terminal", () => {
		fc.assert(
			fc.property(name, name, fc.boolean(), fc.boolean(), (logo, provider, ownFailed, providerFailed) => {
				const own = logo === undefined ? undefined : `/harnesses/${logo}.svg`;
				const theirs = provider === undefined ? undefined : `/providers/${provider}.svg`;
				const failed = new Set([...(ownFailed && own ? [own] : []), ...(providerFailed && theirs ? [theirs] : [])]);
				const mark = markSource(logo, provider, failed);
				if (own !== undefined && !ownFailed) expect(mark).toEqual({ src: own, provider: false });
				else if (theirs !== undefined && !providerFailed) expect(mark).toEqual({ src: theirs, provider: true });
				else expect(mark).toBeUndefined();
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("names a file the app carries, for every harness banda ships", () => {
		const folder = `${ROOT}shipped/harnesses/`;
		const files = readdirSync(folder).filter((file) => file.endsWith(".md"));
		expect(files.length).toBeGreaterThan(0);
		for (const file of files) {
			const text = readFileSync(`${folder}${file}`, "utf8");
			for (const [key, dir] of [
				["logo", "harnesses"],
				["provider", "providers"],
			] as const) {
				const named = new RegExp(`^${key}: *([a-z0-9-]+)$`, "m").exec(text)?.[1];
				if (named !== undefined)
					expect(existsSync(`${ROOT}web/public/${dir}/${named}.svg`), `${file}: ${key}`).toBe(true);
			}
		}
	});
});
