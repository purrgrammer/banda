/**
 * A server an earlier version had, under faults (principle 10): Forget, and Add again which replaces the earlier
 * sign-in, each end its accounts in one commit and delete their credentials after. A SIGKILL or a thrown fault at each
 * of the act's boundaries (its commits, before and after; the gap between Forget's commit and its delete; the record's
 * commit and the gap after it), then generated runs of both across processes, and the same for a Forget that lands
 * while Add again checks the server, and for adding a connection banda ships under the earlier server's name, or
 * under the name of a server the owner added by its command before banda shipped it (its record ends, its
 * environment's values after), and Add again (its record ending in the commit that adds it under a name of its own) and
 * Forget of a server the owner added by its address under a name banda came to ship.
 * Whatever was cut, the owner doing it again ends with the row gone, no credential
 * the earlier version kept, and a second Forget refused. A throw past the commit on a daemon that keeps running leaves
 * those credentials, which no account names, until the next start deletes them.
 */

import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { unaccept } from "../src/core/agents.ts";
import { Connected, keepServerEnv } from "../src/core/connections.ts";
import { migrateHome } from "../src/core/format.ts";
import { context, openStore } from "../src/core/store.ts";
import type { Fault, FaultPoint } from "./fault/faults.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { type FakeMcp, startFakeMcp } from "./fixtures/mcp-server.ts";
import { tempHome } from "./helpers.ts";
import { pbtFaultRuns } from "./pbt.ts";

const WORKER = "test/fault/earlier-worker.ts";
type Mode = "forget" | "again" | "both" | "shipped" | "own" | "own-again" | "own-forget";
/** The act's own boundaries a run with no fault passes: each is swept. With both, Forget wins and nothing is added. */
const NAMED: { readonly [mode in Mode]: readonly FaultPoint[] } = {
	forget: ["earlier:forgotten"],
	again: ["server:before", "server:added"],
	both: ["earlier:forgotten", "server:before"],
	shipped: ["shipped:before", "shipped:added"],
	own: ["shipped:before", "shipped:added"],
	"own-again": ["server:before", "server:added"],
	"own-forget": ["earlier:forgotten"],
};
/**
 * How the home ends, whatever was cut: Forget leaves nothing of Charts; Add again, its record and no account yet;
 * both, either of the two, by which the store took first; a shipped one added, its switch and no account yet.
 */
const SETTLED: { readonly [mode in Mode]: object } = {
	forget: { row: false, credentials: false, record: false, accounts: [], again: 404 },
	again: { row: false, credentials: false, record: true, accounts: [], again: 404 },
	both: { row: false, credentials: false, accounts: [], again: 404 },
	shipped: { row: false, credentials: false, record: false, added: true, accounts: [], again: 404 },
	own: { row: false, env: false, record: false, added: true, accounts: [], again: 404 },
	"own-again": { row: false, credentials: false, servers: ["charts-2"], added: false, accounts: [], again: 404 },
	"own-forget": { row: false, credentials: false, servers: [], added: false, accounts: [], again: 404 },
};
const TITLE: { readonly [mode in Mode]: string } = {
	forget: "forgetting",
	again: "adding again",
	both: "forgetting, while it is added again,",
	shipped: "adding what banda ships under the name of",
	own: "adding what banda ships under the name of the owner's server, not",
	"own-again": "adding again under a name of its own the owner's server, signed in, behind what banda ships; not",
	"own-forget": "forgetting the owner's server, signed in, behind what banda ships; not",
};

/** A copy of the alpha.8 home in this build's format, Charts' credentials kept as alpha.8 kept them. */
async function seeded(mode?: Mode): Promise<string> {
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
	if (mode === "own") {
		// a server the owner added by its command under the name, on for Sancho, its secret kept beside the store
		const store = await openStore(home, { models: createModels(), registry: createRegistry() });
		await store.commit(async (tx) => {
			const connected = await tx.doc(Connected);
			connected.versions++;
			connected.servers.charts = {
				service: "My charts",
				auth: "none",
				local: { command: "node", args: ["charts.js"], env: ["TOKEN"] },
				version: connected.versions,
				at: 1_700_000_000_000,
			};
			connected.public.charts = ["sancho"];
		}, context);
		await store.close(context);
		await keepServerEnv(home, "charts", { TOKEN: "charts-secret-1234" });
	}
	if (mode === "own-again" || mode === "own-forget") {
		// a server the owner added by its address under the name, given a key (the account and credentials above), on
		// for Sancho; the earlier version's file of that name gone
		const store = await openStore(home, { models: createModels(), registry: createRegistry() });
		await store.commit(async (tx) => {
			await unaccept(tx, "connections/charts.md", 1_700_000_000_000);
			const connected = await tx.doc(Connected);
			connected.versions++;
			connected.servers.charts = {
				service: "Charts",
				auth: "key",
				url: "https://charts.example/mcp",
				version: connected.versions,
				at: 1_700_000_000_000,
			};
		}, context);
		await store.close(context);
	}
	return home;
}

