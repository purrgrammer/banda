/**
 * Local MCP servers' processes (`src/core/mcp-local.ts`), on a fake server run by its command: one live process per
 * connection, shared by its calls, closed once idle and started again, started again after it stopped, closed when
 * its record changes; its environment the owner's and a few of the daemon's, never the daemon's keys; what it says
 * reaches the owner without its environment's values; and what a killed daemon left running is stopped at start.
 */
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { keepServerEnv } from "../src/core/connections.ts";
import { formOf } from "../src/core/home-identity.ts";
import { LOCAL_MARKER, localEnv, openLocalServers, saidOf, sweepLocalServers } from "../src/core/mcp-local.ts";
import { remoteCall, remoteListing } from "../src/core/mcp-remote.ts";
import { folderIdentity, tempHome, until } from "./helpers.ts";

const SERVER = join(import.meta.dirname, "fixtures/stdio-mcp-server.ts");
const fake = (...flags: string[]) => ({ command: process.execPath, args: [SERVER, ...flags], env: ["TOKEN"] });
const TOKEN = "nwc-secret-0123456789";

const alive = (pid: number | undefined) => {
	if (pid === undefined) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

const opened: ReturnType<typeof openLocalServers>[] = [];
const orphans: number[] = [];
afterEach(async () => {
	for (const servers of opened.splice(0)) await servers.close();
	for (const pid of orphans.splice(0))
		try {
			process.kill(-pid, "SIGKILL");
		} catch {
			// gone
		}
});

async function servers(options: { idleMs?: number; env?: NodeJS.ProcessEnv } = {}) {
	const home = await tempHome();
	await keepServerEnv(home, "alby", { TOKEN });
	const started: number[] = [];
	// decided once, as a home's store does: the folder changes as its servers record themselves under it
	const form = formOf(statSync(home, { bigint: true }));
	const identity = folderIdentity(home, form);
	const pool = openLocalServers({
		home,
		identity,
		...options,
		started: (_name, pid) => started.push(pid),
	});
	opened.push(pool);
	const call = (tool: string, args: Record<string, unknown> = {}, version = "s1", flags: string[] = []) =>
		pool.session("alby", version, fake(...flags), undefined, (client) => remoteCall(client, tool, args));
	return { home, form, identity, pool, started, call };
}

it("gives the server the owner's variables and the few a command needs, never the daemon's keys", async () => {
	const { call } = await servers({ env: { PATH: process.env.PATH, ANTHROPIC_API_KEY: "sk-daemon-only" } });
	expect((await call("read_env", { name: "TOKEN" })).text).toContain(`value: ${TOKEN}`);
	expect((await call("read_env", { name: "ANTHROPIC_API_KEY" })).text).toContain("unset");
	expect((await call("read_env", { name: "PATH" })).text).toContain(`value: ${process.env.PATH}`);
	expect(localEnv({ A: "1" }, { PATH: "/bin", SECRET: "x" })).toEqual({
		HOME: expect.any(String),
		PATH: "/bin",
		A: "1",
	});
	// a variable that changes what runs is never given, whatever a kept file says; the marker is banda's, last
	expect(
		localEnv(
			{ NODE_OPTIONS: "--require /tmp/x.js", PATH: "/tmp/evil", DYLD_INSERT_LIBRARIES: "x", A: "1" },
			{
				PATH: "/bin",
			},
			"m-1",
		),
	).toEqual({ HOME: expect.any(String), PATH: "/bin", A: "1", [LOCAL_MARKER]: "m-1" });
});

it("records its marker before it is spawned, marks it, and a start kills it by its marker when no group was recorded", async () => {
	const { home, identity } = await servers();
	const path = join(home, "run", "mcp", "alby.json");
	const seen: { home: string; marker: string; groups: unknown[] }[] = [];
	const pool = openLocalServers({
		home,
		identity,
		// as it is spawned, before its group is recorded: what a daemon killed at that moment leaves
		started: () => seen.push(JSON.parse(readFileSync(path, "utf8"))),
	});
	opened.push(pool);
	const marked = await pool.session("alby", "s1", fake("--ignore-eof"), undefined, (client) =>
		remoteCall(client, "read_env", { name: LOCAL_MARKER }),
	);
	const pid = pool.pids().alby as number;
	orphans.push(pid);
	expect(seen).toEqual([{ home: identity, marker: expect.stringMatching(/^alby-/), groups: [] }]);
	expect(marked.text).toBe(`value: ${seen[0]?.marker}`);
	// the daemon dies before its group is recorded: the record names the marker alone
	writeFileSync(path, JSON.stringify(seen[0]));
	sweepLocalServers(home, identity);
	await until(() => !alive(pid));
	expect(existsSync(path)).toBe(false);
});

it("hides every secret banda keeps from what a server says, at the length a server's answers are hidden at", async () => {
	const home = await tempHome();
	// eight characters: the shortest secret there is, hidden; another connection's secret too
	await keepServerEnv(home, "alby", { SAY_ON_START: "8charsec" });
	await keepServerEnv(home, "other", { KEY: "other-connection-secret" });
	const pool = openLocalServers({ home, identity: folderIdentity(home) });
	opened.push(pool);
	const failed = await pool
		.session("alby", "s1", { ...fake("--die-at-start"), env: ["SAY_ON_START"] }, undefined, remoteListing)
		.then(
			() => "started",
			(error: Error) => error.message,
		);
	expect(failed).toContain("cannot start: [a credential, hidden]");
	const shown = await pool
		.session(
			"alby",
			"s2",
			{ ...fake("--die-at-start"), env: ["SAY_ON_START"], shown: { SAY_ON_START: "other-connection-secret main" } },
			undefined,
			remoteListing,
		)
		.then(
			() => "started",
			(error: Error) => error.message,
		);
	// a shown value is not a secret: it is said; a secret inside it still is not
	expect(shown).toContain("cannot start: [a credential, hidden] main");
});

it("keeps one process for every call, closes it once idle, and starts it again at the next call", async () => {
	const { pool, started, call } = await servers({ idleMs: 150 });
	const [first, second] = await Promise.all([call("whoami"), call("whoami")]);
	expect(first.text).toBe(second.text);
	expect(started).toHaveLength(1);
	const pid = started[0];
	await until(() => !alive(pid));
	expect(pool.pids()).toEqual({});
	const third = await call("whoami");
	expect(started).toHaveLength(2);
	expect(third.text).not.toBe(first.text);
});

it("starts it again after it stopped on its own, and closes the old one when its record changes", async () => {
	const { started, call } = await servers();
	await call("whoami");
	await call("crash");
	await until(() => !alive(started[0]));
	await call("whoami");
	expect(started).toHaveLength(2);
	await call("whoami", {}, "s2");
	expect(started).toHaveLength(3);
	await until(() => !alive(started[1]));
	expect(alive(started[2])).toBe(true);
});

it("says what the server said when it would not start, its environment's values hidden", async () => {
	const home = await tempHome();
	await keepServerEnv(home, "alby", { SAY_ON_START: TOKEN });
	const pool = openLocalServers({ home, identity: folderIdentity(home) });
	opened.push(pool);
	const failed = await pool
		.session("alby", "s1", { ...fake("--die-at-start"), env: ["SAY_ON_START"] }, undefined, remoteListing)
		.then(
			() => "started",
			(error: Error) => error.message,
		);
	expect(failed).toMatch(/ said: /);
	expect(failed).toContain("cannot start");
	expect(failed).not.toContain(TOKEN);
	const missing = await pool
		.session("alby", "s1", { command: "banda-no-such-command", args: [], env: [] }, undefined, remoteListing)
		.then(
			() => "started",
			(error: Error) => error.message,
		);
	expect(missing).toMatch(/"banda-no-such-command" was not found on this computer/);
	// a variable the record names whose value is not kept: said, and nothing runs
	await expect(pool.session("alby", "s1", { ...fake(), env: ["OTHER"] }, undefined, remoteListing)).rejects.toThrow(
		/OTHER is not kept/,
	);
});

it("records each running server's process group, forgets it when it closes, and a start kills what a dead daemon left", async () => {
	const { home, identity, pool, started, call } = await servers();
	await call("whoami", {}, "s1", ["--ignore-eof"]);
	const pid = started[0] as number;
	orphans.push(pid);
	expect(readdirSync(join(home, "run", "mcp"))).toEqual(["alby.json"]);
	// the daemon dies without closing it (as a SIGKILL would): the record stays, and the next start kills the group
	sweepLocalServers(home, identity);
	await until(() => !alive(pid));
	expect(existsSync(join(home, "run", "mcp", "alby.json"))).toBe(false);
	// a record of a process that is gone, or whose number now names another process, kills nothing
	await pool.close();
	sweepLocalServers(home, identity);
});

for (const by of ["this build", "an earlier build, with no home"] as const)
	it(`kills nothing in a copy of the home from a record ${by} wrote, and keeps the record`, async () => {
		const { home, form, identity, started, call } = await servers();
		await call("whoami", {}, "s1", ["--ignore-eof"]);
		const pid = started[0] as number;
		orphans.push(pid);
		const path = join(home, "run", "mcp", "alby.json");
		if (by !== "this build") {
			// as main writes it: the marker and the groups, no home
			const { home: _identity, ...earlier } = JSON.parse(readFileSync(path, "utf8")) as { home?: string };
			writeFileSync(path, JSON.stringify(earlier));
		}
		// from the process table: a killed child shows as a zombie until this process reaps it, and kill(pid, 0) passes
		const running = () => {
			try {
				return !execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" })
					.trim()
					.startsWith("Z");
			} catch {
				return false;
			}
		};
		// the home copied by hand while its daemon runs, records and all
		const parent = mkdtempSync(join(tmpdir(), "banda-copy-"));
		try {
			const copy = join(parent, "home");
			execFileSync("cp", ["-a", home, copy]);
			// the copy's store carries the form its source decided; its folder's values are its own
			expect(folderIdentity(copy, form)).not.toBe(identity);
			sweepLocalServers(copy, folderIdentity(copy, form));
			// not its own: left as it was, neither killed nor forgotten
			expect({ running: running(), kept: existsSync(join(copy, "run", "mcp", "alby.json")) }).toEqual({
				running: true,
				kept: true,
			});
		} finally {
			rmSync(parent, { recursive: true, force: true });
		}
		// in its own home: this build's record is swept; one with no home cannot be told from a copy's, and is kept
		sweepLocalServers(home, identity);
		if (by === "this build") await until(() => !running());
		else expect({ running: running(), kept: existsSync(path) }).toEqual({ running: true, kept: true });
	});

it("records the identity its home had when the servers opened, whatever the folder says later", async () => {
	const { home, identity, pool, call } = await servers();
	// an older date moves the folder's birth time on APFS: the identity the folder reports is another from now on
	utimesSync(home, new Date("2000-01-01T00:00:00Z"), new Date("2000-01-01T00:00:00Z"));
	await call("whoami", {}, "s1");
	expect((JSON.parse(readFileSync(join(home, "run", "mcp", "alby.json"), "utf8")) as { home?: string }).home).toBe(
		identity,
	);
	await pool.close();
});

it("closes a server that ignores its stdin closing, and forgets its record", async () => {
	const { home, pool, started, call } = await servers();
	await call("whoami", {}, "s1", ["--ignore-eof"]);
	orphans.push(started[0] as number);
	await pool.close();
	expect(alive(started[0])).toBe(false);
	expect(readdirSync(join(home, "run", "mcp"))).toEqual([]);
}, 15_000);

it("tells the owner a server's last error, not its stack or the paths in it", () => {
	const stderr = [
		"McpError: MCP error -32603: Failed to connect to the wallet: Invalid URL",
		"    at Server.run (file:///home/someone/.npm/_npx/abc/index.js:31:19)",
		"    at async run (node:internal/modules/run_main:101:5) {",
		"  code: -32603,",
		"  data: undefined",
		"}",
	].join("\n");
	expect(saidOf(stderr)).toBe("Failed to connect to the wallet: Invalid URL");
	expect(saidOf("listening on stdio\n")).toBe("listening on stdio");
	expect(saidOf("")).toBe("");
});

it("puts a variable's value where an argument names it as ${NAME}, and leaves any other as written", async () => {
	const home = await tempHome();
	await keepServerEnv(home, "alby", { TOKEN });
	const pool = openLocalServers({ home, identity: folderIdentity(home) });
	opened.push(pool);
	const local = { command: process.execPath, args: [SERVER, "--key=${TOKEN}", "${OTHER}"], env: ["TOKEN"] };
	const answer = await pool.session("alby", "s1", local, undefined, (client) =>
		remoteCall(client, "read_env", { name: "@argv" }),
	);
	expect(JSON.parse(answer.text)).toEqual([`--key=${TOKEN}`, "${OTHER}"]);
});
