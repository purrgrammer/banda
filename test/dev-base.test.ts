/**
 * `withBase` (scripts/dev/base.ts) gives the code a branch started from, with its dependencies, and leaves nothing
 * behind however it ends: done, failed, or told to stop while something still runs there.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { tempHome, until } from "./helpers.ts";

const BASE = pathToFileURL(join(import.meta.dirname, "../scripts/dev/base.ts")).href;

/** A repository whose branch `topic` changed `code.txt` after it left `main`, which moved on too. */
async function repository() {
	const root = await tempHome();
	const git = (...args: string[]) =>
		execFileSync(
			"git",
			["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
			{
				cwd: root,
				encoding: "utf8",
			},
		).trim();
	const write = (text: string) => writeFile(join(root, "code.txt"), text);
	git("init", "-q", "-b", "main");
	await writeFile(join(root, ".gitignore"), "node_modules\n");
	await writeFile(join(root, "package.json"), '{"name":"t","version":"1.0.0"}\n');
	const lock = (note: string) =>
		writeFile(
			join(root, "package-lock.json"),
			`{"name":"t","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"t","version":"1.0.0"}}}${note}`,
		);
	await lock("\n");
	await write("as it was");
	git("add", "-A");
	git("commit", "-qm", "start");
	git("checkout", "-qb", "topic");
	await write("fixed");
	git("commit", "-qam", "fix");
	git("checkout", "-q", "main");
	await write("main moved on");
	git("commit", "-qam", "later");
	git("checkout", "-q", "topic");
	await mkdir(join(root, "node_modules/dep"), { recursive: true });
	await writeFile(join(root, "node_modules/dep/index.js"), "installed");
	return { root, git, lock };
}

/** `use`, the body of a `withBase` callback, run in a process of its own in `root`: what it printed and how it ended. */
function run(root: string, use: string) {
	const child = spawn(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			`import { withBase } from ${JSON.stringify(BASE)};
			import { readFileSync, existsSync } from "node:fs";
			import { spawn } from "node:child_process";
			try { await withBase("main", async (dir) => { console.log(dir); ${use} }); } catch (error) { console.log("threw " + error.message); }`,
		],
		{ cwd: root, stdio: ["ignore", "pipe", "inherit"] },
	);
	let said = "";
	child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
		said += chunk;
	});
	const ended = new Promise<number | null>((resolve) => child.once("close", resolve));
	return { child, ended, lines: () => said.split("\n").slice(0, -1) };
}

const worktrees = (git: (...args: string[]) => string) => git("worktree", "list", "--porcelain").match(/^worktree /gm);

it("gives the merge base, not main as it is now, with the dependencies here, and removes it", async () => {
	const { root, git } = await repository();
	const { ended, lines } = run(
		root,
		`console.log(readFileSync(dir + "/code.txt", "utf8")); console.log(readFileSync(dir + "/node_modules/dep/index.js", "utf8"));`,
	);
	expect(await ended).toBe(0);
	const [dir = "", ...said] = lines();
	expect(said).toEqual(["as it was", "installed"]);
	expect(dir.startsWith(root)).toBe(false);
	expect(existsSync(dir)).toBe(false);
	expect(worktrees(git)).toHaveLength(1);
	// what is here was copied, never moved or linked
	expect(await readFile(join(root, "node_modules/dep/index.js"), "utf8")).toBe("installed");
});

it("installs the base's own dependencies when its lockfile is another, and removes it when its use fails", async () => {
	const { root, git, lock } = await repository();
	await lock("\n\n");
	const { ended, lines } = run(root, `console.log(existsSync(dir + "/node_modules/dep")); throw new Error("no good");`);
	expect(await ended).toBe(0);
	const [dir = "", ...said] = lines();
	expect(said).toEqual(["false", "threw no good"]);
	expect(existsSync(dir)).toBe(false);
	expect(worktrees(git)).toHaveLength(1);
});

it("removes it when told to stop, once what runs there let go, and ends as a signal ends a process", async () => {
	const { root, git } = await repository();
	const { child, ended, lines } = run(
		root,
		`const held = spawn("sleep", ["60"], { cwd: dir }); process.once("SIGTERM", () => held.kill());
		console.log("running"); await new Promise((resolve) => held.once("close", resolve)); console.log(existsSync(dir));`,
	);
	await until(() => lines().includes("running"));
	child.kill("SIGTERM");
	expect(await ended).toBe(143);
	const [dir = "", , there] = lines();
	expect(there).toBe("true");
	expect(existsSync(dir)).toBe(false);
	expect(worktrees(git)).toHaveLength(1);
});
