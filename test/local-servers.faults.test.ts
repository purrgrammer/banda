/**
 * Servers run by their command under kills (principle 10): the owner adds one that ignores its stdin closing, so a
 * daemon killed outright leaves it running, with a kill at every commit and at each of the add's effect boundaries (its
 * environment kept, its process's marker recorded before the spawn, its process answering, its record stored, its
 * tools listed). Whatever was killed and when, the next start stops what the killed one left (no process of it
 * outlives the last daemon's close), the connection ends added and listed once, its environment kept exactly when its
 * record is, and its secret is never in the store.
 *
 * And the home's format step for them (format 6 to 7, `src/core/format.ts`): a SIGKILL at each boundary of the runner on
 * a kept format-6 home, after which the home settles in the build's format and opens with its connections as stored.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HOME_FORMAT } from "../src/core/format.ts";
import type { Fault, FaultPoint } from "./fault/faults.ts";
import { PAST, pool, runWorker } from "./fault/kill.ts";
import { tempHome, until } from "./helpers.ts";

const TOKEN = "local-secret-0123456789abcdef";

type Summary = {
	name: string;
	records: string[];
	listed: boolean;
	env: boolean;
	running: string[];
	commits: number;
};

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

const storeText = (home: string) =>
	readdirSync(home)
		.filter((name) => name.startsWith("durable.db"))
		.map((name) => join(home, name))
		.filter((path) => statSync(path).isFile())
		.map((path) => readFileSync(path).toString("latin1"))
		.join("\n");

const run = async (schedules: readonly (readonly Fault[])[]) => {
	const home = await tempHome();
	const { last, kills } = await runWorker("test/fault/local-server-worker.ts", [home], schedules);
	const pids = readFileSync(join(home, "pids.txt"), "utf8").split("\n").filter(Boolean).map(Number);
	return { ...(last as Summary), kills, home, pids };
};

async function check(summary: Awaited<ReturnType<typeof run>>) {
	expect(summary.records).toEqual([summary.name]);
	expect(summary.listed).toBe(true);
	expect(summary.env).toBe(true);
	// every process started, by a killed daemon or the last, stopped: by the next start's sweep or the last close
	await until(() => summary.pids.every((pid) => !alive(pid)));
	expect(storeText(summary.home)).not.toContain(TOKEN);
	expect(readdirSync(join(summary.home, "auth", "servers"))).toEqual([summary.name]);
}

describe("servers run by their command under faults", () => {
	it("sweep: one kill at every commit and at each boundary of adding one", async () => {
		const clean = await run([]);
		await check(clean);
		const points: FaultPoint[] = [
			"local:before",
			"local:kept",
			// between the marker recorded and the spawn: that the marker comes first, test/mcp-local.test.ts says
			// ("records its marker before it is spawned"); here a kill at that moment leaves nothing behind
			"local:marked",
			"local:started",
			"server:added",
			"connect:listed",
		];
		const faults: Fault[] = points.map((point) => ({ point, hit: 1, kind: "kill" }));
		for (let hit = 1; hit <= clean.commits + PAST; hit++)
			faults.push({ point: "commit:before", hit, kind: "kill" }, { point: "commit:after", hit, kind: "kill" });
		await pool(
			2,
			faults.map((fault) => async () => {
				const killed = await run([[fault]]);
				try {
					// each boundary of adding one is reached: the kill there happened
					if (points.includes(fault.point)) expect(killed.kills).toBe(1);
					await check(killed);
				} catch (error) {
					throw new Error(`killed at ${fault.point} #${fault.hit}: ${(error as Error).message}`);
				}
			}),
		);
	}, 600_000);
});

describe("the format step for servers run by their command", () => {
	const points = ["format:before", "format:marked", "format:migrated", "format:settled"] as const;
	it("settles a format-6 home after a kill at every boundary of its runner", async () => {
		await pool(
			2,
			points.map((point) => async () => {
				const home = await tempHome();
				await cp(join(import.meta.dirname, "fixtures/homes/format-6"), home, { recursive: true });
				const { last, kills } = await runWorker(
					"test/fault/local-format-worker.ts",
					[home],
					[[{ point, hit: 1, kind: "kill" }]],
				);
				expect(kills, point).toBe(1);
				expect(last, point).toEqual({ format: `${HOME_FORMAT}\n`, servers: {} });
			}),
		);
	}, 120_000);
});
