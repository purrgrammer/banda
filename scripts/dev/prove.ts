#!/usr/bin/env node
/**
 * `npm run prove`: whether a regression test catches its bug. The tests run twice: in this checkout as it is, where
 * they must pass, and on the code before the change with only the tests brought in, where one must fail for a reason
 * of its own. A test that cannot run there proves nothing, and is told apart from one that fails.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { withBase } from "./base.ts";
import { type MissingName, missingNames } from "./prove-names.ts";
import type { RanFile, RanTest, Report, Thrown } from "./prove-reporter.ts";

export type Verdict = {
	readonly file: string;
	/** `fails here`: on the branch. `passes there`: on the base too, so the test does not see the bug. */
	readonly says: "proven" | "passes there" | "cannot tell" | "fails here";
	readonly why: string;
};
export type Outcome = {
	readonly verdicts: readonly Verdict[];
	/** Changed test files this does not run: the fault and box suites. */
	readonly left: readonly string[];
};

/** A command that could not do its work, in words for whoever ran it. */
export class CannotRun extends Error {}

/** What a pull request says when no automated test can show its fix. */
export const ESCAPE =
	"If no automated test can show it, say so on a line of the pull request's description:\n  Not proven: <why, and how you saw the bug and its fix>";

const git = (root: string, ...args: string[]) =>
	execFileSync("git", ["-C", root, ...args], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		maxBuffer: 1 << 28,
	});

/** Tests and what they read: what the base is given of the change. */
const brought = (path: string) => path.startsWith("test/") || /^web\/src\/.*\.test\.tsx?$/.test(path);

/** What changed since the merge base, uncommitted work included. */
function changedFiles(root: string, base: string): string[] {
	let from: string;
	try {
		from = git(root, "merge-base", "HEAD", base).trim();
	} catch {
		throw new CannotRun(`${base} shares no commit with this branch here: git fetch origin, or name another --base.`);
	}
	const names = (...args: string[]) => git(root, ...args, "-z").split("\0");
	return [
		...new Set([
			...names("diff", "--name-only", "--no-renames", from),
			...names("ls-files", "--others", "--exclude-standard"),
		]),
	];
}

const children = new Set<ReturnType<typeof spawn>>();
const stopChildren = () => {
	for (const child of children) child.kill("SIGTERM");
};
/** While `withBase` holds a worktree it is the one that leaves: once what runs there has ended, and the worktree is gone. */
let holdsBase = false;
const interrupted = (signal: NodeJS.Signals) => {
	stopChildren();
	if (!holdsBase) process.exit(signal === "SIGINT" ? 130 : 143);
};

/** vitest in `dir`, as a run of its own: nothing of a run this one is inside of. */
async function vitest(dir: string, args: string[], env: Record<string, string> = {}): Promise<string> {
	const inherited = Object.entries(process.env).filter(
		([name]) => !/^(VITEST|TEST$|NODE_ENV$|npm_|INIT_CWD)/.test(name),
	);
	const child = spawn(process.execPath, [join(dir, "node_modules/vitest/vitest.mjs"), ...args], {
		cwd: dir,
		env: { ...Object.fromEntries(inherited), ...env },
		stdio: ["ignore", "pipe", "pipe"],
	});
	children.add(child);
	let said = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => (said += chunk.toString()));
	try {
		await new Promise<void>((resolve, reject) => {
			child.once("error", reject);
			child.once("close", () => resolve());
		});
	} finally {
		children.delete(child);
	}
	return said;
}

async function inTemp<T>(use: (dir: string) => Promise<T>): Promise<T> {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "banda-prove-")));
	const remove = () => rmSync(dir, { recursive: true, force: true });
	process.once("exit", remove);
	try {
		return await use(dir);
	} finally {
		process.off("exit", remove);
		remove();
	}
}

/** Each of `files` vitest runs, and the project it belongs to. */
function projects(root: string, files: readonly string[]): Promise<Map<string, string>> {
	return inTemp(async (temp) => {
		const out = join(temp, "files.json");
		// `--json <file>` would take the next argument, a test file, as where to write
		const said = await vitest(root, ["list", "--filesOnly", `--json=${out}`, ...files.map((file) => join(root, file))]);
		if (!existsSync(out)) throw new CannotRun(`vitest could not list the tests:\n${said.trim()}`);
		const listed = JSON.parse(readFileSync(out, "utf8")) as { file: string; projectName: string }[];
		const wanted = new Set(files);
		return new Map(
			listed.map((each) => [relative(root, each.file), each.projectName] as const).filter(([file]) => wanted.has(file)),
		);
	});
}

