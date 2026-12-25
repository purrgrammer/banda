/**
 * A coding session's long report under kills and thrown faults. Its whole is a blob written before the commit that
 * names it and holds it (`harness:said-stored` falls between the two): wherever a process stopped, a report its record
 * names a blob of is that blob, on disk, the report's bytes, held by its session; one with no blob says it was cut. A
 * session that ended on its own keeps both of its reports whole. Then the step to the format in which a report names
 * its blob (Harnesses version 2, a version 1 doc read as it is), under a kill at every boundary of the runner and
 * generated runs of kills and thrown faults.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { HOME_FORMAT } from "../src/core/format.ts";
import type { Fault } from "./fault/faults.ts";
import { FORMAT_POINTS } from "./fault/format-scenario.ts";
import { FROM, seed } from "./fault/harness-said-scenario.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";
import { pbtFaultRuns } from "./pbt.ts";

type Said = { cut: boolean; blob: boolean; whole: boolean; held: boolean; said: boolean };
type Summary = { state: string; woke: string[]; prompts: number; orphans: number; parked: unknown[]; saids: Said[] };

let n = 0;
const said = async (schedules: readonly (readonly Fault[])[], mode: "said" | "saidv2" | "saidslow" = "said") => {
	const mark = `banda-harness-said-fault-${process.pid}-${n++}`;
	const { last, kills } = await runWorker("test/fault/harness-worker.ts", [await tempHome(), mark, mode], schedules);
	return { ...(last as Summary), kills };
};

/** What holds wherever it stopped: one end, one wake, the ask sent at most once, never a name of a blob that is not it. */
function check(summary: Summary) {
	expect(["closed", "done", "interrupted", "failed"]).toContain(summary.state);
	expect(summary.woke).toHaveLength(1);
	expect(summary.prompts).toBeLessThanOrEqual(1);
	expect(summary.orphans).toBe(0);
	expect(summary.parked).toEqual([]);
	for (const one of summary.saids) {
		expect(one.cut).toBe(true);
		if (one.blob) expect(one).toMatchObject({ whole: true, held: true });
	}
	// ended on its own, both of its reports are whole (a thrown update may have lost a chunk before it was applied)
	if (summary.state === "closed" || summary.state === "done")
		expect(summary.saids).toMatchObject(Array(2).fill({ cut: true, blob: true, whole: true, held: true }));
}

describe("a coding session's long report under faults", () => {
	it("sweep: one kill at every commit and where its blob is stored, and errors where they may throw", async () => {
		const clean = await said([]);
		check(clean);
		expect(clean.state).toBe("closed");
		// with no fault, each is what the harness said, character for character
		expect(clean.saids.map((one) => one.said)).toEqual([true, true]);
		const commits = (clean as unknown as { commits: number }).commits;
		const faults: Fault[] = [
			{ point: "harness:said-stored", hit: 1, kind: "kill" },
			{ point: "harness:said-stored", hit: 1, kind: "error" },
			{ point: "harness:update", hit: 1, kind: "kill" },
		];
		for (let hit = 1; hit <= commits; hit++)
			faults.push({ point: "commit:before", hit, kind: "kill" }, { point: "commit:after", hit, kind: "kill" });
		await pool(
			2,
			faults.map((fault) => async () => {
				const killed = await said([[fault]]);
				try {
					if (fault.kind === "kill") expect(killed.kills).toBe(1);
					check(killed);
				} catch (error) {
					throw new Error(`${fault.kind} at ${fault.point} #${fault.hit}: ${(error as Error).message}`);
				}
			}),
		);
	}, 600_000);

	it("holds across generated kills and thrown faults, one process after another", async () => {
		// thrown where the session may throw; at a commit, only killed (the worker's own commits are not retried)
		const fault = fc.oneof(
			fc.record({
				point: fc.constantFrom("harness:said-stored" as const, "harness:update" as const),
				hit: fc.integer({ min: 1, max: 3 }),
				kind: fc.constantFrom("kill" as const, "error" as const),
			}),
			fc.record({
				point: fc.constantFrom("commit:before" as const, "commit:after" as const),
				hit: fc.integer({ min: 1, max: 6 }),
				kind: fc.constant("kill" as const),
			}),
		);
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.array(fault, { minLength: 1, maxLength: 2 }), { maxLength: 3 }),
				async (schedules) => {
					check(await said(schedules));
				},
			),
			{ numRuns: pbtFaultRuns(10) },
		);
	}, 600_000);
});

