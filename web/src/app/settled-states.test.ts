/**
 * A settled ask's card says what happened, as the store recorded it: answered on the card or in the chat, dismissed,
 * no answer in time, or stopped before it ran. Only a no reads as the owner's no, and only a yes that ran as done.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import type { Ended } from "../lib/chat.ts";
import { approvalState, notDoneKind, questionState } from "./settled-states.ts";

const ended: fc.Arbitrary<Ended> = fc.record(
	{
		outcome: fc.constantFrom("answered", "dismissed", "expired", "cancelled" as const),
		answer: fc.constantFrom("approve", "deny", "TP 1351"),
		inChat: fc.constant(true as const),
		said: fc.constantFrom("TP 1351", "Answered below", "Declined", "No answer in time", "Stopped before an answer"),
	},
	{ requiredKeys: ["outcome", "said"] },
) as fc.Arbitrary<Ended>;

describe("a settled ask", () => {
	it("reads as the owner's no exactly when they said no or let it go, and as done only for a yes that ran", () => {
		fc.assert(
			fc.property(ended, (end) => {
				const state = approvalState(end);
				const no = end.outcome === "dismissed" || (end.outcome === "answered" && end.answer !== "approve");
				expect(state.kind === "declined").toBe(no);
				expect(state.kind === "done").toBe(end.outcome === "answered" && end.answer === "approve");
				// no answer in time, or stopped (even after a yes), says what the store said: never a no
				if (end.outcome === "expired" || end.outcome === "cancelled")
					expect(state).toEqual({ kind: end.outcome, words: end.said });
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("as a question, says the answer picked on the card, never the chat's stand-in for one typed there", () => {
		fc.assert(
			fc.property(ended, (end) => {
				const state = questionState(end);
				if (end.outcome === "answered")
					expect(state).toEqual(
						end.inChat === true ? { kind: "answered", inChat: true } : { kind: "answered", answer: end.said },
					);
				else if (end.outcome === "dismissed") expect(state).toEqual({ kind: "dismissed" });
				else expect(state).toEqual({ kind: end.outcome, words: end.said });
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("folded into a row, marks what did not happen as its card does", () => {
		fc.assert(
			fc.property(ended, (end) => {
				const kind = notDoneKind(end);
				expect(kind).toBe(end.outcome === "expired" ? "expired" : end.outcome === "cancelled" ? "stopped" : "declined");
				// a row's mark agrees with its card: a no is declined on both, a stop or a lapse is never a no
				if (approvalState(end).kind === "declined") expect(kind).toBe("declined");
				if (kind !== "declined") expect(approvalState(end).kind).not.toBe("declined");
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
