import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { excuse, owesProof, settle } from "../scripts/dev/prove-ci.ts";
import { tempHome, until } from "./helpers.ts";

/** A product with a bug, and the branch that fixes it. */
const BEFORE = {
	"src/sum.ts": `
		export const sum = (a: number, b: number) => a - b;
		export const shout = (said: { text?: string }) => (said as any).text.loud();
		export class Counter { count = 1 }
	`,
	"web/src/look.ts": `export const look = () => "dull";`,
};
const AFTER = {
	"src/sum.ts": `
		export const sum = (a: number, b: number) => a + b;
		export const shout = (said: { text?: string }) => (said.text ?? "").toUpperCase();
		export class Counter { count = 1; reset() { this.count = 0; } }
		export const double = (n: number) => n * 2;
		export const LIMIT = 3;
	`,
	"src/new.ts": `export const fresh = 1;`,
	"web/src/look.ts": `export const look = () => "bright";`,
};

const using = (imported: string, body: string) =>
	`import { beforeAll, beforeEach, expect, it } from "vitest";\nimport { ${imported} } from "../src/sum.ts";\n${body}\n`;

/** One test file for each way a test can do on the code before the fix, and what `prove` says of it. */
const PLANTED: Record<string, { text: string; says: string }> = {
	"test/caught.test.ts": {
		text: using("sum", `it("adds", () => expect(sum(1, 2)).toBe(3));`),
		says: "fails without the fix, passes with it",
	},
	"test/crash.test.ts": {
		text: using("shout", `it("shouts nothing", () => expect(shout({ text: "a" })).toBe("A"));`),
		says: "fails without the fix, passes with it",
	},
	"web/src/look.test.ts": {
		text: `import { expect, it } from "vitest";\nimport { look } from "@/look.ts";\nit("looks", () => expect(look()).toBe("bright"));\n`,
		says: "fails without the fix, passes with it",
	},
	// one test of the file is new with the fix's own function; the other still catches the bug
	"test/mixed.test.ts": {
		text: using(
			"double, sum",
			`it("doubles", () => expect(double(2)).toBe(4));\nit("adds", () => expect(sum(1, 2)).toBe(3));`,
		),
		says: "fails without the fix, passes with it",
	},
	"test/blind.test.ts": {
		text: using("sum", `it("adds nothing", () => expect(sum(1, 0)).toBe(1));`),
		says: "passes without the fix too",
	},
	"test/function.test.ts": {
		text: using("double", `it("doubles", () => expect(double(2)).toBe(4));`),
		says: "can't tell",
	},
	"test/constant.test.ts": { text: using("LIMIT", `it("limits", () => expect(LIMIT).toBe(3));`), says: "can't tell" },
	"test/method.test.ts": {
		text: using("Counter", `it("resets", () => { const c = new Counter(); c.reset(); expect(c.count).toBe(0); });`),
		says: "can't tell",
	},
	"test/helped.test.ts": {
		text: `import { expect, it } from "vitest";\nimport { four } from "./helper.ts";\nit("is four", () => expect(four).toBe(4));\n`,
		says: "can't tell",
	},
	"test/module.test.ts": {
		text: `import { expect, it } from "vitest";\nimport { fresh } from "../src/new.ts";\nit("is fresh", () => expect(fresh).toBe(1));\n`,
		says: "can't tell",
	},
	"test/late.test.ts": {
		text: `import { expect, it } from "vitest";\nit("is limited", async () => { const { LIMIT } = await import("../src/sum.ts"); expect(LIMIT).toBe(3); });\n`,
		says: "can't tell",
	},
	// each way a module taken whole reaches a test
	...Object.fromEntries(
		Object.entries({
			assigned: `let LIMIT: number;\nbeforeAll(async () => { ({ LIMIT } = await import("../src/sum.ts")); });\nit("is", () => expect(LIMIT).toBe(3));`,
			held: `it("is", async () => { const m = await import("../src/sum.ts"); expect(m.LIMIT).toBe(3); });`,
			chained: `it("is", async () => expect(await import("../src/sum.ts").then((m) => m.LIMIT)).toBe(3));`,
			returned: `const load = async () => ({ ...(await import("../src/sum.ts")) });\nit("is", async () => expect((await load()).LIMIT).toBe(3));`,
			lent: `import { load } from "./loader.ts";\nit("is", async () => expect((await load()).LIMIT).toBe(3));`,
			relayed: `import { LIMIT as most } from "./loader.ts";\nit("is", () => expect(most).toBe(3));`,
			computed: `const path = "../src/sum.ts";\nit("is", async () => expect((await import(path)).LIMIT).toBe(3));`,
			actual: `it("is", async () => expect((await vi.importActual<any>("../src/sum.ts")).LIMIT).toBe(3));`,
			keyed: `import * as ns from "../src/sum.ts";\nit("is", () => expect((ns as any)["LIMIT"]).toBe(3));`,
			taken: `import * as ns from "../src/sum.ts";\nit("is", () => { const { LIMIT } = ns; expect(LIMIT).toBe(3); });`,
		}).map(([name, body]) => [
			`test/${name}.test.ts`,
			{ text: `import { beforeAll, expect, it, vi } from "vitest";\n${body}\n`, says: "can't tell" },
		]),
	),
	// a module taken whole still proves what it had before, beside a test of what is new
	"test/whole.test.ts": {
		text: `import { expect, it } from "vitest";\nconst { LIMIT, sum } = await import("../src/sum.ts");\nit("is", () => expect(LIMIT).toBe(3));\nit("adds", () => expect(sum(1, 2)).toBe(3));\n`,
		says: "fails without the fix, passes with it",
	},
	"test/each.test.ts": {
		text: using("sum", `beforeEach(() => { if (sum(1, 2) !== 3) throw new Error("no sum"); });\nit("is", () => {});`),
		says: "can't tell",
	},
	"test/all.test.ts": {
		text: using("sum", `beforeAll(() => { if (sum(1, 2) !== 3) throw new Error("no sum"); });\nit("is", () => {});`),
		says: "can't tell",
	},
	"test/skipped.test.ts": {
		text: using("sum", `it.skip("adds", () => expect(sum(1, 2)).toBe(3));`),
		says: "can't tell",
	},
};