function runTests(dir: string, files: readonly string[]): Promise<Report> {
	return inTemp(async (temp) => {
		const out = join(temp, "report.json");
		const said = await vitest(
			dir,
			[
				"run",
				"--includeTaskLocation",
				`--reporter=${join(import.meta.dirname, "prove-reporter.ts")}`,
				...files.map((file) => join(dir, file)),
			],
			{ PROVE_REPORT: out },
		);
		if (!existsSync(out)) throw new CannotRun(`vitest did not finish in ${dir}:\n${said.trim().slice(-2000)}`);
		const report = JSON.parse(readFileSync(out, "utf8")) as Report;
		return { ...report, files: report.files.map((each) => ({ ...each, file: relative(dir, each.file) })) };
	});
}

const first = (text: string) => text.split("\n").slice(0, 12).join("\n");
const UNLOADED =
	/Cannot find (?:module|package) '([^']+)'|Failed to resolve import "([^"]+)"|Failed to load url (\S+)|does not provide an export named '([^']+)'/;
const imports = (what: string) =>
	`This test cannot run without the fix: it imports ${what}, which is new here. That is not proof it catches the bug.`;

/** Why a failure on the base says nothing of the bug; undefined when it is the test's own. */
function unfit(test: RanTest, missing: readonly MissingName[]): string | undefined {
	const [error] = test.errors;
	if (test.hook) return `A hook failed there, not the test: ${first(error?.message ?? "")}`;
	const name = missing.find(
		(each) =>
			each.test === undefined ||
			(test.line !== undefined && each.test.from <= test.line && test.line <= each.test.to) ||
			test.line === undefined,
	);
	if (name !== undefined) return imports(name.name);
	const unloaded = UNLOADED.exec(error?.message ?? "");
	if (unloaded !== null) return imports(unloaded.slice(1).find((each) => each !== undefined) as string);
	if (error !== undefined && calledMissing(error))
		return `This test calls something the code before the fix does not have: ${first(error.message)}. That is not proof it catches the bug.`;
	return undefined;
}

/** A call, made by the test itself, of what is not there. The same inside the product is a crash, and counts. */
function calledMissing({ name, message, stack }: Thrown): boolean {
	const frame = stack.split("\n").find((line) => /^\s*at /.test(line)) ?? "";
	return (
		name === "TypeError" && /is not a (function|constructor)/.test(message) && /\.test\.tsx?[:?]|\/test\//.test(frame)
	);
}

/** What one test file shows, from its run on the branch and its run on the base. */
export function judge(
	file: string,
	here: RanFile | undefined,
	there: RanFile | undefined,
	missing: readonly MissingName[],
): Verdict {
	const failed = here?.tests.find((test) => test.state === "failed");
	const broken = here?.errors[0] ?? failed?.errors[0];
	if (failed !== undefined || broken !== undefined)
		return { file, says: "fails here", why: [failed?.name, first(broken?.message ?? "")].filter(Boolean).join("\n") };
	const passed = new Set(here?.tests.filter((test) => test.state === "passed").map((test) => test.name));
	if (passed.size === 0)
		return { file, says: "cannot tell", why: "None of its tests ran here: they were skipped, or there are none." };

	// only what passes here and failed there tells the two apart
	const failures = (there?.tests ?? []).filter((test) => test.state === "failed" && passed.has(test.name));
	const unfits = failures.map((test) => ({ test, reason: unfit(test, missing) }));
	const proof = unfits.find(({ reason }) => reason === undefined)?.test;
	if (proof !== undefined)
		return { file, says: "proven", why: `${proof.name}\n${first(proof.errors[0]?.message ?? "It failed.")}` };
	const [because] = unfits;
	if (because !== undefined) return { file, says: "cannot tell", why: `${because.test.name}\n${because.reason}` };
	const [unloaded] = there?.errors ?? [];
	if (unloaded !== undefined) {
		const module = UNLOADED.exec(unloaded.message)
			?.slice(1)
			.find((each) => each !== undefined);
		return {
			file,
			says: "cannot tell",
			why:
				module !== undefined
					? imports(module)
					: `This test does not load without the fix, or a hook fails there: ${first(unloaded.message)}\nThat is not proof it catches the bug.`,
		};
	}
	if (there === undefined || !there.tests.some((test) => test.state === "passed"))
		return { file, says: "cannot tell", why: "None of its tests ran on the code before the fix." };
	return { file, says: "passes there", why: "Every test passes without the fix too, so it does not catch the bug." };
}

/**
 * Runs the changed test files, or `named`, here and at the merge base with `base`. Left to itself it runs what
 * `npm test` and the browser project run; a fault file runs only when named, a box file never (CI has the box).
 */
export async function prove(options: {
	base: string;
	named?: readonly string[];
	log?: (line: string) => void;
}): Promise<Outcome> {
	const log = options.log ?? (() => {});
	const root = git(process.cwd(), "rev-parse", "--show-toplevel").trim();
	const changes = changedFiles(root, options.base);
	const changed = changes.filter(brought);
	const named = (options.named ?? []).map((file) => relative(root, join(process.cwd(), file)));
	for (const file of named) if (!existsSync(join(root, file))) throw new CannotRun(`There is no ${file} here.`);
	const candidates = (named.length > 0 ? named : changed.filter((file) => /\.test\.tsx?$/.test(file))).filter((file) =>
		existsSync(join(root, file)),
	);
	if (candidates.length === 0) return { verdicts: [], left: [] };
	const project = await projects(root, candidates);
	for (const file of named) {
		if (!project.has(file)) throw new CannotRun(`${file} is not a test file vitest runs.`);
		if (project.get(file) === "box") throw new CannotRun(`${file} needs a box: only CI runs it.`);
	}
	const runs = ["web", "unit", "browser", ...(named.length > 0 ? ["faults"] : [])];
	const files = [...project.keys()].filter((file) => runs.includes(project.get(file) as string));
	const left = [...project.keys()].filter((file) => !files.includes(file));
	if (files.length === 0) return { verdicts: [], left };

	process.prependListener("SIGINT", interrupted);
	process.prependListener("SIGTERM", interrupted);
	process.once("exit", stopChildren);
	try {
		log(`Running ${files.length} test ${files.length === 1 ? "file" : "files"} here.`);
		const here = await runTests(root, files);
		const at = (report: Report, file: string) => report.files.find((each) => each.file === file);
		const verdicts = files.map((file) => judge(file, at(here, file), undefined, []));
		const [stray] = here.unhandled;
		if (stray !== undefined)
			return { verdicts: files.map((file) => ({ file, says: "fails here", why: first(stray.message) })), left };
		if (verdicts.some(({ says }) => says === "fails here")) return { verdicts, left };
		log(`They pass. Running them on the code before this change (${options.base}).`);
		holdsBase = true;
		return await withBase(options.base, async (dir) => {
			for (const path of changed) {
				const to = join(dir, path);
				rmSync(to, { recursive: true, force: true });
				if (!existsSync(join(root, path))) continue;
				mkdirSync(dirname(to), { recursive: true });
				cpSync(join(root, path), to, { recursive: true, verbatimSymlinks: true });
			}
			const missing = missingNames(root, dir, files, changes);
			const there = await runTests(dir, files);
			return {
				verdicts: files.map((file) => judge(file, at(here, file), at(there, file), missing.get(file) ?? [])),
				left,
			};
		});
	} finally {
		holdsBase = false;
		process.off("SIGINT", interrupted);
		process.off("SIGTERM", interrupted);
		process.off("exit", stopChildren);
	}
}

/** The answer over every file: 0 proven, 1 not proven, 2 can't tell. */
export function answer(verdicts: readonly Verdict[]): 0 | 1 | 2 {
	const any = (says: Verdict["says"]) => verdicts.some((each) => each.says === says);
	if (any("fails here")) return 1;
	if (any("proven")) return 0;
	return any("cannot tell") ? 2 : 1;
}

const SAID: Record<Verdict["says"], string> = {
	proven: "fails without the fix, passes with it",
	"passes there": "passes without the fix too",
	"cannot tell": "can't tell",
	"fails here": "fails on this branch",
};

/** The outcome in words, the answer first. */
export function describeOutcome({ verdicts, left }: Outcome): string {
	const head =
		verdicts.length === 0
			? "Not proven: no test changed that this can run. Add one that fails without the fix, or name one: npm run prove -- <files>"
			: { 0: "Proven.", 1: "Not proven.", 2: "Can't tell." }[answer(verdicts)];
	return [
		head,
		...verdicts.map(({ file, says, why }) => `\n${file}: ${SAID[says]}\n${why.replace(/^/gm, "  ")}`),
		...(left.length === 0 ? [] : [`\nNot run here (fault and box suites): ${left.join(", ")}`]),
	].join("\n");
}

const usage = `Does a regression test fail without its fix?
  npm run prove                     the test files this branch changed
  npm run prove -- <test files>     these ones (a fault file runs only when named)
  npm run prove -- --base <ref>     compare with another base than origin/main: a stack's parent branch

The tests run here, uncommitted work included, then in a temporary worktree at the merge base with only the changed
test files brought in.
Exit: 0 proven, 1 not proven (they pass without the fix, or fail here), 2 can't tell (they cannot run without it).
${ESCAPE}`;

async function main(): Promise<number> {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: { base: { type: "string", default: "origin/main" }, help: { type: "boolean", short: "h" } },
	});
	if (values.help) {
		console.log(usage);
		return 0;
	}
	const outcome = await prove({ base: values.base, named: positionals, log: (line) => console.error(line) });
	const code = answer(outcome.verdicts);
	console.log(describeOutcome(outcome));
	if (code !== 0 && !outcome.verdicts.some(({ says }) => says === "fails here")) console.log(`\n${ESCAPE}`);
	return code;
}

if (import.meta.main)
	main().then(
		(code) => (process.exitCode = code),
		(error: unknown) => {
			console.error(error instanceof Error ? error.message : String(error));
			process.exitCode = 2;
		},
	);
