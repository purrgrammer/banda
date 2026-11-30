/**
 * Local MCP servers' processes (`src/core/mcp-local.ts`), on a fake server run by its command: one live process per
 * connection, shared by its calls, closed once idle and started again, started again after it stopped, closed when
 * its record changes; its environment the owner's and a few of the daemon's, never the daemon's keys; what it says
 * reaches the owner without its environment's values; and what a killed daemon left running is stopped at start.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { keepServerEnv } from "../src/core/connections.ts";
import { localEnv, openLocalServers, saidOf, sweepLocalServers } from "../src/core/mcp-local.ts";
import { remoteCall, remoteListing } from "../src/core/mcp-remote.ts";
import { tempHome, until } from "./helpers.ts";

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
	const pool = openLocalServers({ home, ...options, started: (_name, pid) => started.push(pid) });
	opened.push(pool);
	const call = (tool: string, args: Record<string, unknown> = {}, version = "s1", flags: string[] = []) =>
		pool.session("alby", version, fake(...flags), undefined, (client) => remoteCall(client, tool, args));
	return { home, pool, started, call };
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
	const pool = openLocalServers({ home });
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
	const { home, pool, started, call } = await servers();
	await call("whoami", {}, "s1", ["--ignore-eof"]);
	const pid = started[0] as number;
	orphans.push(pid);
	expect(readdirSync(join(home, "run", "mcp"))).toEqual(["alby.json"]);
	// the daemon dies without closing it (as a SIGKILL would): the record stays, and the next start kills the group
	sweepLocalServers(home);
	await until(() => !alive(pid));
	expect(existsSync(join(home, "run", "mcp", "alby.json"))).toBe(false);
	// a record of a process that is gone, or whose number now names another process, kills nothing
	await pool.close();
	sweepLocalServers(home);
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
	const pool = openLocalServers({ home });
	opened.push(pool);
	const local = { command: process.execPath, args: [SERVER, "--key=${TOKEN}", "${OTHER}"], env: ["TOKEN"] };
	const answer = await pool.session("alby", "s1", local, undefined, (client) =>
		remoteCall(client, "read_env", { name: "@argv" }),
	);
	expect(JSON.parse(answer.text)).toEqual([`--key=${TOKEN}`, "${OTHER}"]);
});