const CONFIG = `
import { defineConfig } from "vitest/config";
const alias = { "@": new URL("./web/src", import.meta.url).pathname };
const project = (name: string, include: string[], exclude: string[] = []) => ({ resolve: { alias }, test: { name, include, exclude } });
export default defineConfig({ test: { projects: [
	project("web", ["web/src/**/*.test.ts"]),
	project("unit", ["test/**/*.test.ts"], ["test/**/*.faults.test.ts", "test/**/*.box.test.ts"]),
	project("faults", ["test/**/*.faults.test.ts"]),
	project("box", ["test/**/*.box.test.ts"]),
] } });
`;

const git = (dir: string, ...args: string[]) =>
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
		cwd: dir,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	}).trim();

async function write(dir: string, files: Record<string, string>): Promise<void> {
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(join(dir, path)), { recursive: true });
		await writeFile(join(dir, path), text);
	}
}

/** A repo at the code before the fix, on `main`, with a branch checked out. */
async function product(at?: string): Promise<string> {
	const dir = at ?? (await tempHome());
	git(dir, "init", "-q", "-b", "main");
	await write(dir, {
		...BEFORE,
		"vitest.config.ts": CONFIG,
		"package.json": `{ "type": "module" }`,
		"package-lock.json": "{}",
		".gitignore": "node_modules\ntmp\n",
	});
	for (const name of ["node_modules", "tmp"]) await mkdir(join(dir, name));
	for (const name of ["vitest", "typescript"])
		await symlink(join(process.cwd(), "node_modules", name), join(dir, "node_modules", name));
	git(dir, "add", "-A");
	git(dir, "commit", "-qm", "before");
	git(dir, "checkout", "-qb", "fix");
	return dir;
}

