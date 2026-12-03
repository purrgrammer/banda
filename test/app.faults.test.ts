import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Fault, FaultPoint } from "./fault/faults.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";
import { pbtFaultRuns } from "./pbt.ts";

type Summary = {
	artifacts: { kind: string; path: string; versions: { n: number; by: string; sha: string }[] }[];
	blobs: string[];
	box: string;
	/** The bytes the stood-in build makes, their sha. */
	built: string;
	open: number;
	parked: unknown[];
	commits: number;
	models: number;
	puts: number;
	ran: number;
};

const run = async (schedules: readonly (readonly Fault[])[]) => {
	const { last, kills } = await runWorker("test/fault/app-worker.ts", [await tempHome()], schedules);
	return { ...(last as Summary), kills };
};

/**
 * The app invariants, whatever was killed and when: one artifact, an app at the build's output, with exactly one
 * version holding the bytes the build made, its blob on disk and the box's output the same; every build task ended;
 * nothing parked.
 */
function check(summary: Summary) {
	const sha = summary.built;
	expect(summary.artifacts).toEqual([
		{
			kind: "app",
			path: expect.stringMatching(/\/apps\/counter\/dist\/index\.html$/),
			versions: [{ n: 1, by: "companion", sha }],
		},
	]);
	expect(summary.blobs).toEqual([sha]);
	expect(summary.box).toBe(sha);
	expect(summary.open).toBe(0);
	expect(summary.parked).toEqual([]);
}

const POINTS: FaultPoint[] = ["commit:before", "commit:after", "model", "artifact:blob", "app:build", "app:built"];

describe("app builds under faults", () => {
	it("sweep: one kill at every commit, model request, blob write and build boundary; one version, whole", async () => {
		const clean = await run([]);
		check(clean);
		expect(clean.ran).toBe(1);
		const faults: Fault[] = [];
		for (let hit = 1; hit <= clean.commits; hit++)
			faults.push({ point: "commit:before", hit, kind: "kill" }, { point: "commit:after", hit, kind: "kill" });
		for (let hit = 1; hit <= clean.models; hit++) faults.push({ point: "model", hit, kind: "kill" });
		for (let hit = 1; hit <= clean.puts; hit++) faults.push({ point: "artifact:blob", hit, kind: "kill" });
		for (let hit = 1; hit <= clean.ran; hit++)
			faults.push({ point: "app:build", hit, kind: "kill" }, { point: "app:built", hit, kind: "kill" });
		await pool(
			8,
			faults.map((fault) => async () => {
				const killed = await run([[fault]]);
				try {
					expect(killed.kills).toBe(1);
					check(killed);
				} catch (error) {
					throw new Error(`killed at ${fault.point} #${fault.hit}: ${(error as Error).message}`);
				}
			}),
		);
	}, 900_000);

	it("property: under any few kills, the version, its blob and the box agree", async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.array(
					fc.record({
						point: fc.constantFrom(...POINTS),
						hit: fc.integer({ min: 1, max: 30 }),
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
