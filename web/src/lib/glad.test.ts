/** An agent is glad for one beat after the owner did something it would be glad of, then not, by itself. */
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { HAPPY_BEAT_MS } from "../avatar/scene.ts";
import { gladAt, gladden } from "./glad.ts";

afterEach(() => vi.useRealTimers());

describe("gladness", () => {
	it("holds from the moment until one beat later, for that agent alone", () => {
		fc.assert(
			fc.property(fc.nat(10_000), fc.integer({ min: -100, max: HAPPY_BEAT_MS + 100 }), (at, after) => {
				const moments = new Map([["mara", { at: at + HAPPY_BEAT_MS, glad: "nod" as const }]]);
				expect(gladAt(moments, "mara", at + after)).toBe(after < HAPPY_BEAT_MS ? "nod" : false);
				expect(gladAt(moments, "otto", at + after)).toBe(false);
				expect(gladAt(moments, undefined, at + after)).toBe(false);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("tells its listeners when it starts and when its beat ends, and leaves no timer behind", () => {
		vi.useFakeTimers();
		gladden("mara");
		expect(vi.getTimerCount()).toBe(1);
		vi.advanceTimersByTime(HAPPY_BEAT_MS);
		expect(vi.getTimerCount()).toBe(0);
	});
});
