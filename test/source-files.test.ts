/**
 * No file was emptied or left half merged: an emptied source file reached a branch in #250, and nothing that reads the
 * others said so. Untracked files count too, so the check fails before the commit.
 */
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const CONFLICT = /^(<{7}|\|{7}|={7}|>{7})( .*)?\r?$/m;

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
	cwd: ROOT,
	encoding: "utf8",
})
	.split("\0")
	.filter((file) => file && lstatSync(join(ROOT, file), { throwIfNoEntry: false })?.isFile());

it("has no empty file and no conflict marker in the tree", () => {
	expect(files.length).toBeGreaterThan(0);
	const broken = files.flatMap((file) => {
		const bytes = readFileSync(join(ROOT, file));
		if (bytes.length === 0) return [`${file} is empty`];
		// as git tells text from binary
		if (bytes.subarray(0, 8000).includes(0)) return [];
		const marker = CONFLICT.exec(bytes.toString("utf8"));
		return marker === null ? [] : [`${file} holds a conflict marker: ${marker[0]}`];
	});
	expect(broken).toEqual([]);
});
