/**
 * The step to the format in which an artifact says which agent published it (`src/core/format.ts`: Artifacts version
 * 2, a version 1 doc read as it is), under kills: a SIGKILL at every boundary of the runner around it, then generated
 * runs of kills and thrown faults. The step converts nothing and commits nothing, so each process checks that what the
 * one before left reads back as format 11 stored it, and the last one that the mark says the build's format.
 */
import fc from "fast-check";
import { expect, it } from "vitest";
import { HOME_FORMAT } from "../src/core/format.ts";
import { FROM, seed } from "./fault/artifact-agent-scenario.ts";
import type { Fault } from "./fault/faults.ts";
import { FORMAT_POINTS } from "./fault/format-scenario.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";
import { pbtFaultRuns } from "./pbt.ts";

const WORKER = "test/fault/artifact-agent-worker.ts";
/** The build's steps from the format the home is seeded in: the runner marks and returns from each. */
const STEPS = HOME_FORMAT - FROM;

const run = async (schedules: Fault[][]) => {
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
		kills.map((kill) => async () => expect((await run([[kill]])).kills, `${kill.point} #${kill.hit}`).toBe(1)),
	);
}, 120_000);

it("settles across generated kills and thrown faults, one process after another", async () => {
	const fault = fc.record({
		point: fc.constantFrom(...FORMAT_POINTS),
		hit: fc.integer({ min: 1, max: STEPS }),
		kind: fc.constantFrom("kill" as const, "error" as const),
	});
	await fc.assert(
		fc.asyncProperty(fc.array(fc.array(fault, { minLength: 1, maxLength: 2 }), { maxLength: 4 }), async (schedules) => {
			await run(schedules);
		}),
		{ numRuns: pbtFaultRuns(15) },
	);
}, 120_000);
