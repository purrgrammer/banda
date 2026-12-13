/** A watch's wakes a day as typed in its editor: a whole number the file may hold, or none (and Save waits). */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_WAKES_A_DAY } from "../../../src/core/watch-limits.ts";
import type { WatchView } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { wakesADay, watchTitle } from "./watches.ts";

describe("a watch's wakes a day, as typed", () => {
	it("is the number typed exactly when it is whole and from 1 to the most a watch may wake", () => {
		fc.assert(
			fc.property(fc.integer({ min: -10, max: MAX_WAKES_A_DAY + 10 }), (wakes) => {
				expect(wakesADay(String(wakes))).toBe(wakes >= 1 && wakes <= MAX_WAKES_A_DAY ? wakes : undefined);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("is none for anything not a whole number", () => {
		fc.assert(
			fc.property(fc.constantFrom("", " ", "2.5", "1e400", "ten", "NaN", "Infinity"), (typed) => {
				expect(wakesADay(typed)).toBeUndefined();
			}),
		);
	});
});

// kills: a row with no name to give it when no look resolved it and no file in effect gives a link
describe("a watch's title", () => {
	it("is its file's name when nothing gives it a link", () => {
		const view = { id: "w1", name: "github-workflow-run-old", path: "watches/github-workflow-run-old.md" };
		expect(watchTitle(view as unknown as WatchView)).toBe("github-workflow-run-old");
	});
});
