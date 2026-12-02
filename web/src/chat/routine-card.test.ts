/**
 * A routine's card says who asks and whom it runs as, each, and refuses an edit that would not run: what the owner
 * allows is what runs.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseSchedule } from "../../../src/core/schedule.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { routineCard, routineEdit, routineEditable, routineScope } from "./routine-card.ts";

/** Agents by id, as the app names them: the lead's id names the companion. */
const NAMES: Record<string, string> = { lead: "Sancho", curro: "Curro", ana: "Ana", bo: "Bo" };
const nameOf = (id: string) => NAMES[id] ?? id;
const id = fc.constantFrom("lead", "curro", "ana", "bo");

const name = fc.constantFrom("Curro", "Sancho", "Ana", "Bo");
const kind = fc.constantFrom("new", "changed", "removed", "moved" as const);
const routine = fc.record(
	{
		agent: name,
		runsAs: name,
		shared: fc.boolean(),
		twin: fc.constantFrom("own", "shared" as const),
		kind,
		was: fc.constant("Probe"),
		ask: fc.constantFrom("Check the inbox.", "Summarize the week."),
		schedule: fc.constantFrom("every 4h", "cron 0 8 * * 1-5"),
	},
	{ requiredKeys: ["agent", "kind", "ask"] },
);
const HINT = "every 4h";

describe("a routine's card", () => {
	it("runs as the agent its folder names, and never says it wakes the asking one when another runs it", () => {
		fc.assert(
			fc.property(routine, (r) => {
				const card = routineCard(r);
				const runsAs = r.runsAs ?? r.agent;
				expect(card.scope).toContain(runsAs);
				if (r.kind !== "removed") expect(card.does).toContain(`It wakes ${runsAs} `);
				if (runsAs !== r.agent) {
					expect(card.asks.endsWith(` for ${runsAs}`)).toBe(true);
					expect(card.does).not.toContain(`wakes ${r.agent}`);
					if (r.kind !== "removed") expect(card.does).toContain(`with ${runsAs}'s instructions and access`);
				}
				expect(card.twin !== undefined).toBe(r.twin !== undefined && r.kind !== "removed");
				expect(card.moved !== undefined).toBe(r.kind === "moved" && r.was !== undefined);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("is editable only while open and allowable, and never for a removal or a move", () => {
		fc.assert(
			fc.property(kind, fc.option(fc.string(), { nil: undefined }), fc.boolean(), (k, settled, canAllow) => {
				expect(routineEditable(k, settled, canAllow)).toBe(
					settled === undefined && canAllow && k !== "removed" && k !== "moved",
				);
			}),
		);
	});

	it("sends only what the owner changed, and refuses a schedule that does not parse or an emptied ask", () => {
		const text = fc.oneof(
			fc.constantFrom("every 4h", "cron 0 8 * * 1-5", "every 2h", "soon", "cron 99 * * * *", ""),
			fc.string({ maxLength: 12 }),
		);
		fc.assert(
			fc.property(
				routine,
				text,
				fc.oneof(fc.constantFrom("", "  ", "Check the inbox."), fc.string()),
				(r, when, ask) => {
					const { badWhen, badAsk, edit } = routineEdit(r, when, ask, HINT);
					const whenEdited = r.schedule !== undefined && when !== r.schedule;
					expect(edit?.when).toBe(whenEdited ? when : undefined);
					expect(edit?.ask).toBe(ask === r.ask ? undefined : ask);
					expect(badWhen !== undefined).toBe(whenEdited && parseSchedule(when) === undefined);
					expect(badAsk !== undefined).toBe(ask !== r.ask && ask.trim() === "");
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});
});

describe("a routine's card in another agent's chat", () => {
	it("names the agent the routine's record names, never the chat's agent, as the one it runs as and wakes", () => {
		fc.assert(
			fc.property(
				id,
				id,
				fc.boolean(),
				fc.array(fc.constant({}), { maxLength: 2 }),
				kind,
				(chat, owner, shared, twins, k) => {
					const scope = routineScope({ agent: owner, shared, twins }, nameOf);
					const card = routineCard({ agent: nameOf(chat), kind: k, ask: "Check the inbox.", ...scope });
					const runsAs = nameOf(owner);
					expect(scope.runsAs).toBe(runsAs);
					expect(card.scope).toContain(runsAs);
					if (k !== "removed") expect(card.does).toContain(`It wakes ${runsAs} `);
					if (owner !== chat) expect(card.does).not.toContain(`wakes ${nameOf(chat)}`);
					expect(scope.twin).toBe(twins.length === 0 ? undefined : shared ? "own" : "shared");
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});
});