describe("a long report whose turn ends while background work runs on, under faults", () => {
	it("a kill once its turn's report was stored leaves both reports whole, named and held", async () => {
		const clean = await said([], "saidv2");
		check(clean);
		expect(clean.state).toBe("done");
		expect(clean.saids.map((one) => one.said)).toEqual([true, true]);
		// the daemon dies while the background command runs: the report that had ended is not lost
		const killed = await said([[{ point: "harness:turn-stored", hit: 1, kind: "kill" }]], "saidv2");
		expect(killed.kills).toBe(1);
		check(killed);
		expect(killed.state).toBe("interrupted");
		expect(killed.saids).toMatchObject(Array(2).fill({ cut: true, blob: true, whole: true, held: true, said: true }));
		await pool(
			2,
			[
				{ point: "harness:turn-stored", hit: 1, kind: "error" },
				{ point: "harness:said-stored", hit: 1, kind: "kill" },
				{ point: "harness:said-stored", hit: 1, kind: "error" },
				{ point: "harness:settle", hit: 1, kind: "kill" },
			].map((fault) => async () => {
				const run = await said([[fault as Fault]], "saidv2");
				try {
					check(run);
				} catch (error) {
					throw new Error(`${fault.kind} at ${fault.point} #${fault.hit}: ${(error as Error).message}`);
				}
			}),
		);
	}, 300_000);
});

describe("a long report whose turn ends well after its last chunk, under faults", () => {
	it("a kill right after the flush at the turn's end finds the report stored, whole, named and held", async () => {
		// its last chunk was flushed long before its turn ended: nothing but the turn's end stores it
		const killed = await said([[{ point: "harness:turn-stored", hit: 1, kind: "kill" }]], "saidslow");
		expect(killed.kills).toBe(1);
		check(killed);
		expect(killed.state).toBe("interrupted");
		expect(killed.saids).toMatchObject(Array(2).fill({ cut: true, blob: true, whole: true, held: true, said: true }));
	}, 120_000);
});

describe("the step to the format in which a report names its blob", () => {
	const WORKER = "test/fault/harness-said-worker.ts";
	const STEPS = HOME_FORMAT - FROM;
	const step = async (schedules: Fault[][]) => {
		const home = await tempHome();
		await seed(home);
		const result = await runWorker(WORKER, [home], schedules);
		// settled, a later start runs no step
		expect((await runWorker(WORKER, [home], [])).last).toEqual({ attempts: 1 });
		return result;
	};

	it("sweeps a kill at every boundary of the runner", async () => {
		const hitsOf = (point: (typeof FORMAT_POINTS)[number]) =>
			point === "format:before" || point === "format:settled" ? 1 : STEPS;
		const kills = FORMAT_POINTS.flatMap((point) =>
			Array.from({ length: hitsOf(point) }, (_, i): Fault => ({ point, hit: i + 1, kind: "kill" })),
		);
		await pool(
			2,
			kills.map((kill) => async () => expect((await step([[kill]])).kills, `${kill.point} #${kill.hit}`).toBe(1)),
		);
	}, 120_000);

	it("settles across generated kills and thrown faults, one process after another", async () => {
		const fault = fc.record({
			point: fc.constantFrom(...FORMAT_POINTS),
			hit: fc.integer({ min: 1, max: STEPS }),
			kind: fc.constantFrom("kill" as const, "error" as const),
		});
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.array(fault, { minLength: 1, maxLength: 2 }), { maxLength: 4 }),
				async (schedules) => {
					await step(schedules);
				},
			),
			{ numRuns: pbtFaultRuns(15) },
		);
	}, 120_000);
});
