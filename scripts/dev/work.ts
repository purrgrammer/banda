#!/usr/bin/env node
/**
 * `npm run work`: a worktree for each branch, one writer per branch. They live in `.worktrees/` of the main checkout,
 * which git ignores; one made by hand elsewhere is listed and never removed.
 */
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";

/** The answer is no: said in plain words, exit 1. */
class Refused extends Error {}

type Worktree = { readonly path: string; readonly head: string; readonly branch?: string; readonly gone: boolean };

const call = promisify(execFile);
// a look at another worktree's status never takes its index lock
const git = async (cwd: string, ...args: string[]) =>
	(await call("git", ["--no-optional-locks", "-C", cwd, ...args], { maxBuffer: 1 << 26 })).stdout.trimEnd();
const holds = (cwd: string, ...args: string[]) =>
	git(cwd, ...args).then(
		() => true,
		() => false,
	);
const commitOf = (cwd: string, ref: string) =>
	git(cwd, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`).catch(() => undefined);
const within = (cwd: string, commit: string, ref: string) => holds(cwd, "merge-base", "--is-ancestor", commit, ref);

/** Every worktree of the repo, the main checkout first. */
async function worktrees(cwd: string): Promise<Worktree[]> {
	const text = await git(cwd, "worktree", "list", "--porcelain");
	return text.split("\n\n").map((entry) => {
		const fields = new Map(
			entry.split("\n").map((line) => {
				const at = line.indexOf(" ");
				return at < 0 ? [line, ""] : [line.slice(0, at), line.slice(at + 1)];
			}),
		);
		const branch = fields.get("branch")?.replace("refs/heads/", "");
		return {
			path: fields.get("worktree") ?? "",
			head: fields.get("HEAD") ?? "",
			...(branch === undefined ? {} : { branch }),
			gone: fields.has("prunable"),
		};
	});
}

type Merged = { readonly number: number; readonly headRefOid: string };

/** The merged pull requests, of `branch` or the latest of any; undefined when gh cannot say. */
async function mergedPulls(cwd: string, branch?: string): Promise<Merged[] | undefined> {
	const of = branch === undefined ? ["--limit", "300"] : ["--head", branch, "--limit", "20"];
	try {
		const { stdout } = await call("gh", ["pr", "list", "--state", "merged", ...of, "--json", "number,headRefOid"], {
			cwd,
		});
		return JSON.parse(stdout) as Merged[];
	} catch {
		return undefined;
	}
}

async function list(cwd: string): Promise<void> {
	const [all, pulls] = await Promise.all([worktrees(cwd), mergedPulls(cwd)]);
	const rows = await Promise.all(
		all.map(async ({ path, head, branch, gone }, index) => {
			const name = branch ?? `(no branch, at ${head.slice(0, 8)})`;
			if (gone) return [name, path, "its folder is gone"];
			const [changes, pushed, onMain] = await Promise.all([
				git(path, "status", "--porcelain").catch(() => ""),
				branch === undefined ? true : within(path, head, `refs/remotes/origin/${branch}`),
				within(path, head, "refs/remotes/origin/main"),
			]);
			const pull = pulls?.find((each) => each.headRefOid === head);
			const ahead = !onMain && !pushed && pull === undefined;
			const state = [
				...(index === 0 ? ["main checkout"] : []),
				...(changes === "" ? [] : ["dirty"]),
				...(ahead ? ["unpushed"] : []),
				...(pull === undefined ? [] : [`merged in #${pull.number}`]),
				...(onMain && index > 0 ? ["all on main"] : []),
				...(branch !== undefined && pushed && !onMain && pull === undefined ? ["pushed"] : []),
			];
			return [name, path, state.join(", ")];
		}),
	);
	const width = (column: number) => Math.max(...rows.map((row) => (row[column] ?? "").length));
	const [names, paths] = [width(0), width(1)];
	for (const [name = "", path = "", state = ""] of rows)
		console.log(`${name.padEnd(names)}  ${path.padEnd(paths)}  ${state}`.trimEnd());
	if (pulls === undefined) console.log("\ngh did not answer, so which are merged is not shown.");
	console.log("\nStart one: npm run work -- <branch>    Remove a finished one: npm run work -- --done <branch>");
}

