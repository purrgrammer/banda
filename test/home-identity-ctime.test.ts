/**
 * A home on a file system that reports its change time as its birth time (Linux without statx): its identity decided
 * once in the device form, the same at every start though each start changes the folder.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { afterEach, expect, it, vi } from "vitest";
import { HomeIdentity, homeIdentity } from "../src/core/home-identity.ts";
import { context, openStore } from "../src/core/store.ts";

const faked = new Set<string>();
vi.mock("node:fs", async (original) => {
	const fs = await original<typeof import("node:fs")>();
	const statSync = ((path: string, options?: { bigint?: boolean }) => {
		const stats = fs.statSync(path, options as never) as unknown as Record<string, unknown>;
		if (options?.bigint !== true || !faked.has(String(path))) return stats;
		// as libuv fills it without statx: the change time in place of the birth time
		return Object.assign(Object.create(Object.getPrototypeOf(stats)), stats, { birthtimeNs: stats.ctimeNs });
	}) as typeof fs.statSync;
	return { ...fs, default: { ...fs, statSync }, statSync };
});

const dirs: string[] = [];
afterEach(() => {
	for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
	faked.clear();
});

async function start(home: string) {
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	try {
		const identity = await store.commit((tx) => homeIdentity(tx, home), context);
		return { identity, form: (await store.snapshot(HomeIdentity, context))?.form };
	} finally {
		await store.close(context);
	}
}

it("decides the device form, and reads the same identity at every start though its folder changes", async () => {
	const home = mkdtempSync(join(tmpdir(), "banda-ctime-"));
	dirs.push(home);
	faked.add(home);
	const first = await start(home);
	expect(first.form).toBe("device");
	for (let n = 0; n < 3; n++) {
		// what a daemon's start does: a file written in the home's folder, its change time moved
		writeFileSync(join(home, `daemon-${n}.json`), "{}");
		await new Promise((done) => setTimeout(done, 5));
		expect(await start(home)).toEqual(first);
	}
});
