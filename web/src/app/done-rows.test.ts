/**
 * A settled card's row says what happened as the store recorded it: what an approved effect did, in the past, only
 * on a yes; what it did not do otherwise, and why. A card seen open folds as the owner watches; one answered before the
 * chat opened, or already folded, is the row from the start.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import type { Ended } from "../lib/chat.ts";
import { approvalRow, didWords, foldedAtFirst, openCards, past, questionRow } from "./done-rows.ts";

const ended: fc.Arbitrary<Ended | undefined> = fc.option(
	fc.record(
		{
			outcome: fc.constantFrom("answered", "dismissed", "expired", "cancelled" as const),
			answer: fc.constantFrom("approve", "deny"),
			inChat: fc.boolean(),
			said: fc.constantFrom("Approved", "Approved, as you edited it", "Declined", "TP 1351", "No answer in time"),
		},
		{ requiredKeys: ["outcome", "said"] },
	) as fc.Arbitrary<Ended>,
	{ nil: undefined },
);
const verb = fc.option(fc.constantFrom("Comment", "Merge", "Send", "Stop", "Create", "Run", "Label"), {
	nil: undefined,
});
const label = fc.constantFrom("Comment on banda #34", "Create an issue in banda", "Run npm test", "Send email to Ana");

describe("a settled approval's row", () => {
	it("says what was done only on a yes, and what was not done, and why, otherwise", () => {
		fc.assert(
			fc.property(verb, label, ended, (effect, words, end) => {
				const row = approvalRow(effect, words, end);
				const yes = end?.outcome === "answered" && end.answer === "approve";
				if (yes) expect(row.action.startsWith(past(effect ?? "Allow"))).toBe(true);
				else {
					expect(["declined", "expired", "stopped"]).toContain(row.kind);
					expect(row.note).toBeUndefined();
					expect(row.action).toMatch(
						end?.outcome === "expired"
							? /^not done, no answer in time/
							: end?.outcome === "cancelled"
								? /^stopped/
								: /^didn't /,
					);
				}
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("says how it was approved past the yes itself, and nothing when it was a plain yes", () => {
		expect(
			approvalRow("Comment", "Comment on banda #34", { outcome: "answered", answer: "approve", said: "Approved" }),
		).toEqual({ kind: "comment", action: "commented on banda #34", note: undefined });
		expect(
			approvalRow("Send", "Send email to Ana", {
				outcome: "answered",
				answer: "approve",
				said: "Approved, as you edited it",
			}).note,
		).toBe("as you edited it");
		expect(didWords("Run npm test", "Run")).toBe("ran npm test");
	});
});

describe("a settled question's row", () => {
	it("names the answer picked on the card, says one given in the chat, and says why there was none", () => {
		fc.assert(
			fc.property(fc.constant("Which flight?"), ended, (question, end) => {
				const row = questionRow(question, end);
				if (end?.outcome === "answered" && end.inChat !== true)
					expect(row).toEqual({ kind: "answer", action: "answered", where: end.said, title: question });
				else {
					expect(row.where).toBe(question);
					expect(row.kind === "answer").toBe(end?.outcome === "answered");
				}
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("folding", () => {
	it("folds as the owner watches only a card seen open, and only until it folded once", () => {
		const step = fc.constantFrom("open", "fold", "other" as const);
		fc.assert(
			fc.property(fc.array(step, { maxLength: 8 }), (steps) => {
				const cards = openCards();
				let open = false;
				for (const each of steps) {
					if (each === "open") cards.sawOpen("a");
					if (each === "fold") cards.sawFold("a");
					if (each === "other") cards.sawOpen("b");
					open = each === "open" ? true : each === "fold" ? false : open;
				}
				expect(cards.wasOpen("a")).toBe(open);
				expect(foldedAtFirst(true, cards.wasOpen("a"))).toBe(!open);
				expect(foldedAtFirst(false, cards.wasOpen("a"))).toBe(false);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});
