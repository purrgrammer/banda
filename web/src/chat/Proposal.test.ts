/**
 * An agent's proposal card: an update previews its fields before and after with no private id, and the text the owner
 * may edit is theirs once accepted: accepting sends only what they changed, and refuses a change that would not run.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Proposal } from "../../../src/core/proposals.ts";
import { proposalView } from "../../../src/server/proposals.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { declineWords, proposalText } from "./proposal-text.ts";

describe("an agent's update, as its card is given it", () => {
	it("previews each field before and after, and never the agent's private id", () => {
		const proposal: Proposal = {
			id: "private-id",
			chat: 1,
			from: "mara",
			kind: "agentChange",
			agent: "private-agent-id",
			displayName: "Mara",
			base: "base-sha",
			before: "---\nname: Mara\ndescription: Trip planner.\n---\nOld personality.\n",
			result: "---\nname: Mara\ndescription: Travel planner.\n---\nNew personality.\n",
			at: 1,
			state: "pending",
		};
		const shown = proposalView(proposal);
		if (shown?.kind !== "agentChange") throw new Error("valid proposal did not produce a preview");
		// what the card draws of it: the two definitions, before and after
		const words = JSON.stringify([shown.beforeAgent, shown.proposedAgent]);
		for (const text of ["Trip planner.", "Travel planner.", "Old personality.", "New personality."])
			expect(words).toContain(text);
		expect(words).not.toContain("private-agent-id");
		expect(declineWords(shown.kind)).toBe("Keep current");
		expect(declineWords("agent")).toBe("Cancel");
	});
});

const line = fc.oneof(
	fc.constantFrom("", " ", "Writes drafts", "two\nlines", "a".repeat(241)),
	fc.string({ maxLength: 12 }),
);
const text = fc.record({ description: line, instructions: line }, { requiredKeys: [] });
const state = fc.constantFrom("pending", "accepted", "declined" as const);

describe("a proposal's text", () => {
	it("sends only what the owner changed, and shows it as theirs: typed while pending, accepted after", () => {
		fc.assert(
			fc.property(text, text, state, fc.option(text, { nil: undefined }), (proposed, typed, at, edited) => {
				const { shown, changes, editedAny } = proposalText(proposed, typed, at, edited);
				for (const field of ["description", "instructions"] as const) {
					const changed =
						proposed[field] !== undefined && typed[field] !== undefined && typed[field] !== proposed[field];
					expect(changes[field]).toBe(changed ? typed[field] : undefined);
					const expected =
						(at === "pending" ? typed[field] : at === "accepted" ? (edited?.[field] ?? typed[field]) : undefined) ??
						proposed[field] ??
						"";
					expect(shown(field)).toBe(expected);
				}
				expect(editedAny).toBe(
					(["description", "instructions"] as const).some(
						(field) => proposed[field] !== undefined && shown(field) !== proposed[field],
					),
				);
				// declined, the agent's text shows: nothing of the owner's was taken
				if (at === "declined") expect(editedAny).toBe(false);
			}),
			{ numRuns: pbtRuns(300) },
		);
	});

	it("refuses to accept a change to an empty or many-line description, one past 240 characters, or empty instructions", () => {
		fc.assert(
			fc.property(text, text, (proposed, typed) => {
				const { changes, invalid, blocked } = proposalText(proposed, typed, "pending", undefined);
				const description = typed.description ?? proposed.description ?? "";
				const bad = {
					description: description.trim() === "" || /[\r\n]/.test(description) || description.length > 240,
					instructions: (typed.instructions ?? proposed.instructions ?? "").trim() === "",
				};
				expect(invalid.description !== undefined).toBe(bad.description);
				expect(invalid.instructions !== undefined).toBe(bad.instructions);
				expect(blocked).toBe((Object.keys(changes) as ("description" | "instructions")[]).some((field) => bad[field]));
			}),
			{ numRuns: pbtRuns(300) },
		);
	});
});
