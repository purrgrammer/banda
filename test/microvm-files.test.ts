/**
 * Where the computer's runtime keeps its files (src/box/microvm.ts `openRuntime`, `linked`): in the home's
 * `cache/computer/msb`, out of reach of the system's cleaners, with only a short link to them in the temporary folder,
 * because the runtime binds its sockets below `MSB_HOME` and a socket's path holds 104 bytes on a Mac. A temp home and a
 * fake runtime that writes down the `MSB_HOME` it was given; the link it makes is the temp home's own, removed after.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readlink, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { homeComputers, launchMicrovm } from "../src/box/microvm.ts";
import * as assets from "../src/box/microvm-assets.ts";
import { until } from "./helpers.ts";

vi.mock("node:fs/promises", async (original) => {
	const files = await original<typeof import("node:fs/promises")>();
	return {
		...files,
		access: (path: Parameters<typeof files.access>[0], mode?: number) =>
			path === "/dev/kvm" ? Promise.resolve() : files.access(path, mode),
	};
});

const temporary = process.platform === "darwin" ? "/private/tmp" : "/tmp";
const linkOf = (home: string) =>
	join(
		temporary,
		`banda-msb-${process.getuid?.() ?? 0}-${createHash("sha256").update(home).digest("hex").slice(0, 16)}`,
	);
const cleanup: string[] = [];
let home: string;
let files: string;
let link: string;
let asked: string;
let msb: string;

beforeEach(async () => {
	home = await realpath(await mkdtemp(join(tmpdir(), "banda-microvm-files-")));
	const bundle = await realpath(await mkdtemp(join(tmpdir(), "banda-microvm-files-bundle-")));
	files = join(home, "cache", "computer", "msb");
	link = linkOf(home);
	cleanup.push(home, bundle, link);
	asked = join(bundle, "asked");
	// the runtime, faked: it writes down each command with its MSB_HOME (beside itself, and in MSB_HOME), lists and
	// removes the machines of an earlier version's folder's `machines.json`, refuses to read one marked `unreadable`,
	// and as `machine` runs on, as a machine's process does
	msb = join(bundle, "msb");
	await writeFile(
		msb,
		`#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs");
const home = process.env.MSB_HOME;
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(join(bundle, "asked"))}, home + " " + args.join(" ") + "\\n");
if (args[0] === "machine") setInterval(() => {}, 1000);
else {
  appendFileSync(home + "/asked", args.join(" ") + "\\n");
  const machines = existsSync(home + "/machines.json") ? JSON.parse(readFileSync(home + "/machines.json", "utf8")) : [];
  if (existsSync(home + "/unreadable")) { process.stderr.write("database disk image is malformed"); process.exit(1); }
  if (args[0] === "list") process.stdout.write(JSON.stringify(machines.map((name) => ({ name, status: "Running" }))));
  if (args[0] === "inspect") {
    if (!machines.includes(args[1])) { process.stderr.write("sandbox not found: " + args[1]); process.exit(1); }
    process.stdout.write(JSON.stringify({ name: args[1], status: "Running", config: { labels: { "banda.home": ${JSON.stringify(home)}, "banda.runtime": "microvm" }, manifest_digest: "x", network: { ports: [] } } }));
  }
  if (args[0] === "remove") writeFileSync(home + "/machines.json", JSON.stringify(machines.filter((name) => name !== args.at(-1))));
}
`,
		{ mode: 0o700 },
	);
	const archive = join(bundle, "image.tar");
	await writeFile(archive, "");
	vi.spyOn(assets, "installedMicrovmAssets").mockResolvedValue({
		root: bundle,
		msb,
		firmware: archive,
		target: "linux-x64",
		box: { archive, ref: "banda-box:000000000000", digest: "sha256:box" },
		proxy: { archive, ref: "banda-proxy:000000000000", digest: "sha256:proxy" },
	} as unknown as assets.MicrovmAssets);
});
afterEach(async () => {
	vi.restoreAllMocks();
	for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true });
});

describe("the computer runtime's files", () => {
	it("live in the home, with only a short link to them in the temporary folder", async () => {
		await (await homeComputers(home)).list();
		expect((await lstat(link)).isSymbolicLink()).toBe(true);
		expect(await readlink(link)).toBe(files);
		expect((await stat(files)).mode & 0o777).toBe(0o700);
		// the runtime was given the link, and what it wrote there is in the home
		expect(await readFile(asked, "utf8")).toBe(`${link} list --format json\n`);
		expect(await readFile(join(files, "asked"), "utf8")).toBe("list --format json\n");
		// the runtime's deepest socket is 52 bytes below MSB_HOME, and a Mac's socket path holds 103
		expect(link.length + 52).toBeLessThanOrEqual(103);
	});

	it("make a link the temporary folder lost again before the next runtime command", async () => {
		const computers = await homeComputers(home);
		await rm(link);
		await computers.list();
		expect(await readlink(link)).toBe(files);
		expect(await readFile(asked, "utf8")).toBe(`${link} list --format json\n`);
		expect(await readFile(join(files, "asked"), "utf8")).toBe("list --format json\n");
	});

	it("refuse a link to other files, and run nothing through it", async () => {
		const computers = await homeComputers(home);
		const other = join(home, "other");
		await mkdir(other, { mode: 0o700 });
		await rm(link);
		await symlink(other, link);
		await expect(computers.list()).rejects.toThrow("must be your own link to its files");
		await expect(lstat(join(other, "asked"))).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("never make a home that is gone again through its link", async () => {
		const computers = await homeComputers(home);
		await rm(home, { recursive: true, force: true });
		await expect(computers.list()).rejects.toThrow("runtime files are missing");
		await rm(link);
		await expect(computers.list()).rejects.toThrow("runtime files are missing");
		await expect(lstat(home)).rejects.toMatchObject({ code: "ENOENT" });
		await expect(lstat(link)).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("go with the link when every computer of the home is removed", async () => {
		await (await homeComputers(home)).removeAll();
		await expect(lstat(link)).rejects.toMatchObject({ code: "ENOENT" });
		await expect(lstat(files)).rejects.toMatchObject({ code: "ENOENT" });
		expect((await lstat(join(home, "cache", "computer"))).isDirectory()).toBe(true);
	});
});

describe("an earlier version's runtime folder in /tmp", () => {
	const vm = (suffix: string) =>
		`banda-microvm-${createHash("sha256").update(home).digest("hex").slice(0, 10)}-0123456789ab${suffix}`;
	/** The folder an earlier version kept under the link's name, with what it says runs from it. */
	async function earlier(machines: string[], { unreadable = false } = {}) {
		await mkdir(link, { mode: 0o700 });
		await writeFile(join(link, "home.json"), JSON.stringify({ home }));
		await mkdir(join(link, "db"), { mode: 0o700 });
		await writeFile(join(link, "db", "msb.db"), "the database");
		await writeFile(join(link, "machines.json"), JSON.stringify(machines));
		if (unreadable) await writeFile(join(link, "unreadable"), "");
	}

	it("is retired when the computer is opened: its machines removed through it, then it, and the link made", async () => {
		await earlier([vm(""), vm("-proxy")]);
		await (await homeComputers(home)).list();
		expect(await readFile(asked, "utf8")).toBe(
			[
				`${link} list --format json`,
				`${link} list --format json`,
				`${link} inspect ${vm("")} --format json`,
				`${link} inspect ${vm("-proxy")} --format json`,
				`${link} inspect ${vm("")} --format json`,
				`${link} remove --force ${vm("")}`,
				`${link} inspect ${vm("-proxy")} --format json`,
				`${link} remove --force ${vm("-proxy")}`,
				`${link} list --format json`,
				"",
			].join("\n"),
		);
		// the folder went, the link to the home's files is in its place, and the runtime now writes in the home
		expect(await readlink(link)).toBe(files);
		await expect(lstat(join(files, "db", "msb.db"))).rejects.toMatchObject({ code: "ENOENT" });
		expect(await readFile(join(files, "asked"), "utf8")).toBe("list --format json\n");
	});

	it("is retired when the runtime can no longer read it: its machines stopped by their MSB_HOME, then it", async () => {
		await earlier([vm("")], { unreadable: true });
		const machine = spawn(msb, ["machine", "--name", vm(""), "--sandbox-id", "1"], {
			stdio: "ignore",
			env: { ...process.env, MSB_HOME: link },
		});
		const exited = new Promise((done) => machine.once("exit", (_, signal) => done(signal)));
		// a shell that only names the folder is not one of its machines
		const bystander = spawn("/bin/sh", ["-c", `sleep 30 # MSB_HOME=${link}`], { stdio: "ignore" });
		// whatever ends the test, a timeout included, ends both
		onTestFinished(() => {
			machine.kill("SIGKILL");
			bystander.kill("SIGKILL");
		});
		await until(async () => (await readFile(asked, "utf8").catch(() => "")).includes("machine"));
		await (await homeComputers(home)).list();
		expect(await exited).toBe("SIGKILL");
		expect(bystander.exitCode).toBeNull();
		expect(await readlink(link)).toBe(files);
	});

	it("is left as it is by a command in a machine it started, which runs from it", async () => {
		await earlier([vm("")]);
		await expect(launchMicrovm(["env", home, vm(""), "serve", "--token", "0".repeat(32)])).rejects.toThrow();
		expect((await lstat(link)).isDirectory()).toBe(true);
		expect(await readFile(join(link, "db", "msb.db"), "utf8")).toBe("the database");
		expect(await readFile(asked, "utf8")).toBe(`${link} inspect ${vm("")} --format json\n`);
	});
});