const taken = (branch: string, { path, gone }: Worktree) =>
	new Refused(
		gone
			? `${branch} is checked out at ${path}, and that folder is gone. By hand: git worktree prune. Then start it again.`
			: `${branch} is already checked out at ${path}: one writer per branch. Work there, or pick another name.`,
	);

async function start(main: string, branch: string, from: string | undefined): Promise<void> {
	if (branch === "main") throw new Refused("main takes no work of its own: name a branch.");
	if (!(await holds(main, "check-ref-format", "--branch", branch)))
		throw new Refused(`${branch} cannot be a branch's name. Try something like fix/what-it-fixes.`);
	const checkedOut = async () => (await worktrees(main)).find((each) => each.branch === branch);
	// Someone else may take the branch after any look here: git lets one of the two have it. It makes the folder a moment
	// before it names the branch there, so whoever finds the folder, or is refused by git, gives it that moment.
	const beaten = async () => {
		for (const end = Date.now() + 3_000; ; await sleep(50)) {
			const now = await checkedOut();
			if (now !== undefined) return taken(branch, now);
			if (Date.now() >= end) return undefined;
		}
	};
	const there = await checkedOut();
	if (there !== undefined) throw taken(branch, there);
	const path = join(main, ".worktrees", ...branch.split("/"));
	if (existsSync(path))
		throw (await beaten()) ?? new Refused(`${path} is in the way: it is there, and no worktree of ${branch}.`);

	// a branch deleted on origin once merged must not pass for one that is still there
	await git(main, "fetch", "--quiet", "--prune", "origin");
	const local = await commitOf(main, `refs/heads/${branch}`);
	const remote = await commitOf(main, `refs/remotes/origin/${branch}`);
	if (from !== undefined && (local ?? remote) !== undefined)
		throw new Refused(`${branch} exists already, so --from cannot start it. Leave out --from to reopen it.`);

	const add = ["worktree", "add", "--quiet"];
	let began: string;
	if (local !== undefined) {
		add.push(path, branch);
		const behind = remote !== undefined && local !== remote && (await within(main, local, remote));
		began = `reopened${behind ? "; origin has newer commits: git pull --ff-only" : ""}`;
	} else if (remote !== undefined) {
		add.push("--track", "-b", branch, path, `origin/${branch}`);
		began = `from origin/${branch}`;
	} else {
		const base = from === undefined ? "origin/main" : await parent(main, from);
		add.push("--no-track", "-b", branch, path, base);
		began = `new, from ${base}`;
	}
	try {
		await git(main, ...add);
	} catch (error) {
		throw (await beaten()) ?? error;
	}
	console.error(`Installing dependencies in ${path}`);
	if (!(await install(path)))
		throw new Error(`The worktree is at ${path}, but npm ci failed there. Run it again: cd ${path} && npm ci`);
	console.log(`${branch} (${began})
${path}

Next:
  cd ${path}
  npm run try                      see a change in the app, on a throwaway home
  npm run prove                    a fix: its test fails without it
  git push -u origin ${branch}
  gh pr create --draft${from === undefined ? "" : ` --base ${from}`}
Once it is merged: npm run work -- --done ${branch}`);
}

/** Where a stacked branch starts: the local parent unless origin's is ahead of it; never one already merged. */
async function parent(main: string, from: string): Promise<string> {
	const local = await commitOf(main, `refs/heads/${from}`);
	const remote = await commitOf(main, `refs/remotes/origin/${from}`);
	if (local === undefined && remote === undefined)
		throw new Refused(
			`There is no branch ${from} here or on origin. If it was merged, leave out --from: origin/main has it.`,
		);
	const ahead = local === undefined || (remote !== undefined && (await within(main, local, remote)));
	const { number } = await merged(main, from, (ahead ? remote : local) as string);
	if (number !== undefined)
		throw new Refused(`${from} was merged in #${number}. Leave out --from: origin/main has it.`);
	return ahead ? `origin/${from}` : from;
}

function install(path: string): Promise<boolean> {
	// npm hands its scripts the folder it ran in; the install is for another
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_|INIT_CWD$)/i.test(name)));
	return new Promise((resolve) => {
		const child = spawn("npm", ["ci", "--no-audit", "--no-fund"], { cwd: path, env, stdio: ["ignore", 2, 2] });
		child.once("error", () => resolve(false));
		child.once("close", (code) => resolve(code === 0));
	});
}

