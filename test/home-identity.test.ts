/**
 * A home's identity (src/core/home-identity.ts): what a copy of its folder never shares, and what the same folder keeps
 * through a move, a link or a volume mounted again.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { homeIdentity, identityOf } from "../src/core/home-identity.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

it("is the same folder's through a move and a link, and a copy's own", () => {
	const parent = mkdtempSync(join(tmpdir(), "banda-identity-"));
	dirs.push(parent);
	const home = join(parent, "home");
	mkdirSync(home);
	const before = homeIdentity(home);
	renameSync(home, join(parent, "moved"));
	expect(homeIdentity(join(parent, "moved"))).toBe(before);
	symlinkSync(join(parent, "moved"), join(parent, "link"));
	expect(homeIdentity(join(parent, "link"))).toBe(before);
	execFileSync("cp", ["-a", join(parent, "moved"), join(parent, "copy")]);
	expect(homeIdentity(join(parent, "copy"))).not.toBe(before);
});

it("keeps through a volume mounted again, and tells apart a folder born again at the same inode", () => {
	const folder = { dev: 16777241n, ino: 4242n, birthtimeNs: 1_765_000_000_123_456_789n };
	// a remount numbers the device anew; the folder is the same one
	expect(identityOf({ ...folder, dev: 16777245n })).toBe(identityOf(folder));
	// an inode reused by a later folder, on this volume or another: its birth time is another
	expect(identityOf({ ...folder, birthtimeNs: folder.birthtimeNs + 1n })).not.toBe(identityOf(folder));
	// no birth time kept: device and inode
	expect(identityOf({ ...folder, birthtimeNs: 0n })).not.toBe(identityOf({ ...folder, birthtimeNs: 0n, dev: 1n }));
});
