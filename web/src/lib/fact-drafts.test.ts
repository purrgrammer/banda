/**
 * A memory fact's draft is the owner's until its save succeeds: typing keeps it, a failed save or another fact's save
 * leaves it, and only its own save clears it. A save never empties a fact.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { draftOf, type FactDraftAction, factDrafts, savedText } from "./fact-drafts.ts";

const fact = fc.constantFrom("a", "b", "c");
const action: fc.Arbitrary<FactDraftAction> = fc.oneof(
	fc.record({ type: fc.constant("typed" as const), fact, text: fc.string({ maxLength: 6 }) }),
	fc.record({ type: fc.constant("saved" as const), fact }),
);

describe("the owner's drafts of memory facts", () => {
	it("hold each fact's last typing until its own save succeeds, and nothing after", () => {
		fc.assert(
			fc.property(fc.array(action, { maxLength: 12 }), (actions) => {
				const drafts = actions.reduce(factDrafts, {});
				for (const id of ["a", "b", "c"]) {
					const step = [...actions].reverse().find((each) => each.fact === id);
					if (step === undefined || step.type === "saved") expect(Object.hasOwn(drafts, id)).toBe(false);
					else expect(drafts[id]).toBe(step.text);
				}
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("show the draft, else the fact, and never save an empty one", () => {
		fc.assert(
			fc.property(
				fc.option(fc.string({ maxLength: 6 }), { nil: undefined }),
				fc.string({ maxLength: 6 }),
				(typed, stored) => {
					const drafts = typed === undefined ? {} : { a: typed };
					const shown = draftOf(drafts, { id: "a", text: stored });
					expect(shown).toBe(typed ?? stored);
					expect(savedText(drafts, { id: "a", text: stored })).toBe(shown.trim() === "" ? undefined : shown.trim());
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});
});
