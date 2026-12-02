/**
 * A transcript's pages merge into one list whatever order they arrive in (an older page, a live entry, a page read
 * again): each entry once, its newest reading, in order, nothing read lost. A read that fails says gone only on the
 * daemon's own 404.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Item } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { Refused, Unauthorized } from "./refusals.ts";
import { mergeItems, readOutcome } from "./transcript-items.ts";

const item = fc
	.record({ id: fc.integer({ min: 1, max: 40 }), text: fc.string({ maxLength: 4 }) })
	.map(({ id, text }) => ({ id, role: "user", text, at: id }) as Item);
const page = fc.array(item, { maxLength: 10 });

describe("a transcript's pages, merged", () => {
	it("hold each entry once, in order, the last reading of each, and lose nothing read", () => {
		fc.assert(
			fc.property(page, page, (read, more) => {
				const merged = mergeItems(read, more);
				const ids = merged.map((each) => each.id);
				expect(ids).toEqual([...new Set([...read, ...more].map((each) => each.id))].sort((a, b) => a - b));
				for (const each of merged) expect(each).toBe([...read, ...more].filter((one) => one.id === each.id).at(-1));
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("are the same merged again, and the same in any order of pages with distinct readings", () => {
		fc.assert(
			fc.property(page, page, page, (a, b, c) => {
				const once = mergeItems(mergeItems(a, b), c);
				expect(mergeItems(once, c)).toEqual(once);
				const distinct = (items: readonly Item[]) => items.filter((each) => !b.some((other) => other.id === each.id));
				expect(mergeItems(distinct(a), b).map((each) => each.id)).toEqual(
					mergeItems(b, distinct(a)).map((each) => each.id),
				);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});

describe("a read that failed", () => {
	it("is gone only on the daemon's 404, the page's to say on a lost sign-in, and may pass otherwise", () => {
		fc.assert(
			fc.property(fc.integer({ min: 400, max: 599 }), (status) => {
				const outcome = readOutcome(new Refused("refused", status));
				if (status === 404) expect(outcome).toBe("missing");
				else expect(outcome).toBeInstanceOf(Refused);
			}),
		);
		expect(readOutcome(new Unauthorized())).toBe("signed-out");
		expect(readOutcome(new TypeError("Failed to fetch"))).toBeInstanceOf(TypeError);
		expect(readOutcome("no answer")).toEqual(new Error("no answer"));
	});
});
