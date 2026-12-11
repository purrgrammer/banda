/**
 * A server an earlier version had, under kills (principle 10): Forget and Add again each delete the earlier version's
 * credentials after the commit that ended its accounts. A kill at every boundary between leaves credentials no account
 * names, which the next start deletes; the row stays gone, and a second Forget is refused.
 */
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { migrateHome } from "../src/core/format.ts";
import type { FaultPoint } from "./fault/faults.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { tempHome } from "./helpers.ts";

const WORKER = "test/fault/earlier-worker.ts";

/** A copy of the alpha.8 home in this build's format, Charts' credentials kept as alpha.8 kept them. */
async function seeded(): Promise<string> {
	const home = await tempHome();
	await cp(join(import.meta.dirname, "fixtures/homes/0.1.0-alpha.8"), home, { recursive: true });
	await migrateHome(home);
	const dir = join(home, "auth", "connections", "charts", "ana");
	await mkdir(dir, { recursive: true, mode: 0o700 });
	await writeFile(
		join(dir, "credentials.json"),
		JSON.stringify({ url: "https://charts.example/mcp", key: "old", revision: "alpha8" }),
		{ mode: 0o600 },
	);
	return home;
}

it("sweep, forgetting it: a kill at each step, and its credentials end gone", async () => {
	const fake = await startFakeMcp({ auth: "key", key: "new" });
	try {
		const gone = { row: false, credentials: false, record: false, accounts: [], again: 404 };
		const points: FaultPoint[] = ["earlier:forgotten"];
		expect((await runWorker(WORKER, [await seeded(), "forget", fake.origin], [])).last).toEqual(gone);
		await pool(
			2,
			points.map((point) => async () => {
				const killed = await runWorker(
					WORKER,
					[await seeded(), "forget", fake.origin],
					[[{ point, hit: 1, kind: "kill" }]],
				);
				expect(killed.kills, point).toBe(1);
				expect(killed.last, point).toEqual(gone);
			}),
		);
	} finally {
		await fake.close();
	}
}, 300_000);

it("sweep, adding it again: a kill at each step, and the earlier sign-in ends gone", async () => {
	const fake = await startFakeMcp({ auth: "key", key: "new" });
	try {
		const replaced = { row: false, credentials: false, record: true, accounts: [], again: 404 };
		const points: FaultPoint[] = ["server:before", "server:added"];
		expect((await runWorker(WORKER, [await seeded(), "again", fake.origin], [])).last).toEqual(replaced);
		await pool(
			2,
			points.map((point) => async () => {
				const killed = await runWorker(
					WORKER,
					[await seeded(), "again", fake.origin],
					[[{ point, hit: 1, kind: "kill" }]],
				);
				expect(killed.kills, point).toBe(1);
				expect(killed.last, point).toEqual(replaced);
			}),
		);
	} finally {
		await fake.close();
	}
}, 300_000);
