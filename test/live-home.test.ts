import { execFile, spawn } from "node:child_process";
import { cp, mkdir, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { checkoutPort, homeNamed, isCheckout, LIVE_HOME_REFUSED, portTaken } from "../src/cli/checkout.ts";
import { tempHome, until } from "./helpers.ts";

/** An account of its own, so a guard that fails opens a folder of this test and never the owner's home. */
async function account(env: Record<string, string> = {}): Promise<{ dir: string; env: NodeJS.ProcessEnv }> {
	const dir = await realpath(await tempHome());
	const { BANDA_HOME: _home, BANDA_BOX: _box, ...inherited } = process.env;
	return { dir, env: { ...inherited, HOME: dir, USERPROFILE: dir, ...env } };
}

type Ran = { code: number; stdout: string; stderr: string };
/** Killed if it does not end by itself: a `serve` a broken guard let through would go on past its test. */
const cli = (entry: string, args: string[], env: NodeJS.ProcessEnv): Promise<Ran> =>
	promisify(execFile)(process.execPath, [entry, ...args], { env, timeout: 20_000, killSignal: "SIGKILL" }).then(
		({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
		(error: Ran) => error,
	);

/** The CLI as an installed release lays it out: its build under `dist`, beside what it reads, with no source. */
async function installed(root: string): Promise<string> {
	await mkdir(root, { recursive: true });
	await cp("src", join(root, "dist"), { recursive: true });
	for (const name of ["package.json", "shipped"]) await cp(name, join(root, name), { recursive: true });
	await symlink(join(process.cwd(), "node_modules"), join(root, "node_modules"));
	return join(root, "dist", "cli", "index.ts");
}

describe("a source checkout and the owner's home", () => {
	// `serve` takes a port of the system's and no box, so one a broken guard lets through meets no banda in use, nor Docker
	it.each([
		["serve", "--port", "0", "--box", "host"],
		["status"],
		["say", "hi"],
		["approve", "x"],
		["providers"],
		["backup"],
		["restore", "--finish"],
	])("refuses %s when no home was named, and creates nothing", async (...args) => {
		const { dir, env } = await account({ BANDA_HOME: "" });
		expect(await cli("src/cli/index.ts", args, env)).toMatchObject({ code: 1, stderr: `${LIVE_HOME_REFUSED}\n` });
		expect(await readdir(dir)).toEqual([]);
	});

	it("prints its help with no home named", async () => {
		const { env } = await account();
		for (const args of [[], ["--help"], ["serve", "--help"]])
			expect(await cli("src/cli/index.ts", args, env)).toMatchObject({ code: 0 });
	});

	it("takes a home that was named, the owner's included", async () => {
		const { dir, env } = await account();
		const live = join(dir, ".banda");
		const said = `banda: no banda daemon runs on ${live}\n`;
		expect((await cli("src/cli/index.ts", ["status", "--home", live], env)).stderr).toBe(said);
		expect((await cli("src/cli/index.ts", ["status"], { ...env, BANDA_HOME: live })).stderr).toBe(said);
	});

	it("leaves an installed release alone, even one unpacked inside a checkout", async () => {
		const { dir, env } = await account();
		const checkout = join(dir, "checkout");
		// the CLI archive and the desktop bundle both hold `banda/app`; npm puts the package under node_modules
		const app = await installed(join(checkout, "release", "banda", "app"));
		await mkdir(join(checkout, "src", "cli"), { recursive: true });
		await writeFile(join(checkout, "src", "cli", "index.ts"), "");
		await writeFile(join(checkout, ".git"), "gitdir: elsewhere\n");
		expect(isCheckout(checkout)).toBe(true);
		const said = `banda: no banda daemon runs on ${join(dir, ".banda")}\n`;
		expect((await cli(app, ["status"], env)).stderr).toBe(said);
		// the same files with a checkout's two marks around them are refused: the marks decide, nothing else
		const root = join(checkout, "release", "banda", "app");
		await mkdir(join(root, ".git"));
		expect((await cli(app, ["status"], env)).stderr).toBe(said);
		await mkdir(join(root, "src", "cli"), { recursive: true });
		await writeFile(join(root, "src", "cli", "index.ts"), "");
		expect((await cli(app, ["status"], env)).stderr).toBe(`${LIVE_HOME_REFUSED}\n`);
		await rm(join(root, ".git"), { recursive: true });
		expect((await cli(app, ["status"], env)).stderr).toBe(said);
	});

	it("reads an empty name as none", () => {
		expect([homeNamed(undefined, undefined), homeNamed(undefined, ""), homeNamed("", "/h")]).toEqual([
			false,
			false,
			false,
		]);
		expect([homeNamed("/h", undefined), homeNamed(undefined, "/h")]).toEqual([true, true]);
	});
});

describe("the port a source checkout serves on", () => {
	it("is a free one for a throwaway home, and banda's own only for the owner's", async () => {
		const { dir, env } = await account();
		const live = join(process.env.HOME ?? "", ".banda");
		expect([checkoutPort(dir), checkoutPort(live)]).toEqual([0, undefined]);
		const child = spawn(process.execPath, ["src/cli/index.ts", "serve", "--box", "host"], {
			env: { ...env, BANDA_HOME: join(dir, "throwaway") },
			stdio: ["ignore", "ignore", "pipe"],
		});
		const exited = new Promise((done) => child.once("exit", done));
		try {
			let err = "";
			child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
			await until(() => /web: http:\/\/\S+:(\d+)/.test(err));
			expect(/web: http:\/\/\S+:(\d+)/.exec(err)![1]).not.toBe("7787");
		} finally {
			child.kill("SIGTERM");
			await exited;
		}
	});

	it("says so in plain words when the one asked for is taken", async () => {
		const { dir, env } = await account();
		const holder = createServer();
		await new Promise<void>((done) => holder.listen(0, "127.0.0.1", done));
		try {
			const { port } = holder.address() as { port: number };
			const home = join(dir, "throwaway");
			const ran = await cli("src/cli/index.ts", ["serve", "--box", "host", "--port", `${port}`, "--home", home], env);
			expect(ran.code).toBe(1);
			expect(ran.stderr).toContain(`banda: Port ${port} is taken. Leave out --port to get a free one.\n`);
		} finally {
			await new Promise((done) => holder.close(done));
		}
		expect(portTaken(7787, true)).toBe(
			"Port 7787 is taken, probably by the banda you use. Leave out --port to get a free one.",
		);
	});
});
