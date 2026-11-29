/**
 * A page's own tool under kills (principle 10): a run that lists the page's tools and calls one twice, with a kill at
 * every commit and at each of the call's effect boundaries (marked started, about to be sent, sent, answered). Whatever
 * was killed and when, the Turn ends with nothing parked or open; no call ever reaches the page twice (each input at
 * most once), and a call that may have reached the page before a kill is never called again after the restart. In CI
 * only (`npm run test:faults`), never as a local gate.
 */
import { describe, expect, it } from "vitest";
import type { Fault, FaultPoint } from "./fault/faults.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";

type Summary = {
	outcome: { status: string };
	parked: unknown[];
	open: number;
	invoked: { n: number }[];
	commits: number;
};

const run = async (schedules: readonly (readonly Fault[])[]) => {
	const home = await tempHome();
	const { last, kills } = await runWorker("test/fault/page-tool-worker.ts", [home], schedules);
	return { ...(last as Summary), kills };
};

function check(summary: Summary) {
	expect(summary.outcome.status).toBe("completed");
	expect(summary.parked).toEqual([]);
	expect(summary.open).toBe(0);
	// never two invocations for one call: each input reached the page at most once
	const counts = new Map<number, number>();
	for (const { n } of summary.invoked) counts.set(n, (counts.get(n) ?? 0) + 1);
	for (const [n, count] of counts) expect(count, `input ${n}`).toBe(1);
	expect(summary.invoked.length).toBeLessThanOrEqual(2);
}

describe("a page's own tool under faults", () => {
	it("sweep: one kill at every commit and at each boundary of the call; never invoked twice, never again after a restart", async () => {
		const clean = await run([]);
		check(clean);
		expect(clean.invoked).toEqual([{ n: 1 }, { n: 2 }]);
		const points: [FaultPoint, number][] = [];
		for (const point of [
			"browser:page-tool:started",
			"browser:page-tool:invoke",
			"browser:page-tool:sent",
			"browser:page-tool:answered",
		] as const)
			points.push([point, 1], [point, 2]);
		points.push(["model", 1], ["model", 2], ["model", 3]);
		const faults: Fault[] = points.map(([point, hit]) => ({ point, hit, kind: "kill" }));
		for (let hit = 1; hit <= clean.commits; hit++)
			faults.push({ point: "commit:before", hit, kind: "kill" }, { point: "commit:after", hit, kind: "kill" });
		await pool(
			2,
			faults.map((fault) => async () => {
				const killed = await run([[fault]]);
				try {
					expect(killed.kills).toBe(1);
					check(killed);
					// killed after the call was marked started: that call never reaches the page after the restart
					const call = fault.hit;
					if (fault.point === "browser:page-tool:started" || fault.point === "browser:page-tool:invoke")
						expect(killed.invoked.filter(({ n }) => n === call)).toEqual([]);
					// killed once it reached the page: it did, once, and was not called again
					if (fault.point === "browser:page-tool:sent" || fault.point === "browser:page-tool:answered")
						expect(killed.invoked.filter(({ n }) => n === call)).toHaveLength(1);
				} catch (error) {
					throw new Error(`killed at ${fault.point} #${fault.hit}: ${(error as Error).message}`);
				}
			}),
		);
	}, 600_000);
});
