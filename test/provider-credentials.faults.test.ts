import fc from "fast-check";
import { expect, it } from "vitest";
import type { CredentialPoint } from "../src/core/provider-credentials.ts";
import type { Fault } from "./fault/faults.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";
import { pbtFaultRuns } from "./pbt.ts";

type Result = {
	stored: string | undefined;
	issued: number;
	latest: string | undefined;
	rejected: boolean;
	records: string[];
	left: string[];
};
const points: CredentialPoint[] = ["credentials:changed", "credentials:synced", "credentials:renamed"];

/**
 * The provider issues one token, whatever is cut. Once the file holds it, it stays (the old file whole until then, never
 * a torn one); cut before the rename, the token is lost with the process and the next refresh is refused and recorded
 * as `invalid_grant`, the window no store closes. A dead process's lock and drafts never stop the next one.
 */
const check = (result: Result, cut: CredentialPoint | undefined) => {
	expect(result.issued).toBe(1);
	expect(result.left).toEqual([]);
	if (cut === undefined || cut === "credentials:renamed") {
		expect(result.stored).toBe(result.latest);
		expect(result.rejected).toBe(false);
	} else {
		expect(result.stored).toBe("r0");
		expect(result.rejected).toBe(true);
		expect(result.records).toContain("invalid_grant");
	}
};
const run = async (schedules: Fault[][]) => {
	const home = await tempHome();
	const result = await runWorker("test/fault/provider-credentials-worker.ts", [home], schedules);
	return result as { last: Result; kills: number };
};

it("sweeps a kill at every boundary of an OAuth refresh's write", async () => {
	await pool(
		2,
		points.map((point) => async () => {
			const { last, kills } = await run([[{ point, hit: 1, kind: "kill" }]]);
			expect(kills).toBe(1);
			check(last, point);
		}),
	);
});

it("keeps the issued token across generated thrown faults", async () => {
	await fc.assert(
		fc.asyncProperty(fc.option(fc.constantFrom(...points), { nil: undefined }), async (cut) => {
			const { last } = await run(cut === undefined ? [] : [[{ point: cut, hit: 1, kind: "error" }]]);
			check(last, cut);
		}),
		{ numRuns: pbtFaultRuns(10) },
	);
}, 120_000);
