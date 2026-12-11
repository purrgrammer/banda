/**
 * The step that adds the connections a home made by 0.1.0-alpha.8 or earlier had in effect
 * (`src/core/format-connections-added.ts`), under kills: a SIGKILL at every boundary of the runner around it and on each
 * side of its commit, then generated runs of kills and thrown faults. Each process checks what the one before left (the
 * doc as stored or converted), and the last one that the connections are added with their accounts and switches.
 */
import fc from "fast-check";
import { expect, it } from "vitest";
import { HOME_FORMAT } from "../src/core/format.ts";
import { seed } from "./fault/connections-added-scenario.ts";
import type { Fault } from "./fault/faults.ts";
import { FORMAT_POINTS } from "./fault/format-scenario.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";
import { pbtFaultRuns } from "./pbt.ts";

const WORKER = "test/fault/connections-added-worker.ts";
/** The build's steps from the format the home is seeded in: the runner marks and returns from each. */
const STEPS = HOME_FORMAT - 9;
const points = [...FORMAT_POINTS, "commit:before", "commit:after"] as const;

const run = async (schedules: Fault[][]) => {
	const home = await tempHome();
	await seed(home);
	const result = await runWorker(WORKER, [home], schedules);
	// settled, a later start runs no step and commits nothing
	expect((await runWorker(WORKER, [home], [])).last).toEqual({ attempts: 1, commits: 0 });
	return result;
};

it("sweeps a kill at every boundary of the runner and on each side of the step's commit", async () => {
	// the step commits once: found on a run that meets no fault, so a commit the store adds is swept too
	const { commits } = (await run([])).last as { commits: number };
	expect(commits).toBeGreaterThan(0);
	const hitsOf = (point: (typeof points)[number]) =>
		point.startsWith("commit:") ? commits : point === "format:before" || point === "format:settled" ? 1 : STEPS;
	const kills = points.flatMap((point) =>
		Array.from({ length: hitsOf(point) }, (_, i): Fault => ({ point, hit: i + 1, kind: "kill" })),
	);
	await pool(
		2,
		kills.map((kill) => async () => expect((await run([[kill]])).kills, `${kill.point} #${kill.hit}`).toBe(1)),
	);
}, 120_000);

it("settles across generated kills and thrown faults, one process after another", async () => {
	const fault = fc.record({
		point: fc.constantFrom(...points),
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
