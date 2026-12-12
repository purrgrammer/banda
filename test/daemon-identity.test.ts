/**
 * The daemon's own use of its home's identity (src/daemon.ts, DESIGN.md "A session belongs to the home that opened
 * it"): a new home decides its form once its store's files are in its folder, so the form is the one its file system
 * gives, and a start sweeps the local servers this home recorded, by that identity, and no other home's.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { expect, it, onTestFinished } from "vitest";
import { formOf, HomeIdentity } from "../src/core/home-identity.ts";
import { treeGroups } from "../src/core/processes.ts";
import { context, openStore } from "../src/core/store.ts";
import { startDaemon } from "../src/daemon.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, folderIdentity, supportedForm } from "./helpers.ts";

/** A process in a group of its own, as a local server is; never the test's group. */
function sleeper() {
	const child: ChildProcess = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
		detached: true,
		stdio: "ignore",
	});
	const exit = new Promise<NodeJS.Signals | null>((done) => child.once("exit", (_code, signal) => done(signal)));
	onTestFinished(() => {
		child.kill("SIGKILL");
	});
	return { pid: child.pid as number, exit, gone: () => child.exitCode !== null || child.signalCode !== null };
}

it("decides a new home's form as its file system gives it, and a start sweeps this home's local servers alone", async () => {
	const parent = mkdtempSync(join(tmpdir(), "banda-daemon-identity-"));
	onTestFinished(() => rmSync(parent, { recursive: true, force: true }));
	// a home that is not there yet: the daemon makes its folder, as at a first start
	const home = join(parent, "home");
	const web = join(parent, "web");
	mkdirSync(web);
	writeFileSync(join(web, "index.html"), "<!doctype html><title>banda</title>");
	const start = () =>
		startDaemon({ home, port: 0, models: echoModels().models, log: () => {}, box: hostBox(home), web });

	await (await start()).close();
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	const form = (await store.snapshot(HomeIdentity, context))?.form;
	await store.close(context);
	// what the folder said in its first moment is not what was decided, where the file system has birth times
	const supported = await supportedForm(home);
	expect({ form, now: formOf(statSync(home, { bigint: true })) }).toEqual({ form: supported, now: supported });
	if (form === undefined) throw new Error("no form decided");

	// what a killed daemon leaves under run/mcp: a server of this home, and one a copy's source recorded
	const own = sleeper();
	const other = sleeper();
	const record = (name: string, identity: string, pid: number) => {
		mkdirSync(join(home, "run", "mcp"), { recursive: true });
		writeFileSync(
			join(home, "run", "mcp", `${name}.json`),
			JSON.stringify({ home: identity, marker: `${name}-${process.pid}-${pid}`, groups: treeGroups(pid) }),
		);
	};
	record("own", folderIdentity(home, form), own.pid);
	record("other", `${folderIdentity(home, form)}0`, other.pid);
	const again = await start();
	try {
		// said, not timed out, if the start swept by another identity than the one this home's records carry
		const left = new Promise<string>((done) => setTimeout(() => done("left running"), 10_000).unref());
		expect(await Promise.race([own.exit, left])).toBe("SIGKILL");
		expect({
			own: existsSync(join(home, "run", "mcp", "own.json")),
			other: existsSync(join(home, "run", "mcp", "other.json")),
			alive: !other.gone(),
		}).toEqual({ own: false, other: true, alive: true });
	} finally {
		await again.close();
	}
});
