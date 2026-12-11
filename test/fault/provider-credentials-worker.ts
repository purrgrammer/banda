/**
 * One process's OAuth refresh of a stored credential against the fake provider of test/fixtures/credential-refresh.ts,
 * under a fault schedule: it seeds an expired credential once, refreshes as pi-ai does, retries what a thrown fault cut
 * short, and stops at the provider's `invalid_grant`. Prints what the file holds and what the provider issued. Once it
 * holds the lock it writes `locked` in the home, so another worker can be started to contend with it.
 */
import { writeFileSync } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { FileCredentialStore } from "../../src/core/provider-credentials.ts";
import { rotate } from "../fixtures/credential-refresh.ts";
import { type Fault, Faults, InjectedFault } from "./faults.ts";

const [home, schedule] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(schedule) as Fault[]);
const provider = join(home, "provider");
await mkdir(provider, { recursive: true });
const seed = new FileCredentialStore(home);
if ((await seed.read("anthropic")) === undefined)
	await seed.modify("anthropic", async () => ({ type: "oauth", access: "a0", refresh: "r0", expires: Date.now() - 1 }));
// a wait short enough that a lock a dead process still held would fail the run
const store = new FileCredentialStore(home, {
	hit: (point) => {
		if (point === "credentials:locked") writeFileSync(join(home, "locked"), String(process.pid));
		faults.hit(point);
	},
	waitMs: 5_000,
});
let rejected = false;
for (;;) {
	try {
		await store.modify("anthropic", async (current) => {
			if (current?.type !== "oauth" || Date.now() + 300_000 < current.expires) return undefined;
			return rotate(provider, current.refresh);
		});
		break;
	} catch (error) {
		if (error instanceof InjectedFault) continue;
		if (error instanceof Error && /invalid_grant/.test(error.message)) {
			rejected = true;
			break;
		}
		throw error;
	}
}
const stored = await new FileCredentialStore(home).read("anthropic");
const issued = (await readdir(provider)).filter((name) => name.startsWith("issued-")).sort();
const last = issued.at(-1);
const records = (await readFile(join(home, "auth", "refreshes.jsonl"), "utf8").catch(() => ""))
	.trim()
	.split("\n")
	.filter((line) => line !== "")
	.map((line) => (JSON.parse(line) as { outcome: string }).outcome);
console.log(
	JSON.stringify({
		stored: stored?.type === "oauth" ? stored.refresh : undefined,
		issued: issued.length,
		latest: last === undefined ? undefined : await readFile(join(provider, last), "utf8"),
		rejected,
		records,
		left: (await readdir(join(home, "auth"))).filter((name) => name !== "providers.json" && name !== "refreshes.jsonl"),
	}),
);
