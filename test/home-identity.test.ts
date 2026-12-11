/**
 * A home's identity (src/core/home-identity.ts): its form decided once into its store, what a copy of its folder never
 * shares, and what the same folder keeps through a move, a link or a volume mounted again.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { afterEach, expect, it } from "vitest";
import { formOf, HomeIdentity, homeIdentity, type IdentityForm, identityOf } from "../src/core/home-identity.ts";
import { context, openStore } from "../src/core/store.ts";
import { folderIdentity } from "./helpers.ts";

const dirs: string[] = [];
const dir = () => {
	const next = mkdtempSync(join(tmpdir(), "banda-identity-"));
	dirs.push(next);
	return next;
};
afterEach(() => {
	for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

/** A start of `home`'s daemon, as far as its identity goes: the store opened, the identity read in a commit. */
async function start(home: string, decided?: IdentityForm) {
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	try {
		if (decided !== undefined)
			await store.commit(async (tx) => {
				(await tx.doc(HomeIdentity)).form = decided;
			}, context);
		const identity = await store.commit((tx) => homeIdentity(tx, home), context);
		return { identity, form: (await store.snapshot(HomeIdentity, context))?.form };
	} finally {
		await store.close(context);
	}
}

const shown = (home: string, form: IdentityForm) => identityOf(statSync(home, { bigint: true }), form);

it("is the same folder's through a move and a link, and a copy's own", () => {
	const parent = dir();
	const home = join(parent, "home");
	mkdirSync(home);
	writeFileSync(join(home, "durable.db"), "");
	const before = folderIdentity(home);
	renameSync(home, join(parent, "moved"));
	expect(folderIdentity(join(parent, "moved"))).toBe(before);
	symlinkSync(join(parent, "moved"), join(parent, "link"));
	expect(folderIdentity(join(parent, "link"))).toBe(before);
	execFileSync("cp", ["-a", join(parent, "moved"), join(parent, "copy")]);
	expect(folderIdentity(join(parent, "copy"))).not.toBe(before);
});

it("keeps through a volume mounted again, tells apart a folder born again at the same inode, and trusts no birth time a change time could be", () => {
	const folder = {
		dev: 16777241n,
		ino: 4242n,
		birthtimeNs: 1_765_000_000_123_456_789n,
		ctimeNs: 1_765_000_900_000_000_000n,
	};
	expect(formOf(folder)).toBe("birth");
	// a remount numbers the device anew; the folder is the same one
	expect(identityOf({ ...folder, dev: 16777245n }, "birth")).toBe(identityOf(folder, "birth"));
	// an inode reused by a later folder, on this volume or another: its birth time is another
	expect(identityOf({ ...folder, birthtimeNs: folder.birthtimeNs + 1n }, "birth")).not.toBe(
		identityOf(folder, "birth"),
	);
	// no birth time, or one that is the change time (a file system that copies it, or a folder in its first tick): device
	expect(formOf({ ...folder, birthtimeNs: 0n })).toBe("device");
	expect(formOf({ ...folder, birthtimeNs: folder.ctimeNs })).toBe("device");
	expect(identityOf(folder, "device")).not.toBe(identityOf({ ...folder, dev: 1n }, "device"));
});

it("decides its form once, at the first start that has none (a home an earlier build made), and keeps it", async () => {
	const home = dir();
	// a store an earlier build made: no decision in it
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	expect((await store.snapshot(HomeIdentity, context))?.form).toBeUndefined();
	await store.close(context);
	const first = await start(home);
	// decided after the store's files were written in the folder: a file system with birth times decides "birth", whose
	// value is what this home's records already say (`ino:birthtime`)
	const folder = statSync(home, { bigint: true });
	expect(first).toEqual({ form: formOf(folder), identity: identityOf(folder, formOf(folder)) });
	if (folder.birthtimeNs > 0n) expect(first.form).toBe("birth");
	writeFileSync(join(home, "daemon.json"), "{}");
	expect(await start(home)).toEqual(first);
});

it("never decides again: a store that decided the device form keeps it though its folder would now say birth", async () => {
	const home = dir();
	const device = await start(home, "device");
	expect(device).toEqual({ form: "device", identity: shown(home, "device") });
	writeFileSync(join(home, "daemon.json"), "{}");
	expect(await start(home)).toEqual(device);
});

for (const form of ["birth", "device"] as const)
	it(`carries its ${form} form to a copy, whose values are its own`, async () => {
		const parent = dir();
		const home = join(parent, "home");
		mkdirSync(home);
		const source = await start(home, form);
		execFileSync("cp", ["-a", home, join(parent, "copy")]);
		const copy = await start(join(parent, "copy"));
		expect(copy).toEqual({ form, identity: shown(join(parent, "copy"), form) });
		expect(copy.identity).not.toBe(source.identity);
	});
