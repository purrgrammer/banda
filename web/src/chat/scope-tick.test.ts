/**
 * A scope ticked on an approval card is that ask's alone: whatever ticks came before, a card drawn for another ask in
 * the same place reads unticked, so allowing it gives no permission the owner did not tick for it.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { scopeTick, tickedFor, unticked } from "./scope-tick.ts";

const ask = fc.option(fc.constantFrom("w-1", "w-2", "w-3"), { nil: undefined });
const tick = fc.record({ type: fc.constant("tick" as const), ask, on: fc.boolean() });

describe("an approval card's scope tick", () => {
	it("counts for an ask only when the last tick was for that very ask, and ticked it", () => {
		fc.assert(
			fc.property(ask, fc.array(tick, { maxLength: 8 }), ask, (first, ticks, shown) => {
				const state = ticks.reduce(scopeTick, unticked(first));
				const last = ticks.at(-1);
				expect(tickedFor(state, shown)).toBe(last !== undefined && last.ask === shown && last.on);
			}),
			{ numRuns: pbtRuns(300) },
		);
	});

	it("starts unticked for every ask", () => {
		fc.assert(
			fc.property(ask, ask, (first, shown) => {
				expect(tickedFor(unticked(first), shown)).toBe(false);
			}),
		);
	});
});
