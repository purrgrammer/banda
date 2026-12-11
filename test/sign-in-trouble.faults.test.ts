/**
 * A sign-in that stops renewing, under kills (src/core/sign-in-trouble.ts): at every commit (the failure kept, each check
 * rescheduled, the clear) and in each check between its renewal and the commit that keeps what it found. Whatever was
 * killed, the trouble is kept while the provider refuses, cleared once it renews, and no check is left alive.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Fault } from "./fault/faults.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";
import { pbtFaultRuns } from "./pbt.ts";

type Summary = {
	failing: unknown;
	live: string[];
	checks: number;
	fresh: boolean;
	commits: number;
	renewals: number;
};

const run = async (schedules: readonly (readonly Fault[])[]) => {
	const { last, kills } = await runWorker("test/fault/sign-in-worker.ts", [await tempHome()], schedules);
	return { summary: last as Summary, kills };
};

/** The invariants: cleared, nothing checking, both checks made while it failed, and renewed once it could. */
const check = ({ summary }: Awaited<ReturnType<typeof run>>) => {
	expect(summary.failing).toBeNull();
	expect(summary.live).toEqual([]);
	expect(summary.checks).toBe(2);
	expect(summary.fresh).toBe(true);
};

describe("a sign-in that stops renewing, under kills", () => {
	it("sweep: one kill at every commit and in every check still ends it cleared, with no check alive", async () => {
		const clean = await run([]);
		check(clean);
		expect(clean.summary.renewals).toBeGreaterThanOrEqual(3);
		const faults: Fault[] = [];
		for (let hit = 1; hit <= clean.summary.commits; hit++)
			faults.push({ point: "commit:before", hit, kind: "kill" }, { point: "commit:after", hit, kind: "kill" });
		for (let hit = 1; hit <= clean.summary.renewals; hit++) faults.push({ point: "signin:check", hit, kind: "kill" });
		await pool(
			2,
			faults.map((fault) => async () => {
				const ran = await run([[fault]]);
				check(ran);
				expect(ran.kills).toBe(1);
			}),
		);
	}, 600_000);

	it("property: kills in several processes in a row still end it cleared, with no check alive", async () => {
		const point = fc.constantFrom("commit:before" as const, "commit:after" as const, "signin:check" as const);
		const kill = fc.record({ point, hit: fc.integer({ min: 1, max: 6 }), kind: fc.constant("kill" as const) });
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.array(kill, { minLength: 1, maxLength: 2 }), { minLength: 1, maxLength: 3 }),
				async (schedules) => {
					check(await run(schedules));
				},
			),
			{ numRuns: pbtFaultRuns(6) },
		);
	}, 600_000);
});
