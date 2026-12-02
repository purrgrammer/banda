/**
 * A watch's card says who asks and whom it wakes, each: what the owner allows is what runs, so the card never names the
 * asking agent as the one it wakes when another runs it.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { watchCard } from "./watch-card.ts";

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
