/**
 * A watch's card says who asks and whom it wakes, each: what the owner allows is what runs, so the card never names the
 * asking agent as the one it wakes when another runs it.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { watchCard, watchScope } from "./watch-card.ts";

/** Agents by id, as the app names them: the lead's id names the companion. */
const NAMES: Record<string, string> = { lead: "Sancho", curro: "Curro", ana: "Ana", bo: "Bo" };
const nameOf = (id: string) => NAMES[id] ?? id;
const id = fc.constantFrom("lead", "curro", "ana", "bo");

const name = fc.constantFrom("Curro", "Sancho", "Ana", "Bo");
const watch = fc.record(
	{
		agent: name,
		runsAs: name,
		shared: fc.boolean(),
		twin: fc.boolean(),
		kind: fc.constantFrom("new", "changed", "removed" as const),
	},
	{ requiredKeys: ["agent", "kind"] },
);

describe("a watch's card", () => {
	it("wakes the agent it runs as, and names the asking one as woken only when it is that agent", () => {
		fc.assert(
			fc.property(watch, (w) => {
				const card = watchCard(w);
				const runsAs = w.runsAs ?? w.agent;
				expect(card.scope).toContain(runsAs);
				if (w.kind !== "removed") expect(card.does).toContain(`wakes ${runsAs} `);
				if (runsAs !== w.agent) {
					expect(card.asks.endsWith(` for ${runsAs}`)).toBe(true);
					expect(`${card.scope} ${card.does}`).not.toContain(`wakes ${w.agent}`);
					if (w.kind !== "removed") expect(card.does).toContain("not here");
				} else expect(card.does).not.toContain("not here");
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("says a twin only where one keeps following, and a shared watch says so", () => {
		fc.assert(
			fc.property(watch, (w) => {
				const card = watchCard(w);
				expect(card.twin !== undefined).toBe(w.twin === true && w.kind !== "removed");
				expect(card.scope.startsWith("Shared watch")).toBe(w.shared === true);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("a watch's card in another agent's chat", () => {
	it("names the agent the watch's record names, never the chat's agent, as the one it wakes", () => {
		const kind = fc.constantFrom("new", "changed", "removed" as const);
		fc.assert(
			fc.property(
				id,
				id,
				fc.boolean(),
				fc.array(fc.constant({}), { maxLength: 2 }),
				kind,
				(chat, owner, shared, twins, k) => {
					const scope = watchScope({ agent: owner, shared, twins }, nameOf);
					const card = watchCard({ agent: nameOf(chat), kind: k, ...scope });
					const runsAs = nameOf(owner);
					expect(card.scope).toContain(runsAs);
					if (k !== "removed") expect(card.does).toContain(`wakes ${runsAs} `);
					if (owner !== chat) expect(`${card.scope} ${card.does}`).not.toContain(`wakes ${nameOf(chat)}`);
					expect(scope.twin).toBe(twins.length > 0);
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});
});
