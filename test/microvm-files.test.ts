/**
 * Where the computer's runtime keeps its files (src/box/microvm.ts `openRuntime`, `linked`): in the home's
 * `cache/computer/msb`, out of reach of the system's cleaners, with only a short link to them in the temporary folder,
 * because the runtime binds its sockets below `MSB_HOME` and a socket's path holds 104 bytes on a Mac. A temp home and a
 * fake runtime that writes down the `MSB_HOME` it was given; the link it makes is the temp home's own, removed after.
 */
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readlink, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { homeComputers } from "../src/box/microvm.ts";
import * as assets from "../src/box/microvm-assets.ts";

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

beforeEach(async () => {
	home = await realpath(await mkdtemp(join(tmpdir(), "banda-microvm-files-")));
	const bundle = await realpath(await mkdtemp(join(tmpdir(), "banda-microvm-files-bundle-")));
	files = join(home, "cache", "computer", "msb");
	link = linkOf(home);
	cleanup.push(home, bundle, link);
	const msb = join(bundle, "msb.mjs");
	await writeFile(
		msb,
		`#!${process.execPath}
import { appendFileSync } from "node:fs";
appendFileSync(process.env.MSB_HOME + "/asked", process.env.MSB_HOME + " " + process.argv.slice(2).join(" ") + "\\n");
if (process.argv[2] === "list") process.stdout.write("[]");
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
		expect(await readFile(join(files, "asked"), "utf8")).toBe(`${link} list --format json\n`);
		// the runtime's deepest socket is 52 bytes below MSB_HOME, and a Mac's socket path holds 103
		expect(link.length + 52).toBeLessThanOrEqual(103);
	});

	it("make a link the temporary folder lost again before the next runtime command", async () => {
		const computers = await homeComputers(home);
		await rm(link);
		await computers.list();
		expect(await readlink(link)).toBe(files);
		expect(await readFile(join(files, "asked"), "utf8")).toBe(`${link} list --format json\n`);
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
