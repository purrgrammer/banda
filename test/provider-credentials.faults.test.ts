import { execFile } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
const points: CredentialPoint[] = [
	"credentials:locked",
	"credentials:changed",
	"credentials:synced",
	"credentials:renamed",
];

/**
 * The provider issues one token, whatever is cut. Once the file holds it, it stays (the old file whole until then, never
 * a torn one); cut between the provider's answer and the rename, the token is lost with the process and the next
 * refresh is refused and recorded as `invalid_grant`, the window no store closes. A process killed holding the lock
 * (before it asked anything) or its drafts never stop the next one: the worker waits 5 s at most for the lock.
 */
const check = (result: Result, cut: CredentialPoint | undefined) => {
	expect(result.issued).toBe(1);
	expect(result.left).toEqual([]);
	if (cut === undefined || cut === "credentials:locked" || cut === "credentials:renamed") {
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

/** A worker started by hand, beside another: resolves with its last line and how it ended. */
const spawnWorker = (home: string, schedule: Fault[]) =>
	new Promise<{ last: Result | undefined; signal: NodeJS.Signals | null; stderr: string }>((resolve) =>
		execFile(
			process.execPath,
			["test/fault/provider-credentials-worker.ts", home, JSON.stringify(schedule)],
			{ encoding: "utf8", timeout: 60_000 },
			(error, stdout, stderr) => {
				const line = stdout.trim().split("\n").at(-1);
				resolve({
					last: line === undefined || line === "" ? undefined : (JSON.parse(line) as Result),
					signal: (error as { signal?: NodeJS.Signals } | null)?.signal ?? null,
					stderr,
				});
			},
		),
	);

/** An expired credential in `home`, as stored, with no worker having refreshed it. */
const seedExpired = (home: string) => {
	mkdirSync(join(home, "auth"), { recursive: true, mode: 0o700 });
	writeFileSync(
		join(home, "auth", "providers.json"),
		JSON.stringify({ credentials: { anthropic: { type: "oauth", access: "a0", refresh: "r0", expires: 1 } } }),
	);
};

it("lets the other process go on when one of two contending for the lock is killed at any boundary", async () => {
	await pool(
		2,
		points.map((point) => async () => {
			const home = await tempHome();
			seedExpired(home);
			// the one to be cut holds the lock first, with an expired credential, so it reaches its boundary; the other
			// starts once it does, and waits on the lock
			const cutting = spawnWorker(home, [{ point, hit: 1, kind: "kill" }]);
			while (!existsSync(join(home, "locked"))) await new Promise((resolve) => setTimeout(resolve, 5));
			const [cut, other] = await Promise.all([cutting, spawnWorker(home, [])]);
			expect(cut.signal).toBe("SIGKILL");
			// the survivor never waited the lock out, and never saw a torn file
			expect(other.stderr).toBe("");
			expect(other.signal).toBeNull();
			expect(other.last).toBeDefined();
			// the provider issued one token, to the cut one, and the file is whole
			const recovered = await run([]);
			expect(recovered.last.issued).toBe(1);
			expect(recovered.last.left).toEqual([]);
			if (point === "credentials:changed" || point === "credentials:synced") {
				// the killed one died with the provider's answer: the survivor, after it, was refused, and the record says so
				expect(other.last?.rejected).toBe(true);
				expect(other.last?.records).toEqual(["started", "started", "invalid_grant"]);
				expect(recovered.last.stored).toBe("r0");
			} else {
				// killed holding the lock before asking, or after the rename: the survivor refreshed, or found it fresh
				expect(other.last?.rejected).toBe(false);
				expect(recovered.last.stored).toBe(recovered.last.latest);
			}
		}),
	);
}, 120_000);
