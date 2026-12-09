/**
 * A Lightning payment under kills (principle 10): Lightning added as shipped, a wallet given, then one approved payment,
 * with one kill at every commit and at each effect boundary of it. A payment is never repeated by banda alone: the owner
 * is asked again, and here always says Retry. Whatever was killed and when, the wallet paid the invoice once, and what
 * the agent was told is that it was paid.
 */
import { expect, it } from "vitest";
import type { Fault, FaultPoint } from "./fault/faults.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";

const effects = ["connection:call", "wallet:send", "connection:answered", "answer", "model"] as const;
type Summary = {
	outcome: { status: string };
	parked: unknown[];
	answers: string[];
	open: number;
	paid: number;
	said: string;
	commits: number;
	points: Record<(typeof effects)[number], number>;
};

async function run(schedules: readonly (readonly Fault[])[] = []) {
	const { last, kills } = await runWorker("test/fault/lightning-pay-worker.ts", [await tempHome()], schedules);
	const summary = last as Summary;
	const at = JSON.stringify(schedules);
	expect(summary.outcome.status, at).toBe("completed");
	expect(summary.parked, at).toEqual([]);
	expect(summary.open, at).toBe(0);
	expect(summary.paid, at).toBe(1);
	expect(summary.said, at).toContain('\\"state\\":\\"paid\\"');
	return { ...summary, kills };
}

it("a payment is made once, whatever is killed and however often the owner says Retry", async () => {
	const clean = await run();
	expect(clean.answers).toEqual(["approve"]);
	const faults: Fault[] = [];
	for (const point of effects)
		for (let hit = 1; hit <= clean.points[point]; hit++) faults.push({ point, hit, kind: "kill" });
	for (const point of ["commit:before", "commit:after"] as const satisfies readonly FaultPoint[])
		for (let hit = 1; hit <= clean.commits; hit++) faults.push({ point, hit, kind: "kill" });
	await pool(
		2,
		faults.map((fault) => async () => {
			expect((await run([[fault]])).kills, JSON.stringify(fault)).toBe(1);
		}),
	);
}, 1_800_000);
