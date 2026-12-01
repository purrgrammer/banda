/**
 * The owner's move of a routine under faults (`move` in src/server/routines.ts): a SIGKILL on each side of every commit,
 * the move's among them, then generated runs of kills and a thrown fault as the click goes. Each process checks that
 * what the one before left is the routine as it was or the move done, never between (`stage` in the worker), and the
 * last one that the move is done whole: the routine's id, its run and its allowed versions kept, and a live task.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { RoutineRecord } from "../src/core/routines.ts";
import type { Fault } from "./fault/faults.ts";
import { PAST, pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";
import { pbtFaultRuns } from "./pbt.ts";

type Summary = {
	record: RoutineRecord;
	task?: string;
	box: { old: boolean; new: boolean };
	commits: number;
};

const run = async (schedules: readonly (readonly Fault[])[]) => {
	const { last, kills } = await runWorker("test/fault/routine-move-worker.ts", [await tempHome()], schedules);
	return { ...(last as Summary), kills };
};

function check(summary: Summary) {
	expect(summary.record.path, "where its record says its file is").toBe("routines/tea-time.md");
	expect(summary.record.runs, "its runs").toHaveLength(1);
	expect(summary.record.allowed, "its allowed versions").toHaveLength(2);
	expect(summary.task, "its task").toBe("sleeping");
	expect(summary.box).toEqual({ old: false, new: true });
}

describe("the owner's move of a routine under faults", () => {
	it("sweep: one kill on each side of every commit; the move is all or nothing, and done", async () => {
		const clean = await run([]);
		expect(clean.kills).toBe(0);
		check(clean);
		const faults: Fault[] = [{ point: "move", hit: 1, kind: "kill" }];
		for (let hit = 1; hit <= clean.commits + PAST; hit++)
			faults.push({ point: "commit:before", hit, kind: "kill" }, { point: "commit:after", hit, kind: "kill" });
		await pool(
			2,
			faults.map((fault) => async () => {
				const killed = await run([[fault]]);
				try {
					// a hit past a clean run's count may not come in this one
					if (fault.hit <= clean.commits) expect(killed.kills, "kills").toBe(1);
					check(killed);
				} catch (error) {
					throw new Error(`killed at ${fault.point} #${fault.hit}: ${(error as Error).message}`);
				}
			}),
		);
	}, 600_000);

	it("property: under any few kills and a click that fails, the move lands whole", async () => {
		const fault = fc.oneof(
			fc.record({
				point: fc.constantFrom("commit:before" as const, "commit:after" as const, "move" as const),
				hit: fc.integer({ min: 1, max: 20 }),
				kind: fc.constant("kill" as const),
			}),
			fc.record({ point: fc.constant("move" as const), hit: fc.constant(1), kind: fc.constant("error" as const) }),
		);
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.array(fault, { minLength: 1, maxLength: 2 }), { minLength: 1, maxLength: 3 }),
				async (schedules) => {
					check(await run(schedules));
				},
			),
			{ numRuns: pbtFaultRuns(5) },
		);
	}, 600_000);
});
