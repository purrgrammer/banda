/**
 * What each box can see of the machine it runs on: its own folders and the certificates, read-only; never the home,
 * its store or `auth/`. Read off the commands a whole bring-up gives the runtime, so a mount added anywhere in it is
 * seen here. The runtimes are faked at their edge: a `msb` that answers and writes down what it was asked, and Docker
 * at `node:child_process`; nothing is started.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BROWSER_UID } from "../src/box/browser-start.ts";
import { boxParts, containerBox } from "../src/box/container.ts";
import { microvmBox } from "../src/box/microvm.ts";
import * as assets from "../src/box/microvm-assets.ts";

const docker = vi.hoisted(() => ({ calls: [] as string[][], answer: (_args: readonly string[]): string => "" }));
vi.mock("node:child_process", async (original) => {
	const real = await original<typeof import("node:child_process")>();
	type Done = (error: Error | null, stdout: string, stderr: string) => void;
	return {
		...real,
		execFile: (file: string, args: readonly string[], options: object, done: Done) => {
			if (file !== "docker") return real.execFile(file, args, options, done as never);
			docker.calls.push([...args]);
			queueMicrotask(() => done(null, docker.answer(args), ""));
			return { stdin: { end() {} } };
		},
	};
});
vi.mock("node:fs/promises", async (original) => {
	const files = await original<typeof import("node:fs/promises")>();
	return {
		...files,
		access: (path: Parameters<typeof files.access>[0], mode?: number) =>
			path === "/dev/kvm" ? Promise.resolve() : files.access(path, mode),
	};
});
vi.mock("../src/box/microvm-download.ts", async (original) => ({
	...(await original<typeof import("../src/box/microvm-download.ts")>()),
	downloadMicrovmBrowser: async () => ({ archive: "browser.tar", ref: "banda-browser:0", digest: "sha256:image" }),
}));

let home: string;
let bundle: string;
beforeEach(async () => {
	home = await realpath(await mkdtemp(join(tmpdir(), "banda-mounts-")));
	bundle = await realpath(await mkdtemp(join(tmpdir(), "banda-mounts-bundle-")));
	docker.calls = [];
});
afterEach(async () => {
	vi.restoreAllMocks();
	// the runtime's short link to its files, made in the system's temporary folder under a name of this home's own
	const link = join(
		process.platform === "darwin" ? "/private/tmp" : "/tmp",
		`banda-msb-${process.getuid?.() ?? 0}-${createHash("sha256").update(home).digest("hex").slice(0, 16)}`,
	);
	for (const path of [link, home, bundle]) await rm(path, { recursive: true, force: true });
});

/** Every argument of `args` that puts something in a machine or names this home, by the flag before it. */
const reaching = (args: readonly string[]) =>
	args.flatMap((arg, at) => {
		const flag = args[at - 1] ?? "";
		return /^(--mount|--volume|-v$|--tmpfs|--bind|--device|--env-file|--secret)/.test(flag) || arg.includes(home)
			? [`${flag} ${arg}`]
			: [];
	});

describe("what a box can see of this machine", () => {
	it("the computer: its own folders under the home's computer/, and the certificates read-only", async () => {
		// made already: a home's first bring-up asks Docker for the files of an earlier computer
		await mkdir(join(home, "computer"), { mode: 0o700 });
		const msb = join(bundle, "msb");
		const asked = join(bundle, "created");
		await writeFile(
			msb,
			`#!${process.execPath}
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const made = existsSync(${JSON.stringify(asked)}) ? readFileSync(${JSON.stringify(asked)}, "utf8").trim().split("\\n").map((line) => JSON.parse(line)) : [];
const say = (value) => process.stdout.write(JSON.stringify(value));
if (args[0] === "create") appendFileSync(${JSON.stringify(asked)}, JSON.stringify(args) + "\\n");
else if (args[0] === "list") say([]);
else if (args[0] === "image") say({ digest: "sha256:manifest", config: { digest: "sha256:image" }, architecture: "arm64", os: "linux" });
else if (args[0] === "inspect") {
  const machine = made.find((each) => each[2] === args[1]);
  if (machine === undefined) { process.stderr.write("sandbox not found: " + args[1]); process.exit(1); }
  const labels = Object.fromEntries(machine.flatMap((arg, at) => (machine[at - 1] === "--label" ? [arg.split("=")] : [])));
  say({ name: args[1], status: "Running", config: { labels, manifest_digest: "sha256:manifest", network: { ports: [] } } });
} else if (args.includes("/banda/ctl.py")) say(args.includes("ping") ? { up: true } : {});
`,
			{ mode: 0o700 },
		);
		const archive = join(bundle, "image.tar");
		await writeFile(archive, "");
		const image = { archive, ref: "banda:0", digest: "sha256:image" };
		vi.spyOn(assets, "installedMicrovmAssets").mockResolvedValue({
			root: bundle,
			msb,
			firmware: archive,
			target: "darwin-arm64",
			box: image,
			proxy: image,
			browser: image,
		} as unknown as assets.MicrovmAssets);
		const setup = microvmBox(home);
		try {
			await setup.ensure();
			await setup.browser?.prepare();
			const created = (await readFile(asked, "utf8"))
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line) as string[]);
			const storage = join(home, "computer");
			const label = `--label banda.home=${home}`;
			const certificates = `--mount-dir ${storage}/proxy/trust:/etc/ssl/certs:ro,uid=1000,gid=1000`;
			const own = (folder: string, at: string, user = 1000) =>
				`--mount-dir ${storage}/${folder}:${at}:uid=${user},gid=${user}`;
			expect(created.map(reaching)).toEqual([
				// the proxy's machine, which no agent's command runs in
				[label, own("proxy/ca", "/ca"), own("proxy/trust", "/trust"), own("proxy/kept", "/kept")],
				[label, own("workspace", "/workspace"), own("work", "/work"), own("tools", "/tools"), certificates],
				[label, own("browser", "/browser", BROWSER_UID), certificates],
			]);
		} finally {
			await setup.close?.();
		}
	});

	it("the container: volumes of its own and the certificates read-only, nothing of this machine's disk", async () => {
		docker.answer = (args) => {
			if (args[0] === "version") return args.includes("{{.Server.Arch}}") ? "arm64" : "28.1.1";
			if (args.includes("{{.State.Running}}")) return "true";
			if (args.includes("/banda/ctl.py")) return args.includes("ping") ? '{"up":true}' : "{}";
			return "";
		};
		const setup = containerBox(home);
		await setup.ensure();
		const { box, proxy } = boxParts(home);
		const volume = (name: string, at: string) => `--mount type=volume,src=${box}-${name},dst=${at}`;
		const run = docker.calls.filter(([command]) => command === "run");
		expect(run.map((args) => args[args.indexOf("--name") + 1])).toEqual([proxy, box]);
		const label = `--label banda.home=${home}`;
		expect(run.map(reaching)).toEqual([
			[
				label,
				"--tmpfs /state:rw,nosuid,nodev,size=256m,mode=1777",
				volume("ca", "/ca"),
				volume("trust", "/trust"),
				volume("kept", "/kept"),
			],
			[
				label,
				"--tmpfs /tmp:rw,nosuid,nodev,size=1g",
				volume("workspace", "/workspace"),
				volume("work", "/work"),
				volume("tools", "/tools"),
				// its Chromium runs in this same container, as a user of its own
				volume("browser", "/browser"),
				`${volume("trust", "/etc/ssl/certs")},readonly`,
			],
		]);
	});
});