type Ran = { code: number; stdout: string; stderr: string };
const run = (dir: string, script: string, args: string[], env: Record<string, string> = {}): Promise<Ran> =>
	promisify(execFile)(process.execPath, [join(process.cwd(), "scripts/dev", script), ...args], {
		cwd: dir,
		env: { ...process.env, TMPDIR: join(dir, "tmp"), ...env },
	}).then(
		({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
		(error: Ran) => error,
	);
const prove = (dir: string, ...args: string[]) => run(dir, "prove.ts", ["--base", "main", ...args]);

describe("npm run prove", () => {
	let dir: string;
	beforeAll(async () => {
		dir = await product(await mkdtemp(join(tmpdir(), "banda-prove-")));
		await write(dir, {
			...AFTER,
			"test/helper.ts": `import { double } from "../src/sum.ts";\nexport const four = double?.(2);\n`,
			"test/loader.ts": `export const load = () => import("../src/sum.ts");\nexport const { LIMIT } = await load();\n`,
			"test/slow.faults.test.ts": `import { it } from "vitest";\nit("is", () => {});\n`,
			...Object.fromEntries(Object.entries(PLANTED).map(([file, { text }]) => [file, text])),
		});
		git(dir, "add", "-A");
		git(dir, "commit", "-qm", "fix");
	});

	afterAll(() => rm(dir, { recursive: true, force: true }));

	it("tells a test that catches the bug from one that cannot see it and one that cannot run without the fix", async () => {
		const { code, stdout } = await prove(dir);
		const said = Object.fromEntries(
			[...stdout.matchAll(/^(\S+\.test\.ts): (.*)$/gm)].map(([, file, says]) => [file, says]),
		);
		expect(said).toEqual(Object.fromEntries(Object.entries(PLANTED).map(([file, { says }]) => [file, says])));
		expect(stdout).toContain("Not run here (fault and box suites): test/slow.faults.test.ts");
		// the base's own words, for a person to judge
		expect(stdout).toContain("expected -1 to be 3");
		expect(stdout).toContain("it imports LIMIT, which is new here");
		expect(stdout).toContain("it imports ../src/new.ts, which is new here");
		expect(code).toBe(0);
		// nothing left behind
		expect(git(dir, "worktree", "list").split("\n")).toHaveLength(1);
		expect((await readdir(join(dir, "tmp"))).filter((name) => name.startsWith("banda-"))).toEqual([]);
	});

	it("answers by its exit code: not proven, can't tell, could not run", async () => {
		expect((await prove(dir, "test/blind.test.ts")).code).toBe(1);
		// named by its whole path, as an editor copies it
		expect(await prove(dir, join(await realpath(dir), "test/blind.test.ts"))).toMatchObject({ code: 1 });
		expect((await prove(dir, "test/constant.test.ts")).code).toBe(2);
		expect(await prove(dir, "test/nowhere.test.ts")).toMatchObject({
			code: 2,
			stderr: "There is no test/nowhere.test.ts here.\n",
		});
		const lost = await run(dir, "prove.ts", ["--base", "nowhere"]);
		expect(lost).toMatchObject({ code: 2 });
		expect(lost.stderr).toBe(
			"nowhere shares no commit with this branch here: git fetch origin, or name another --base.\n",
		);
	});

	it("counts work not committed yet, and never a test that fails on the branch", async () => {
		const other = await product();
		await write(other, {
			"src/sum.ts": AFTER["src/sum.ts"],
			"test/caught.test.ts": PLANTED["test/caught.test.ts"]!.text,
		});
		expect((await prove(other)).code).toBe(0);
		await write(other, { "src/sum.ts": BEFORE["src/sum.ts"] });
		const { code, stdout } = await prove(other);
		expect(code).toBe(1);
		expect(stdout).toContain("test/caught.test.ts: fails on this branch");
	});

	it("stopped while the base runs, ends what runs there and leaves no worktree", async () => {
		const other = await product();
		const there = join(other, "tmp", "there");
		await write(other, {
			"src/sum.ts": AFTER["src/sum.ts"],
			"test/hangs.test.ts": using(
				"sum",
				`it("adds", async () => {
					if (sum(1, 2) === 3) return;
					(await import("node:fs")).writeFileSync(${JSON.stringify(there)}, String(process.pid));
					await new Promise(() => {});
				}, 60_000);`,
			),
		});
		const child = spawn(process.execPath, [join(process.cwd(), "scripts/dev/prove.ts"), "--base", "main"], {
			cwd: other,
			env: { ...process.env, TMPDIR: join(other, "tmp") },
			stdio: "ignore",
		});
		const ended = new Promise((resolve) => child.once("close", resolve));
		await until(() => existsSync(there) && readFileSync(there, "utf8") !== "");
		child.kill("SIGTERM");
		expect(await ended).toBe(143);
		expect(git(other, "worktree", "list").split("\n")).toHaveLength(1);
		expect((await readdir(join(other, "tmp"))).filter((name) => name.startsWith("banda-"))).toEqual([]);
		const worker = Number(readFileSync(there, "utf8"));
		await until(() => {
			try {
				process.kill(worker, 0);
				return false;
			} catch {
				return true;
			}
		});
	});
});

describe("the prove job", () => {
	it("is owed by a fix to what banda ships, and by nothing else", () => {
		for (const title of ["fix: a", "fix(web): a", "fix!: a", "fix(web)!: a"])
			expect(owesProof(title, ["src/a.ts"])).toBe(true);
		for (const title of ["feat: a", "fixes: a", "fix a", "test: fix: a"])
			expect(owesProof(title, ["src/a.ts"])).toBe(false);
		for (const file of ["web/src/a.tsx", "proxy/a.py", "desktop/src/a.ts", "mobile/a.json"])
			expect(owesProof("fix: a", ["README.md", file])).toBe(true);
		for (const file of ["web/src/a.test.ts", "test/a.ts", "scripts/a.ts", "README.md", "desktop/README.md"])
			expect(owesProof("fix: a", [file])).toBe(false);
	});

	it("takes a reason from the description, and no empty one", () => {
		expect(excuse("Words.\r\n\r\nNot proven: a race, seen in the log\r\nMore.")).toBe("a race, seen in the log");
		expect(excuse("- **Not proven:** only a phone shows it")).toBe("only a phone shows it");
		for (const none of [
			"",
			"Not proven:",
			"Not proven:   \nthe next line",
			"Not proven: ...",
			"Not proven: <why, and how you saw the bug and its fix>",
			"<!-- Not proven: a template's hint -->",
			"It is not proven: yet",
		])
			expect(excuse(none)).toBeUndefined();
	});

	it("lets a reason stand for a missing proof, never for a test that fails on the branch", () => {
		const verdict = (says: "proven" | "passes there" | "cannot tell" | "fails here") => ({ file: "a", says, why: "" });
		const passed = (reason: string | undefined, left: string[], ...verdicts: ReturnType<typeof verdict>[]) =>
			settle({ verdicts, left }, reason).passed;
		for (const verdicts of [[], [verdict("passes there")], [verdict("cannot tell")]]) {
			expect(passed(undefined, [], ...verdicts)).toBe(false);
			expect(passed("a race", [], ...verdicts)).toBe(true);
			expect(passed(undefined, ["a.faults.test.ts"], ...verdicts)).toBe(true);
		}
		expect(passed(undefined, [], verdict("proven"), verdict("cannot tell"))).toBe(true);
		expect(passed("a race", ["a.faults.test.ts"], verdict("proven"), verdict("fails here"))).toBe(false);
	});

	it("reads the description as it is when it runs, on the merge of the pull request", async () => {
		const dir = await product();
		await write(dir, { "src/sum.ts": AFTER["src/sum.ts"], "test/blind.test.ts": PLANTED["test/blind.test.ts"]!.text });
		git(dir, "add", "-A");
		git(dir, "commit", "-qm", "fix");
		git(dir, "checkout", "-q", "main");
		git(dir, "merge", "-q", "--no-ff", "-m", "merge", "fix");
		let body: string | null = null;
		const asked: (string | undefined)[] = [];
		const github = createServer((request, response) => {
			asked.push(request.url, request.headers.authorization);
			response.end(JSON.stringify({ body }));
		});
		await new Promise<void>((done) => github.listen(0, "127.0.0.1", done));
		const event = join(dir, "tmp", "event.json");
		await writeFile(
			event,
			JSON.stringify({ pull_request: { number: 7, title: "fix: sums" }, repository: { full_name: "o/r" } }),
		);
		const env = {
			GITHUB_API_URL: `http://127.0.0.1:${(github.address() as AddressInfo).port}`,
			GITHUB_EVENT_PATH: event,
			GITHUB_TOKEN: "t",
			GITHUB_STEP_SUMMARY: "",
		};
		try {
			const red = await run(dir, "prove-ci.ts", [], env);
			expect(red.code).toBe(1);
			expect(red.stdout).toContain("test/blind.test.ts: passes without the fix too");
			body = "Not proven: a race no test can hold open";
			const green = await run(dir, "prove-ci.ts", [], env);
			expect(green.code).toBe(0);
			expect(green.stdout).toContain("the pull request says why: a race no test can hold open");
			expect(asked).toEqual(["/repos/o/r/pulls/7", "Bearer t", "/repos/o/r/pulls/7", "Bearer t"]);
		} finally {
			await new Promise((done) => github.close(done));
		}
	});
});
