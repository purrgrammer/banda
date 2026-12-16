import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { tempHome } from "./helpers.ts";

const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
const git = (dir: string, ...args: string[]) =>
	execFileSync("git", [...identity, ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

async function commit(dir: string, file: string): Promise<string> {
	await writeFile(join(dir, file), file);
	git(dir, "add", "-A");
	git(dir, "commit", "-qm", `add ${file}`);
	return git(dir, "rev-parse", "HEAD");
}

type Ran = { code: number; stdout: string; stderr: string };

/** A checkout with an origin of its own, where `npm` only says it ran and `gh` answers with `merged`. */
async function checkout() {
	const dir = await realpath(await tempHome());
	const [origin, main, bin] = [join(dir, "origin.git"), join(dir, "main"), join(dir, "bin")] as const;
	git(dir, "init", "-q", "--bare", "-b", "main", origin);
	git(dir, "clone", "-q", origin, main);
	git(main, "checkout", "-qb", "main");
	await writeFile(join(main, ".gitignore"), ".worktrees/\n");
	await commit(main, "first");
	git(main, "push", "-q", "-u", "origin", "main");
	await mkdir(bin);
	const pulls = join(dir, "merged.json");
	const script = (name: string, body: string) => writeFile(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
	await script("npm", `echo "$PWD $*" >> "${join(dir, "npm.log")}"`);
	await script("gh", `cat "${pulls}"`);
	const work = (...args: string[]): Promise<Ran> =>
		promisify(execFile)(process.execPath, [join(process.cwd(), "scripts/dev/work.ts"), ...args], {
			cwd: main,
			env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
		}).then(
			({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
			(error: Ran) => error,
		);
	// once `work` has looked for the branch, another takes it: its folder first, and the branch named there after
	const overtake = async (branch: string) => {
		const [real, seen, path] = [
			execFileSync("which", ["git"], { encoding: "utf8" }).trim(),
			join(dir, "looks"),
			join(main, ".worktrees", branch),
		];
		await script(
			"git",
			`"${real}" "$@" || exit
case "$*" in *"worktree list"*) echo >> "${seen}"; [ "$(grep -c "" "${seen}")" = 2 ] || exit 0;; *) exit 0;; esac
mkdir -p "${path}"
(sleep 0.3; "${real}" -C "${main}" worktree add -q -b "${branch}" "${path}" origin/main) > /dev/null 2>&1 &`,
		);
	};
	return {
		main,
		origin,
		work,
		overtake,
		at: (branch: string) => join(main, ".worktrees", branch),
		merged: (...heads: string[]) =>
			writeFile(pulls, JSON.stringify(heads.map((headRefOid, at) => ({ number: at + 7, headRefOid })))),
		installs: async () => (await readFile(join(dir, "npm.log"), "utf8")).trim().split("\n"),
	};
}

describe("npm run work", () => {
	it("starts a branch from origin's main as it is now, installed, and one writer at a time", async () => {
		const { main, origin, work, at, installs } = await checkout();
		// origin moves on behind this checkout's back
		const other = join(main, "..", "other");
		git(main, "clone", "-q", origin, other);
		const newest = await commit(other, "second");
		git(other, "push", "-q");

		const made = await work("fix/a");
		expect(made).toMatchObject({ code: 0 });
		expect(made.stdout).toContain(`cd ${at("fix/a")}`);
		expect(git(at("fix/a"), "rev-parse", "HEAD")).toBe(newest);
		expect(git(at("fix/a"), "branch", "--show-current")).toBe("fix/a");
		expect(await installs()).toEqual([`${at("fix/a")} ci --no-audit --no-fund`]);

		expect(await work("fix/a")).toMatchObject({
			code: 1,
			stderr: `fix/a is already checked out at ${at("fix/a")}: one writer per branch. Work there, or pick another name.\n`,
		});
		// two at once: one has it, the other is told so
		const both = await Promise.all([work("fix/b"), work("fix/b")]);
		expect(both.map(({ code }) => code).sort()).toEqual([0, 1]);
		expect(both.find(({ code }) => code === 1)!.stderr).toContain("one writer per branch");
		for (const name of ["main", "no..good", "-x"]) expect((await work("--", name)).code).toBe(1);
	});

	it("says how to start again a branch whose folder was deleted by hand", async () => {
		const { main, work, at } = await checkout();
		await work("fix/a");
		const tip = await commit(at("fix/a"), "one");
		await rm(at("fix/a"), { recursive: true });
		const refused = await work("fix/a");
		expect(refused.code).toBe(1);
		expect(refused.stderr).toContain("that folder is gone. By hand: git worktree prune.");
		git(main, "worktree", "prune");
		expect(await work("fix/a")).toMatchObject({ code: 0 });
		expect(git(at("fix/a"), "rev-parse", "HEAD")).toBe(tip);
	});

	it("says who has the branch when another takes it between the look and the start", async () => {
		const { work, at, overtake } = await checkout();
		await overtake("fix/c");
		expect(await work("fix/c")).toMatchObject({
			code: 1,
			stderr: `fix/c is already checked out at ${at("fix/c")}: one writer per branch. Work there, or pick another name.\n`,
		});
	});

	it("reopens a branch where it was left, here or on origin, and stacks one on another", async () => {
		const { main, work, at } = await checkout();
		git(main, "checkout", "-qb", "feat/parent");
		const tip = await commit(main, "parent");
		git(main, "checkout", "-q", "main");
		expect((await work("feat/child", "--from", "feat/parent")).stdout).toContain(
			"gh pr create --draft --base feat/parent",
		);
		expect(git(at("feat/child"), "rev-parse", "HEAD")).toBe(tip);
		expect((await work("feat/parent")).code).toBe(0);
		expect(git(at("feat/parent"), "rev-parse", "HEAD")).toBe(tip);

		git(at("feat/parent"), "push", "-q", "origin", "feat/parent");
		expect((await work("--done", "feat/parent")).code).toBe(0);
		expect(git(main, "branch", "--list", "feat/parent")).toBe("");
		expect((await work("feat/parent")).stdout).toContain("from origin/feat/parent");
		expect(git(at("feat/parent"), "rev-parse", "HEAD")).toBe(tip);
		expect((await work("feat/parent", "--from", "main")).code).toBe(1);
	});

	it("removes finished work and never what is only here", async () => {
		const { main, work, at, merged } = await checkout();
		await merged();
		await work("fix/a");
		await writeFile(join(at("fix/a"), "note"), "unsaved");
		const dirty = await work("--done", "fix/a");
		expect(dirty.code).toBe(1);
		expect(dirty.stderr).toContain("?? note");

		const tip = await commit(at("fix/a"), "note");
		const unpushed = await work("--done", "fix/a");
		expect(unpushed.code).toBe(1);
		expect(unpushed.stderr).toContain("add note");
		expect(unpushed.stderr).toContain("git worktree remove --force");
		expect(existsSync(join(at("fix/a"), "note"))).toBe(true);
		// another branch's merge says nothing of this one
		await merged(git(main, "rev-parse", "HEAD"));
		expect((await work("--done", "fix/a")).code).toBe(1);

		// squash merged and its branch deleted: only the pull request still knows these commits
		await merged(tip);
		expect((await work()).stdout).toMatch(/fix\/a .*merged in #7/);
		expect(await work("--done", "fix/a")).toMatchObject({ code: 0 });
		expect(existsSync(at("fix/a"))).toBe(false);
		expect(git(main, "branch", "--list", "fix/a")).toBe("");
	});

	it("starts afresh under a merged branch's name, and stacks nothing on one", async () => {
		const { main, origin, work, at, merged } = await checkout();
		await work("fix/a");
		const old = await commit(at("fix/a"), "one");
		git(at("fix/a"), "push", "-q", "origin", "fix/a");
		// squash merged on GitHub, its branch deleted there: nothing here has heard of either
		const other = join(main, "..", "other");
		git(main, "clone", "-q", origin, other);
		const squashed = await commit(other, "squashed");
		git(other, "push", "-q", "origin", "main", ":fix/a");
		await merged(old);

		const onMerged = await work("fix/b", "--from", "fix/a");
		expect(onMerged.code).toBe(1);
		expect(onMerged.stderr).toContain("fix/a was merged in #7. Leave out --from");
		expect((await work("--done", "fix/a")).code).toBe(0);
		const onGone = await work("fix/b", "--from", "fix/a");
		expect(onGone.code).toBe(1);
		expect(onGone.stderr).toContain("There is no branch fix/a here or on origin.");

		expect((await work("fix/a")).stdout).toContain("fix/a (new, from origin/main)");
		expect(git(at("fix/a"), "rev-parse", "HEAD")).toBe(squashed);
	});

	it("knows a merge that went on from here, by the pull request's own ref", async () => {
		const { main, origin, work, at, merged } = await checkout();
		await work("fix/a");
		await commit(at("fix/a"), "one");
		git(at("fix/a"), "push", "-q", "origin", "fix/a");
		const other = join(main, "..", "other");
		git(main, "clone", "-q", "-b", "fix/a", origin, other);
		const last = await commit(other, "two");
		git(other, "push", "-q", "origin", "HEAD:refs/pull/7/head");
		git(main, "push", "-q", "origin", "--delete", "fix/a");
		await merged(last);
		const onMerged = await work("fix/b", "--from", "fix/a");
		expect(onMerged.code).toBe(1);
		expect(onMerged.stderr).toContain("fix/a was merged in #7. Leave out --from");
		expect(await work("--done", "fix/a")).toMatchObject({ code: 0 });
	});

	it("lists every worktree and leaves alone the ones it did not make", async () => {
		const { main, work, at, merged } = await checkout();
		await merged();
		const elsewhere = join(main, "..", "elsewhere");
		git(main, "worktree", "add", "-q", "-b", "mine", elsewhere);
		await work("fix/a");
		await commit(at("fix/a"), "one");
		await writeFile(join(at("fix/a"), "two"), "");
		const { stdout } = await work();
		expect(stdout).toMatch(/^main .*main checkout$/m);
		expect(stdout).toMatch(/^fix\/a .*dirty, unpushed$/m);
		expect(stdout).toContain(elsewhere);
		const refused = await work("--done", "mine");
		expect(refused.code).toBe(1);
		expect(refused.stderr).toContain("outside .worktrees/");
		expect((await work("--done", "main")).code).toBe(1);
		expect(existsSync(elsewhere)).toBe(true);
	});
});
