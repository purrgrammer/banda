/**
 * Where the computer's runtime keeps its files (src/box/microvm.ts `openRuntime`, `linked`): in the home's
 * `cache/computer/msb`, out of reach of the system's cleaners, with only a short link to them in the temporary folder,
 * because the runtime binds its sockets below `MSB_HOME` and a socket's path holds 104 bytes on a Mac. A temp home and a
 * fake runtime that writes down the `MSB_HOME` it was given; the link it makes is the temp home's own, removed after.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmod,
	lstat,
	mkdir,
	mkdtemp,
	readFile,
	readlink,
	realpath,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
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
let bundle: string;
const streamed = "banda-microvm-0123456789-0123456789ab";

beforeEach(async () => {
	home = await realpath(await mkdtemp(join(tmpdir(), "banda-microvm-files-")));
	bundle = await realpath(await mkdtemp(join(tmpdir(), "banda-microvm-files-bundle-")));
	files = join(home, "cache", "computer", "msb");
	link = linkOf(home);
	cleanup.push(home, bundle, link);
	asked = join(bundle, "asked");
	// the runtime, faked: it writes down each command with its MSB_HOME (beside itself, and in MSB_HOME), lists and
	// removes the machines of an earlier version's folder's `machines.json`, refuses to read one marked `unreadable`
	// and to remove the machines of one marked `stuck`, and as `machine` runs on, as a machine's process does
	msb = join(bundle, "msb");
	await writeFile(
		msb,
		`#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs");
const home = process.env.MSB_HOME;
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(join(bundle, "asked"))}, home + " " + args.join(" ") + "\\n");
// a machine runs on, but never past a minute: one a killed test run left behind ends by itself
if (args[0] === "machine") setTimeout(() => process.exit(0), 60_000);
else {
  appendFileSync(home + "/asked", args.join(" ") + "\\n");
  const machines = existsSync(home + "/machines.json") ? JSON.parse(readFileSync(home + "/machines.json", "utf8")) : [];
  if (existsSync(home + "/unreadable")) { process.stderr.write("database disk image is malformed"); process.exit(1); }
  // the cleaner took the runtime's locks: it lists its machines, and will not remove them (msb 0.7.14's words)
  if (existsSync(home + "/stuck") && args[0] === "remove") { process.stderr.write("error: sandbox still running: cannot remove sandbox '" + args.at(-1) + "': still running"); process.exit(1); }
  if (args[0] === "list") process.stdout.write(JSON.stringify(machines.map((name) => ({ name, status: "Running" }))));
  if (args[0] === "inspect") {
    if (!machines.includes(args[1])) { process.stderr.write("sandbox not found: " + args[1]); process.exit(1); }
    // a runtime marked foreign says its machines are another home's
    const owner = existsSync(home + "/foreign") ? "/elsewhere" : ${JSON.stringify(home)};
    process.stdout.write(JSON.stringify({ name: args[1], status: "Running", config: { labels: { "banda.home": owner, "banda.runtime": "microvm" }, manifest_digest: "x", network: { ports: [] } } }));
  }
  // the link went just after this answer (a cleaner, a restart): the next command finds none
  if (args[0] === "inspect" && existsSync(${JSON.stringify(join(bundle, "drop-link"))})) require("node:fs").unlinkSync(home);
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

	it.skipIf(process.platform !== "darwin")(
		"are left out of Time Machine with the rest of the home's cache",
		async () => {
			await (await homeComputers(home)).list();
			// the mark itself on the folder: a temp home is already left out with the system's temporary folders
			const mark = execFileSync(
				"/usr/bin/xattr",
				["-p", "com.apple.metadata:com_apple_backup_excludeItem", join(home, "cache")],
				{ encoding: "utf8" },
			);
			expect(mark).toContain("com.apple.backupd");
		},
	);

	it("make a link the temporary folder lost again before the next runtime command", async () => {
		const computers = await homeComputers(home);
		await rm(link);
		await computers.list();
		expect(await readlink(link)).toBe(files);
		expect(await readFile(asked, "utf8")).toBe(`${link} list --format json\n`);
		expect(await readFile(join(files, "asked"), "utf8")).toBe("list --format json\n");
	});

	it("make a link that went between two commands again before a stream to a machine starts", async () => {
		const computers = await homeComputers(home);
		await writeFile(join(files, "machines.json"), JSON.stringify([streamed]));
		await writeFile(join(bundle, "drop-link"), "");
		const child = await computers.stream(streamed, ["/bin/true"]);
		await new Promise((done) => child.once("close", done));
		// without the check, the runtime would have started where the link was missing, and made a folder there
		expect(await readlink(link)).toBe(files);
		expect(await readFile(join(files, "asked"), "utf8")).toBe(
			`inspect ${streamed} --format json\nexec --require-running --stream --user 1000:1000 ${streamed} -- /bin/true\n`,
		);
	});

	it("refuse a machine that says it is another home's, as taken", async () => {
		const computers = await homeComputers(home);
		await writeFile(join(files, "machines.json"), JSON.stringify([streamed]));
		await writeFile(join(files, "foreign"), "");
		await expect(computers.status(streamed)).rejects.toMatchObject({
			problem: "taken",
			message: "Refusing a computer that belongs to another home or daemon.",
		});
	});

	it("are kept from one opening to the next while they say they are this home's", async () => {
		await (await homeComputers(home)).list();
		expect(JSON.parse(await readFile(join(files, "home.json"), "utf8"))).toEqual({ home });
		await mkdir(join(files, "db"), { mode: 0o700 });
		await writeFile(join(files, "db", "msb.db"), "this home's database");
		await (await homeComputers(home)).list();
		expect(await readFile(join(files, "db", "msb.db"), "utf8")).toBe("this home's database");
	});

	it("that came with a copied home are removed as they are and started anew, asking no runtime, stopping nothing", async () => {
		// what `cp -a` of another home brings: its files, saying they are its, and a database listing its machines
		const original = join(home, "the-original-home");
		await mkdir(join(files, "db"), { recursive: true, mode: 0o700 });
		await writeFile(join(files, "home.json"), JSON.stringify({ home: original }));
		await writeFile(join(files, "db", "msb.db"), "the original's database");
		await writeFile(join(files, "machines.json"), JSON.stringify([streamed]));
		// one of the original's machines, running: not this home's to stop
		const theirs = spawn(msb, ["machine", "--name", streamed, "--sandbox-id", "1"], {
			stdio: "ignore",
			env: { ...process.env, MSB_HOME: linkOf(original) },
		});
		const ended = new Promise<NodeJS.Signals | null>((done) => theirs.once("exit", (_, signal) => done(signal)));
		onTestFinished(() => {
			theirs.kill("SIGKILL");
		});
		await until(async () => (await readFile(asked, "utf8").catch(() => "")).includes("machine"));
		expect(await (await homeComputers(home)).list()).toEqual([]);
		await expect(lstat(join(files, "db", "msb.db"))).rejects.toMatchObject({ code: "ENOENT" });
		expect(JSON.parse(await readFile(join(files, "home.json"), "utf8"))).toEqual({ home });
		expect(await readFile(join(files, "asked"), "utf8")).toBe("list --format json\n");
		// it ends by this test's own signal, not the opening's
		theirs.kill("SIGTERM");
		expect(await ended).toBe("SIGTERM");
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
	async function earlier(machines: string[], state?: "unreadable" | "stuck") {
		await mkdir(link, { mode: 0o700 });
		await writeFile(join(link, "home.json"), JSON.stringify({ home }));
		await mkdir(join(link, "db"), { mode: 0o700 });
		await writeFile(join(link, "db", "msb.db"), "the database");
		await writeFile(join(link, "machines.json"), JSON.stringify(machines));
		if (state !== undefined) await writeFile(join(link, state), "");
	}
	/** One of its machines running, as the runtime starts one, and a shell that only names the folder. */
	async function running() {
		const machine = spawn(msb, ["machine", "--name", vm(""), "--sandbox-id", "1"], {
			stdio: "ignore",
			env: { ...process.env, MSB_HOME: link },
		});
		const bystander = spawn("/bin/sh", ["-c", `sleep 30 # MSB_HOME=${link}`], { stdio: "ignore" });
		const ended = (child: typeof machine) =>
			new Promise<NodeJS.Signals | null>((done) => child.once("exit", (_, signal) => done(signal)));
		const exits = { machine: ended(machine), bystander: ended(bystander) };
		// whatever ends the test, a timeout included, ends both
		onTestFinished(() => {
			machine.kill("SIGKILL");
			bystander.kill("SIGKILL");
		});
		await until(async () => (await readFile(asked, "utf8").catch(() => "")).includes("machine"));
		return { exits, bystander };
	}

	it.each([
		["as it was left", undefined],
		// what the issue's Macs have: the cleaner took the runtime's lock files, and the runtime lists its machines but
		// says one "still running" cannot be removed
		["when the runtime will not remove its machines", "stuck"],
		["when the runtime can no longer read it", "unreadable"],
	] as const)("is retired %s: its machines stopped by their MSB_HOME, it removed, the link made", async (_, state) => {
		await earlier([vm(""), vm("-proxy")], state);
		const { exits, bystander } = await running();
		await (await homeComputers(home)).list();
		expect(await exits.machine).toBe("SIGKILL");
		// the bystander was not killed: it ends now by this test's own signal, not the retirement's
		bystander.kill("SIGTERM");
		expect(await exits.bystander).toBe("SIGTERM");
		// the folder went without its runtime being asked anything, and the runtime now writes in the home
		expect(await readlink(link)).toBe(files);
		expect(await readFile(asked, "utf8")).toBe(
			`${link} machine --name ${vm("")} --sandbox-id 1\n${link} list --format json\n`,
		);
		expect(await readFile(join(files, "asked"), "utf8")).toBe("list --format json\n");
	});

	it("a retirement cut short is taken up again by the next opening", async () => {
		await earlier([vm("")]);
		const kept = join(link, "sandboxes", "kept");
		await mkdir(kept, { recursive: true });
		await writeFile(join(kept, "disk"), "");
		await chmod(kept, 0o500);
		onTestFinished(() => chmod(kept, 0o700).catch(() => undefined));
		await expect(homeComputers(home)).rejects.toThrow();
		expect((await lstat(link)).isDirectory()).toBe(true);
		await chmod(kept, 0o700);
		await (await homeComputers(home)).list();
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
