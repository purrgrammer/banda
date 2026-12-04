import { describe, expect, it } from "vitest";
import { OUTSIDE_WARNING, SCRIPT_RESULT } from "../src/core/codemode.ts";
import type { Fault } from "./fault/faults.ts";
import { PAST, pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";

type Summary = {
	scripts: { text: string; details: unknown; isError: boolean }[];
	lookups: number[];
	parked: unknown[];
	open: number;
	commits: number;
};

const run = async (schedules: readonly (readonly Fault[])[]) => {
	const { last, kills } = await runWorker("test/fault/codemode-worker.ts", [await tempHome()], schedules);
	return { ...(last as Summary), kills };
};

/**
 * Whatever was killed: the script ends once, with the three answers in order and framed (its second call read from
 * outside), its three calls listed as made and done; each call ran at least once (a rerun after a kill may run one
 * again, by its own replay policy); nothing is parked or left open.
 */
function check(summary: Summary) {
	expect(summary.open).toBe(0);
	expect(summary.parked).toEqual([]);
	expect(summary.scripts).toHaveLength(1);
	const [script] = summary.scripts as [Summary["scripts"][number]];
	expect(script.isError).toBe(false);
	expect(script.text.startsWith(`${OUTSIDE_WARNING}\n<${SCRIPT_RESULT}>\n`)).toBe(true);
	expect(script.text).toContain("Script completed");
	expect(script.text).toContain("item-1,item-2,item-3");
	expect(script.text.endsWith(`\n</${SCRIPT_RESULT}>`)).toBe(true);
	expect(script.details).toMatchObject({
		outside: "read",
		calls: [
			{ id: 1, name: "lookup", args: '{"n":1}', status: "ok" },
			{ id: 2, name: "lookup", args: '{"n":2}', status: "ok" },
			{ id: 3, name: "lookup", args: '{"n":3}', status: "ok" },
		],
	});
	for (const n of [1, 2, 3]) expect(summary.lookups.filter((each) => each === n).length).toBeGreaterThanOrEqual(1);
	// the script asked for each item in order; a rerun asks again from where the journal left it, never out of order
	expect([...summary.lookups].sort((a, b) => a - b)).toEqual(summary.lookups);
}

describe("a script under faults", () => {
	it("sweep: one kill at every commit of the turn, the script's journal and its calls", async () => {
		const clean = await run([]);
		check(clean);
		expect(clean.kills).toBe(0);
		expect(clean.lookups).toEqual([1, 2, 3]);
		const faults: Fault[] = [];
		for (let hit = 1; hit <= clean.commits + PAST; hit++)
			faults.push({ point: "commit:before", hit, kind: "kill" }, { point: "commit:after", hit, kind: "kill" });
		await pool(
			2,
			faults.map((fault) => async () => {
				const killed = await run([[fault]]);
				try {
					// a kill past the run's last commit lands nowhere: a run without faults, held to the same invariants
					expect(killed.kills).toBeLessThanOrEqual(1);
					check(killed);
				} catch (error) {
					throw new Error(`killed at ${fault.point} #${fault.hit}: ${(error as Error).message}`);
				}
			}),
		);
	}, 600_000);
});