async function done(main: string, branch: string): Promise<void> {
	const found = (await worktrees(main)).find((each) => each.branch === branch);
	if (found === undefined) throw new Refused(`No worktree has ${branch} checked out. npm run work lists them.`);
	const { path, head, gone } = found;
	if (!path.startsWith(join(main, ".worktrees") + sep))
		throw new Refused(
			`${branch} is at ${path}, outside .worktrees/, so this leaves it alone. By hand: git worktree remove ${path}`,
		);
	if (gone) throw new Refused(`The folder of ${branch} is gone. By hand: git worktree prune`);

	const byHand = `By hand, losing that: git worktree remove --force ${path} && git branch -D ${branch}`;
	const changes = await git(path, "status", "--porcelain", "--untracked-files=all");
	if (changes !== "") throw new Refused(`${branch} has work that is not committed:\n${changes}\n${byHand}`);
	const where = await kept(main, branch, head);
	if (where.at === undefined) {
		const commits = await git(main, "log", "--format=  %h %s", head, "--not", "--remotes=origin");
		throw new Refused(
			`${branch} has commits that are on no merged pull request and not on origin${where.asked ? "" : " (gh did not answer, so a merge could not be checked)"}:\n${commits}\nPush them: git -C ${path} push -u origin ${branch}\n${byHand}`,
		);
	}
	// this may run from the very worktree it removes
	process.chdir(main);
	await git(main, "worktree", "remove", path);
	await git(main, "branch", "-D", branch);
	console.log(`Removed ${path} and the local branch ${branch} (it was at ${head.slice(0, 12)}, ${where.at}).`);
}

/** Where the commits of `branch` are kept besides this disk: squash merging makes merged work look unpushed. */
async function kept(main: string, branch: string, head: string): Promise<{ at?: string; asked: boolean }> {
	for (const ref of [`origin/${branch}`, "origin/main"])
		if (await within(main, head, `refs/remotes/${ref}`)) return { at: `on ${ref}`, asked: true };
	const { number, asked } = await merged(main, branch, head);
	return number === undefined ? { asked } : { at: `merged in #${number}`, asked };
}

/** The merged pull request of `branch` that holds `head`, if any; `asked` is whether gh could say. */
async function merged(main: string, branch: string, head: string): Promise<{ number?: number; asked: boolean }> {
	const pulls = await mergedPulls(main, branch);
	for (const { number, headRefOid } of pulls ?? []) {
		if (headRefOid === head) return { number, asked: true };
		// the pull request may have gone on from here: its last commits are on origin, under its own ref
		if ((await commitOf(main, headRefOid)) === undefined)
			await holds(main, "fetch", "--quiet", "--no-write-fetch-head", "origin", `refs/pull/${number}/head`);
		if (await within(main, head, headRefOid)) return { number, asked: true };
	}
	return { asked: pulls !== undefined };
}

const usage = `A worktree for each branch, in .worktrees/ of the main checkout.
  npm run work                                list them: branch, path, and what is dirty, unpushed or merged
  npm run work -- <branch>                    start a branch from fresh origin/main, or reopen one, ready to work in
  npm run work -- <branch> --from <parent>    start it on another branch: a stack
  npm run work -- --done <branch>             remove a finished one and its local branch; refuses if work would be lost
Exit: 0 done, 1 refused, 2 could not do it.`;

async function main(): Promise<void> {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: { from: { type: "string" }, done: { type: "string" }, help: { type: "boolean", short: "h" } },
	});
	if (values.help) return console.log(usage);
	const [branch, ...extra] = positionals;
	if (extra.length > 0 || (values.done !== undefined && (branch ?? values.from) !== undefined)) throw new Error(usage);
	if (branch === undefined && values.from !== undefined) throw new Error("--from needs the new branch's name too.");
	const [checkout] = await worktrees(process.cwd());
	if (checkout === undefined) throw new Error("This is no git checkout.");
	if (values.done !== undefined) return done(checkout.path, values.done);
	if (branch !== undefined) return start(checkout.path, branch, values.from);
	return list(checkout.path);
}

main().catch((error: Error & { stderr?: string }) => {
	console.error(error.stderr?.trim() || error.message);
	process.exitCode = error instanceof Refused ? 1 : 2;
});
