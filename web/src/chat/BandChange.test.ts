/** What an agent changed of another, in words: each field it changed named once, in a list a person reads. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { defaultAvatarFace } from "../../../src/core/avatar-face.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { changedWords } from "./BandChange.tsx";

const face = defaultAvatarFace();
const receipt = (before: Record<string, unknown>) =>
	({
		kind: "agent",
		change: "updated",
		id: "atlas",
		agent: { name: "Atlas", face, description: "Checks fares.", instructions: "Compare and report." },
		before,
	}) as Parameters<typeof changedWords>[0];

describe("an agent's update, in words", () => {
	it("names the changed fields in order, the last after 'and'", () => {
		expect(changedWords(receipt({ description: "Tracks dates.", instructions: "Compare.", model: {} }))).toBe(
			"description, instructions and model",
		);
	});

	it("names every changed field once, joined as a list, and nothing when nothing changed", () => {
		const field = fc.constantFrom("description", "instructions", "model", "tier", "name");
		fc.assert(
			fc.property(fc.uniqueArray(field, { maxLength: 5 }), (fields) => {
				const words = changedWords(receipt(Object.fromEntries(fields.map((one) => [one, "was"]))));
				if (fields.length === 0) expect(words).toBe("");
				else if (fields.length === 1) expect(words).not.toContain(" and ");
				else expect(words.split(" and ")).toHaveLength(2);
				expect(words.split(/, | and /).filter(Boolean)).toHaveLength(fields.length);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});
