/**
 * The composer's edge: at most the open ask and the newest float, each only while its target is out of view, and the
 * count of what is new below follows what the owner has seen.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { type Arrival, arrivalsOf, floats, newBelow, seenThrough } from "./floats.ts";

const view = fc.record({
	ask: fc.option(fc.string(), { nil: undefined }),
	askInView: fc.boolean(),
	atBottom: fc.boolean(),
	newBelow: fc.nat(),
	group: fc.boolean(),
});

describe("the floats above the composer", () => {
	it("show the ask while it waits out of view in a 1:1 chat, and the newest while not at the bottom, in that order", () => {
		fc.assert(
			fc.property(view, (each) => {
				const shown = floats(each);
				expect(shown.length).toBeLessThanOrEqual(2);
				const ask = shown.find((float) => float.kind === "ask");
				expect(ask !== undefined).toBe(each.ask !== undefined && !each.askInView && !each.group);
				if (ask?.kind === "ask") expect(ask.words).toBe(each.ask);
				const latest = shown.find((float) => float.kind === "latest");
				expect(latest !== undefined).toBe(!each.atBottom);
				if (latest?.kind === "latest") expect(latest.count).toBe(each.newBelow);
				// the order is fixed: the ask first
				expect(shown.map((float) => float.kind)).toEqual(
					[ask, latest].flatMap((float) => (float === undefined ? [] : [float.kind])),
				);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});

/** A feed's history: each step either adds messages (in entry order) or moves the owner to or from the bottom. */
const step = fc.oneof(
	fc.record({ kind: fc.constant("arrive" as const), mine: fc.array(fc.boolean(), { minLength: 1, maxLength: 4 }) }),
	fc.record({ kind: fc.constant("scroll" as const), atBottom: fc.boolean() }),
);

describe("what is new below", () => {
	it("counts exactly others' messages since the owner was last at the bottom, and none while they are there", () => {
		fc.assert(
			fc.property(fc.array(step, { maxLength: 40 }), fc.boolean(), (steps, startAtBottom) => {
				let atBottom = startAtBottom;
				let arrivals: Arrival[] = [];
				let through = seenThrough(undefined, atBottom, arrivals);
				// the model: others' messages since the owner last stood at the bottom
				let unseen = 0;
				for (const each of steps) {
					if (each.kind === "scroll") atBottom = each.atBottom;
					else {
						for (const mine of each.mine) arrivals = [...arrivals, { entry: arrivals.length + 1, mine }];
						if (!atBottom) unseen += each.mine.filter((mine) => !mine).length;
					}
					// a feed first seen from above counts nothing that was already there
					if (atBottom || through === undefined) unseen = 0;
					through = seenThrough(through, atBottom, arrivals);
					const count = newBelow(through, arrivals);
					expect(count).toBeGreaterThanOrEqual(0);
					if (atBottom) expect(count).toBe(0);
					expect(count).toBe(unseen);
				}
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("ignores older pages loaded above", () => {
		fc.assert(
			fc.property(fc.integer({ min: 1, max: 100 }), fc.array(fc.boolean()), (through, mine) => {
				const older = mine.map((each, i) => ({ entry: through - i - 1, mine: each }));
				expect(newBelow(through, older)).toBe(0);
				expect(seenThrough(through, false, older)).toBe(through);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("an agent's chat's messages", () => {
	it("are the agent's words and the owner's placed ones, by their entry; a queued message or a card is none", () => {
		expect(
			arrivalsOf([
				{ kind: "owner", key: "4", text: "Find me a flight.", files: [] },
				{ kind: "companion", key: "5:call_17", text: "Three fit.", files: [], undelivered: false },
				{ kind: "companion", key: "5:call_18", text: "The 9:15 lands early.", files: [], undelivered: false },
				{ kind: "question", key: "6:call_19", ask: { type: "question", question: "Book it?" } },
				{ kind: "owner", key: "queued:7a1", text: "And a hotel?", files: [], queued: true },
				// the owner's words as the chat draws them, a reaction on them or not
				{ kind: "owner-message", key: "8", text: "Saturday it is.", files: [], reaction: "👍" },
			]),
		).toEqual([
			{ entry: 4, mine: true },
			{ entry: 5, mine: false },
			{ entry: 5, mine: false },
			{ entry: 8, mine: true },
		]);
	});
});
