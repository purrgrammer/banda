import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { PROCESSES } from "./fixtures/processes-listing.ts";

/**
 * A process that exits between the listing's glob and its read: its folder is named, its `cmdline` is gone. The
 * listing runs as the box runs it (bash, its stderr with its output), over a /proc made in a temporary folder, so it
 * shows on any computer: run 46837530618's `computer` job counted `/bin/bash: line 1: /proc/492/cmdline: No such file
 * or directory` as a line of the listing.
 */
it("lists the processes still there, and says nothing of one that exited between the glob and the read", async () => {
	const proc = await mkdtemp(join(tmpdir(), "banda-proc-"));
	onTestFinished(() => rm(proc, { recursive: true, force: true }));
	await mkdir(join(proc, "41"));
	await writeFile(join(proc, "41", "cmdline"), "sleep\u000030\u0000");
	await mkdir(join(proc, "492"));
	const listing = PROCESSES.replace("/proc/", `${proc}/`);
	expect(listing).not.toBe(PROCESSES);
	const out = execFileSync("bash", ["-c", `${listing} 2>&1`], { encoding: "utf8" });
	expect(out).not.toContain("No such file");
	expect(out.split("\n")).toEqual(["sleep 30 ", "", ""]);
});
