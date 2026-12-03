/**
 * A pick in the search palette goes where its row says: a chat's hit opens at its message, a group's at its entry; a
 * hit answered for an older query is shown but goes nowhere; and a new agent's name another already has is taken.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SearchHit } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { nameTaken, staleOf, targetOf } from "./search-target.ts";

const hit: fc.Arbitrary<SearchHit> = fc.oneof(
	fc.record({
		kind: fc.constant("chat" as const),
		chat: fc.nat(9),
		agent: fc.constantFrom("sancho", "mara"),
		entry: fc.nat(99),
		by: fc.constantFrom("owner", "agent" as const),
		text: fc.string({ maxLength: 8 }),
		at: fc.nat(),
	}),
	fc.record({
		kind: fc.constant("group" as const),
		room: fc.nat(9),
		entry: fc.nat(99),
		who: fc.constantFrom("owner", "mara"),
		text: fc.string({ maxLength: 8 }),
		at: fc.nat(),
	}),
	fc.record({
		kind: fc.constant("artifact" as const),
		id: fc.string({ unit: fc.constantFrom(..."0123456789abcdef"), minLength: 16, maxLength: 16 }),
		title: fc.string(),
		text: fc.string(),
	}),
);
const query = fc.constantFrom("tea", "tea time", "plans");

describe("a pick in the search palette", () => {
	it("opens a hit at its own message while its answer is current, and nowhere once a newer query is typed", () => {
		fc.assert(
			fc.property(fc.array(hit, { minLength: 1, maxLength: 5 }), fc.nat(), query, query, (hits, n, asked, typed) => {
				const index = n % hits.length;
				const to = targetOf(`hit:${index}`, [], { hits, for: asked }, typed);
				const one = hits[index];
				if (staleOf({ hits, for: asked }, typed)) expect(to).toBeUndefined();
				else if (one?.kind === "chat") expect(to).toEqual({ name: "agent", id: one.agent, at: one.entry });
				else if (one?.kind === "group") expect(to).toEqual({ name: "group", room: one.room, at: one.entry });
				else expect(to).toEqual({ name: "artifact", id: one?.id });
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("goes to agents, skills, pages and recent rows whatever the hits, and nowhere for a row or hit not there", () => {
		const rows = [{ id: "agent:sancho", to: { name: "agent" as const, id: "sancho" } }];
		const stale = { hits: [], for: "older" };
		expect(targetOf("recent:agent:sancho", rows, stale, "new")).toEqual({ name: "agent", id: "sancho" });
		expect(targetOf("recent:gone", rows, stale, "new")).toBeUndefined();
		expect(targetOf("agent:mara", [], stale, "new")).toEqual({ name: "agent", id: "mara" });
		expect(targetOf("skill:brief", [], stale, "new")).toEqual({ name: "skill", id: "brief" });
		expect(targetOf("page:settings", [], stale, "new")).toEqual({ name: "settings" });
		expect(targetOf("hit:3", [], { hits: [], for: "new" }, "new")).toBeUndefined();
	});
});

describe("a new agent's name", () => {
	it("is taken when another agent has it, whatever its case or blanks at its ends", () => {
		fc.assert(
			fc.property(
				fc.array(fc.constantFrom("Sancho", "Mara", "Ana Lu")),
				fc.constantFrom("sancho", " MARA ", "Bo", "ana lu"),
				(names, typed) => {
					expect(nameTaken(names, typed)).toBe(names.some((name) => name.toLowerCase() === typed.trim().toLowerCase()));
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});
});
