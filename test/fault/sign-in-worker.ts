/**
 * The process the sign-in fault suite kills. Its provider's refresh is refused until a quarter of an hour after the
 * first failure, then renews: a model's renewal fails (the trouble is kept, its check started), the clock moves to each
 * check (each renews through pi-ai and fails again), and at the quarter hour the check renews and clears it. A restart
 * reconciles, as the daemon's start does. Whatever was killed, it ends with the trouble cleared and no check alive.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRegistry, defineExtension, type Harness, type SetTimer } from "@earendil-works/pi-durable";
import { FileCredentialStore } from "../../src/core/provider-credentials.ts";
import { defineSignInTrouble, SignInTrouble } from "../../src/core/sign-in-trouble.ts";
import { context, openStore } from "../../src/core/store.ts";
import { EXPIRED, PROVIDER, signInModels } from "../fixtures/sign-in.ts";
import { type Fault, Faults } from "./faults.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 11, 3, 0);
const clock = { now: START };
const setTimer: SetTimer = (callback, delay, { background }) => {
	const timer = setTimeout(callback, Math.max(0, Math.min(delay, 5)));
	if (background) timer.unref();
	return () => clearTimeout(timer);
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

if (!existsSync(join(home, "auth", "providers.json"))) {
	await mkdir(join(home, "auth"), { recursive: true });
	await writeFile(join(home, "auth", "providers.json"), JSON.stringify({ credentials: { [PROVIDER]: EXPIRED } }));
}
let harness: Harness | undefined;
const signIns = defineSignInTrouble({
	renew: async (provider) => {
		await models.getAuth(provider);
		return true;
	},
	fault: (point) => faults.hit(point),
});
const credentials = new FileCredentialStore(home, {
	signIn: async (provider, broken) => {
		if (harness !== undefined) await signIns.told(harness, provider, broken, clock.now);
	},
});
const { models } = signInModels(credentials, () => clock.now < START + 15 * MINUTE);
const registry = createRegistry();
registry.install(defineExtension({ name: "banda.sign-in", tasks: [signIns.SignInCheck] }));
harness = await openStore(home, {
	models,
	registry,
	now: () => clock.now,
	setTimer,
	wrapStorage: (storage) => faults.storage(storage),
});
const opened = harness;
await signIns.reconcile(opened);
opened.resume();
const failing = async () => (await opened.snapshot(SignInTrouble, context))?.providers[PROVIDER];

/** Resolve once `check` holds, or fail naming `what` (a check that never came is a lost check). */
async function until(what: string, check: () => Promise<boolean>) {
	for (let waited = 0; waited < 10_000; waited += 10) {
		if (await check()) return;
		await pause(10);
	}
	throw new Error(`never: ${what}`);
}

// the first failure, once: a process that finds the trouble kept, or already cleared, does not fail it again
const tried = join(home, "tried");
if (!existsSync(tried)) {
	await models.getAuth(PROVIDER).catch(() => undefined);
	await writeFile(tried, "");
}
let checks = 0;
for (const minutes of [1, 5]) {
	clock.now = START + minutes * MINUTE;
	await until(`a failed check at ${minutes} minutes`, async () => {
		const now = await failing();
		return now === undefined || now.last >= clock.now;
	});
	checks++;
}
clock.now = START + 15 * MINUTE;
await until("the trouble cleared", async () => (await failing()) === undefined);
// no check left alive, however many a kill made: one a kill cut off after the clear runs again, finds nothing to
// check and ends, so this waits for that (and fails naming it if one never ends)
const alive = () =>
	opened.commit(async (tx) => {
		const found: string[] = [];
		for (const status of ["pending", "running", "waiting", "sleeping", "completing"] as const)
			found.push(
				...(await tx.scanTasks({ kind: "banda.sign-in-check", status }, 100)).items.map((task) => String(task.id)),
			);
		return found;
	}, context);
await until("no check alive", async () => (await alive()).length === 0).catch(() => undefined);
const live = await alive();
console.log(
	JSON.stringify({
		failing: (await failing()) ?? null,
		live,
		checks,
		// renewed by this process or one a kill cut off: what the store holds is fresh either way
		fresh: (((await credentials.read(PROVIDER)) as { expires?: number } | undefined)?.expires ?? 0) > Date.now(),
		commits: faults.hits("commit:after"),
		renewals: faults.hits("signin:check"),
	}),
);
await opened.close(context);
