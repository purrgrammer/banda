import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { EndedData, RoutineRecord, WakeData } from "../src/core/routines.ts";
import type { Fault, FaultPoint } from "./fault/faults.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";
import { pbtFaultRuns } from "./pbt.ts";

const NEW = "---\ndescription: Tea time\ncron: 0 8 * * 1-5\nruns_a_day: 5\n---\nRemind the owner to drink tea.\n";
/** The edited routine's first due time: Tuesday 3 November 2026, 08:00 (the worker's clock is Monday 09:00). */
const DUE = new Date(2026, 10, 3, 8, 0).getTime();

type Summary = {
	accepted: string;
	box: string;
	brief: { accepted?: string; box: string; record?: RoutineRecord; names: string[] };
	record: RoutineRecord;
	pr: {
		record?: RoutineRecord;
		accepted?: string;
		ended: EndedData[];
		runs: number[];
		ends: number;
	};
	task?: { status: string; until?: number; checkpoint?: { phase: string; due?: number } };
	wakes: WakeData[];
	turns: ({ status: string } | undefined)[];
	requests: Record<string, { entries: number; stats: number }>;
	sent: string[];
	parked: unknown[];
	commits: number;
	models: number;
};

const run = async (schedules: readonly (readonly Fault[])[]) => {
	const { last, kills } = await runWorker("test/fault/routine-worker.ts", [await tempHome()], schedules);
	return { ...(last as Summary), kills };
};

/**
 * The invariants of the owner's actions on a routine: the accepted file ends as the edited one, never a third,
 * and once the owner's edit took the box holds exactly what the store accepted, with only the schedule line changed;
 * the routine's task sleeps until the accepted file's next due time, not the old one's; the click run now ran once,
 * whatever was killed and however often it was sent; its run ended and what it said reached the owner; its stats count
 * each of its requests once (the chat it speaks in has no run at work here: a run at work when a routine's line lands in
 * its chat is test/run-stats.test.ts's case); nothing is parked. The routine a run ended is ended once, whatever was
 * killed and replayed: held with the run's why, its file as accepted, one line in its chat, and its record naming the
 * one run that ended it.
 */
function check(summary: Summary) {
	expect(summary.accepted, "the accepted file").toBe(NEW);
	expect(summary.box, "the box's file").toBe(NEW);
	expect(summary.record.edit, "an edit the box does not hold").toBeUndefined();
	expect(summary.task?.status, "its task").toBe("sleeping");
	expect(summary.task?.checkpoint?.due, "its next due time").toBe(DUE);
	expect(
		summary.wakes.filter((wake) => wake.owner === true && wake.routine === "tea"),
		"the owner's runs",
	).toHaveLength(1);
	expect(summary.wakes.filter((wake) => wake.owner !== true)).toEqual([]);
	expect(summary.record.ranNow).toEqual(["k1"]);
	for (const turn of summary.turns) expect(turn?.status, "a run").toBe("completed");
	// tea's and pr's, once each
	expect(summary.turns).toHaveLength(2);
	// the routine its run ended: ended once, with the run's why, its file left as it was
	expect(summary.pr.record?.paused, "the ended routine").toBe("ended");
	expect(summary.pr.record?.ended?.why).toBe("PR 142 merged.");
	expect(summary.pr.record?.ranNow).toEqual(["k2"]);
	expect(summary.pr.accepted, "its file").toMatch(/Look at PR 142 until it merges\./);
	expect(
		summary.pr.ended.map((line) => [line.routine, line.why]),
		"its chat's lines",
	).toEqual([["pr", "PR 142 merged."]]);
	// one run, the one its record names: it said nothing else, so it drew no wake line
	expect(summary.pr.runs, "its runs").toEqual([summary.pr.record?.ended?.run]);
	expect(
		summary.wakes.filter((wake) => wake.routine === "pr"),
		"its runs' lines",
	).toEqual([]);
	for (const [conversation, { entries, stats }] of Object.entries(summary.requests))
		expect(stats, `the requests conversation ${conversation}'s runs' stats count`).toBe(entries);
	expect(Object.values(summary.requests).reduce((sum, { stats }) => sum + stats, 0)).toBeGreaterThan(0);
	expect(summary.sent.some((text) => text.includes('asked your routine \\"tea\\" to run now'))).toBe(true);
	expect(summary.parked).toEqual([]);
	// the owner's own routine: made once, in the store and the box alike, the lead's, scheduled, nothing left to write
	// once, in the lead's own folder: never again under another name after a kill, nor as a shared one
	expect(summary.brief.names.sort(), "the routines").toEqual([
		"agents/sancho/routines/brief.md",
		"routines/pr.md",
		"routines/tea.md",
	]);
	expect(summary.brief.box, "the box's copy of the owner's routine").toBe(summary.brief.accepted);
	expect(summary.brief.record?.agent).toBe("sancho");
	expect(summary.brief.record?.edit, "a routine the box does not hold").toBeUndefined();
	expect(summary.brief.record?.task, "its task").toBeDefined();
}

const POINTS: FaultPoint[] = [
	"commit:before",
	"commit:after",
	"model",
	"when:before",
	"when:after",
	"send:before",
	"send:after",
	"end:before",
	"end:after",
];

describe("the owner's routine actions under faults", () => {
	it("sweep: one kill at every commit, box write, model request and send; the edit lands whole, run now runs once", async () => {
		const clean = await run([]);
		expect(clean.kills).toBe(0);
		check(clean);
		expect(clean.pr.ends, "the run's end_routine calls").toBe(1);
		const faults: Fault[] = [
			{ point: "end:before", hit: 1, kind: "kill" },
			{ point: "end:after", hit: 1, kind: "kill" },
			{ point: "when:before", hit: 1, kind: "kill" },
			{ point: "when:after", hit: 1, kind: "kill" },
			{ point: "send:before", hit: 1, kind: "kill" },
			{ point: "send:after", hit: 1, kind: "kill" },
		];
		for (let hit = 1; hit <= clean.commits; hit++)
			faults.push({ point: "commit:before", hit, kind: "kill" }, { point: "commit:after", hit, kind: "kill" });
		for (let hit = 1; hit <= clean.models; hit++) faults.push({ point: "model", hit, kind: "kill" });
		await pool(
			8,
			faults.map((fault) => async () => {
				try {
					const killed = await run([[fault]]);
					expect(killed.kills).toBe(1);
					check(killed);
				} catch (error) {
					throw new Error(`killed at ${fault.point} #${fault.hit}: ${(error as Error).message}`);
				}
			}),
		);
	}, 900_000);

	it("property: under any few kills, the edit lands whole and run now runs once", async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.array(
					fc.record({
						point: fc.constantFrom(...POINTS),
						hit: fc.integer({ min: 1, max: 40 }),
						kind: fc.constant("kill" as const),
					}),
					{ minLength: 1, maxLength: 3 },
				),
				async (kills) => {
					check(await run(kills.map((kill) => [kill])));
				},
			),
			{ numRuns: pbtFaultRuns(3) },
		);
	}, 600_000);
});