const run = async (fake: FakeMcp, mode: Mode, schedules: readonly (readonly Fault[])[]) => {
	const result = await runWorker(WORKER, [await seeded(mode), mode, fake.origin, "reopen"], schedules);
	expect(result.last).toMatchObject(SETTLED[mode]);
	return result;
};

for (const mode of ["forget", "again", "both", "shipped", "own", "own-again", "own-forget"] as const)
	describe(`${TITLE[mode]} a server an earlier version had`, () => {
		for (const kind of ["kill", "error"] as const)
			it(`${kind}: at each of its boundaries and each side of each of its commits, it settles`, async () => {
				const fake = await startFakeMcp({ auth: "key", key: "new" });
				try {
					const { commits } = (await run(fake, mode, [])).last as { commits: number };
					expect(commits).toBeGreaterThan(0);
					const faults: Fault[] = NAMED[mode].map((point) => ({ point, hit: 1, kind }));
					for (let hit = 1; hit <= commits; hit++)
						for (const point of ["commit:before", "commit:after"] as const) faults.push({ point, hit, kind });
					await pool(
						2,
						faults.map((fault) => async () => {
							try {
								const result = await run(fake, mode, [[fault]]);
								expect(result.kills).toBe(kind === "kill" ? 1 : 0);
								// the fault fired: a thrown one the act never reached tested nothing
								expect((result.last as { thrown: number }).thrown).toBe(kind === "error" ? 1 : 0);
							} catch (error) {
								throw new Error(`${kind} at ${fault.point} #${fault.hit}: ${(error as Error).message}`);
							}
						}),
					);
				} finally {
					await fake.close();
				}
			}, 600_000);

		// past the commit, with the daemon kept running: nothing is left to do again, and the credentials wait
		const past = (
			{
				forget: "earlier:forgotten",
				again: "server:added",
				both: undefined,
				shipped: "shipped:added",
				own: "shipped:added",
				"own-again": "server:added",
				"own-forget": "earlier:forgotten",
			} as const
		)[mode];
		if (past !== undefined)
			it("a throw past its commit on a daemon that keeps running leaves the credentials to the next start", async () => {
				const fake = await startFakeMcp({ auth: "key", key: "new" });
				try {
					const home = await seeded(mode);
					const args = (after: "stay" | "reopen") => [home, mode, fake.origin, after];
					const stayed = await runWorker(WORKER, args("stay"), [[{ point: past, hit: 1, kind: "error" }]]);
					expect(stayed.kills).toBe(0);
					// the store is settled; only the credentials are left, which no account names (the owner's server's
					// environment, which no record names)
					const left = mode === "own" ? { env: true } : { credentials: true };
					expect(stayed.last).toMatchObject({ ...SETTLED[mode], ...left, thrown: 1 });
					expect((await runWorker(WORKER, args("reopen"), [])).last).toMatchObject(SETTLED[mode]);
				} finally {
					await fake.close();
				}
			}, 600_000);

		it("settles across generated kills and thrown faults, one process after another", async () => {
			const fake = await startFakeMcp({ auth: "key", key: "new" });
			try {
				const fault = fc.record({
					point: fc.constantFrom<FaultPoint>(
						...NAMED[mode],
						// reached with both only when a fault stopped Forget first
						...(mode === "both" ? (["server:added"] as const) : []),
						"commit:before",
						"commit:after",
					),
					hit: fc.integer({ min: 1, max: 4 }),
					kind: fc.constantFrom("kill" as const, "error" as const),
				});
				await fc.assert(
					fc.asyncProperty(
						fc.array(fc.array(fault, { minLength: 1, maxLength: 2 }), { maxLength: 3 }),
						async (schedules) => {
							const { last, kills } = await run(fake, mode, schedules);
							// a process that was not killed threw every fault of its schedule it reached, and no other
							const { thrown, reached } = last as { thrown: number; reached: { [point: string]: number } };
							const due = (schedules[kills] ?? []).filter(
								(each) => each.kind === "error" && (reached[each.point] ?? 0) >= each.hit,
							);
							expect(thrown).toBe(new Set(due.map((each) => `${each.point}#${each.hit}`)).size);
						},
					),
					{ numRuns: pbtFaultRuns(10) },
				);
			} finally {
				await fake.close();
			}
		}, 600_000);
	});
