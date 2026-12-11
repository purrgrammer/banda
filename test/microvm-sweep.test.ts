/**
 * The microVM sweep with `within` (as a test run's teardown calls it) takes up only runtimes whose home is under those
 * roots, and removes what it takes up. A runtime is a link in the temporary folder to its home's runtime files: those
 * went with the home, so its machines are stopped by the variable they were started with and the link removed. An
 * earlier version's real folder under the link's name is retired the same way, then removed: its runtime is never
 * asked. Nothing real is reached: the temporary folder's listing, its links, folders and their homes are
 * invented in a mocked `node:fs/promises` (the real one is never listed), the bundled runtime is a fake path whose
 * commands a mocked `execFile` answers, processes are found by a mocked `marked` and "killed" by a spied
 * `process.kill`, and any other process is refused.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const uid = process.getuid?.() ?? 0;
const cacheRoot = process.platform === "darwin" ? "/private/tmp" : "/tmp";
const cacheOf = (home: string) =>
	join(cacheRoot, `banda-msb-${uid}-${createHash("sha256").update(home).digest("hex").slice(0, 16)}`);

const world = vi.hoisted(() => ({
	/** home -> whether it exists on disk */
	homes: new Map<string, boolean>(),
	/** homes that are gone and have nothing in the temporary folder */
	gone: new Set<string>(),
	/** link -> its target, for runtimes kept as this version keeps them (the rest are earlier versions' folders) */
	links: new Map<string, string>(),
	/** what processes were looked for, as `<variable>=<value>`, and which were killed */
	asked: [] as string[],
	killed: [] as number[],
	runtimeRequests: 0,
	/** what the fake runtime was asked, as `<MSB_HOME> <args>` */
	runtime: [] as string[],
	removed: [] as string[],
	refused: [] as string[],
	msb: "/nonexistent-banda-test/computer/msb",
}));

vi.mock("node:child_process", async (original) => {
	const { createHash } = await import("node:crypto");
	const refuse = (name: string) => (file: string) => {
		world.refused.push(`${name} ${file}`);
		throw new Error(`refusing ${name}`);
	};
	const homeOf = (cache: string) =>
		[...world.homes.keys()].find((home) =>
			cache.endsWith(createHash("sha256").update(home).digest("hex").slice(0, 16)),
		);
	return {
		...(await original<typeof import("node:child_process")>()),
		execFile: (
			file: string,
			args: string[],
			options: { env: Record<string, string> },
			callback: (...a: unknown[]) => void,
		) => {
			if (file !== world.msb) return refuse("execFile")(file);
			const cache = options.env.MSB_HOME ?? "";
			world.runtime.push(`${cache} ${args.join(" ")}`);
			const home = homeOf(cache) ?? "";
			const vm = `banda-microvm-${createHash("sha256").update(home).digest("hex").slice(0, 10)}-0123456789ab`;
			const inspection = {
				name: vm,
				status: "running",
				config: {
					labels: { "banda.home": home, "banda.runtime": "microvm" },
					manifest_digest: "x",
					network: { ports: [] },
				},
			};
			const out =
				args[0] === "list"
					? JSON.stringify([{ name: vm, status: "running" }])
					: args[0] === "inspect"
						? JSON.stringify(inspection)
						: "";
			queueMicrotask(() => callback(null, out, ""));
			return { stdin: { on() {}, end() {} } };
		},
		execFileSync: (file: string, args: string[]) => {
			if (file !== "ps" || args[2] !== "-p") return refuse("execFileSync")(file);
			return {
				"101":
					"/Applications/banda.app/Contents/Resources/banda/app/computer/msb machine --name banda-microvm-0123456789-0123456789ab-proxy --sandbox-id 1",
				"102": "-zsh -c MSB_HOME=/private/tmp/banda-msb-501-0123456789abcdef msb list",
				"103": "/usr/local/bin/msb machine --name someone-elses-sandbox --sandbox-id 2",
			}[args[3] ?? ""];
		},
		spawn: refuse("spawn"),
		exec: refuse("exec"),
		fork: refuse("fork"),
	};
});
vi.mock("../src/core/processes.ts", async (original) => ({
	...(await original<typeof import("../src/core/processes.ts")>()),
	// three processes carry each gone home's link: its machine, a shell that only names it, a machine not banda's
	marked: (marker: string, variable?: string) => {
		world.asked.push(`${variable}=${marker}`);
		return [101, 102, 103];
	},
}));
vi.mock("../src/box/microvm-assets.ts", async (original) => ({
	...(await original<typeof import("../src/box/microvm-assets.ts")>()),
	microvmTarget: () => "linux-x64",
	installedMicrovmAssets: async () => {
		world.runtimeRequests += 1;
		return { root: "/nonexistent-banda-test/computer", msb: world.msb, firmware: "/nonexistent-banda-test/fw" };
	},
}));
vi.mock("node:fs/promises", async (original) => {
	const real = await original<typeof import("node:fs/promises")>();
	const caches = () => new Map([...world.homes.keys()].map((home) => [cacheOf(home), home]));
	const enoent = (path: string) => Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
	const entry = (link: boolean) => ({ uid, isDirectory: () => !link, isSymbolicLink: () => link });
	return {
		...real,
		readdir: async (path: string, options?: unknown) => {
			if (path !== cacheRoot) return real.readdir(path, options as never);
			return [...new Set([...caches().keys(), ...world.links.keys()])].map((cache) => ({
				name: cache.slice(cacheRoot.length + 1),
				...entry(world.links.has(cache)),
			}));
		},
		lstat: async (path: string) => {
			if (world.links.has(path)) return entry(true);
			if (caches().has(path)) return entry(false);
			if (world.gone.has(path)) throw enoent(path);
			if (world.homes.has(path)) {
				if (world.homes.get(path) === true) return entry(false);
				throw enoent(path);
			}
			throw new Error(`unexpected lstat in this test: ${path}`);
		},
		readlink: async (path: string) => {
			const target = world.links.get(path);
			if (target === undefined) throw new Error(`unexpected readlink in this test: ${path}`);
			return target;
		},
		readFile: async (path: string, options?: unknown) => {
			const home = caches().get(path.replace(/\/home\.json$/, ""));
			if (home !== undefined) return JSON.stringify({ home });
			return real.readFile(path, options as never);
		},
		rm: async (path: string, options?: unknown) => {
			if (path.startsWith(`${cacheRoot}/banda-msb-`) || path.endsWith("/cache/computer/msb")) {
				world.removed.push(path);
				return;
			}
			return real.rm(path, options as never);
		},
	};
});

const { sweepMicrovmBoxes } = await import("../src/box/microvm.ts");
const kill = vi.spyOn(process, "kill").mockImplementation((pid) => {
	world.killed.push(Number(pid));
	return true;
});
afterAll(() => kill.mockRestore());

const run = "/var/folders/xy/T/b-4242-abcdef";
const canonical = `/private${run}`;
const roots = [run, canonical];
const unmounted = "/Volumes/unmounted-disk/banda-home";

beforeEach(() => {
	world.homes.clear();
	world.links.clear();
	world.gone.clear();
	world.asked = [];
	world.killed = [];
	world.runtimeRequests = 0;
	world.runtime = [];
	world.removed = [];
	world.refused = [];
});

describe("sweepMicrovmBoxes within the run's roots", () => {
	it("takes up neither a home outside them nor one that still exists", async () => {
		world.homes.set(unmounted, false);
		world.homes.set("/Users/someone/.banda", false);
		world.homes.set(`${run}x/home`, false);
		world.homes.set(`${canonical}-old/home`, false);
		world.homes.set(`${run}/../b-1-climbs-out/home`, false);
		world.homes.set(`${run}/home-live`, true);
		expect(await sweepMicrovmBoxes({ within: roots })).toBe(0);
		expect(world.runtimeRequests).toBe(0);
		expect(world.runtime).toEqual([]);
		expect(world.removed).toEqual([]);
		expect(world.refused).toEqual([]);
	});

	it.each([`${run}/home-1`, `${canonical}/home-2`])(
		"retires an earlier version's folder of this run's gone home %s without its runtime; the unmounted one stays",
		async (home) => {
			world.homes.set(home, false);
			world.homes.set(unmounted, false);
			expect(await sweepMicrovmBoxes({ within: roots })).toBe(1);
			const cache = cacheOf(home);
			// its machines stopped by their MSB_HOME, then the folder: the runtime, whose locks the cleaner may have
			// taken from it, is never asked
			expect(world.runtime).toEqual([]);
			expect(world.runtimeRequests).toBe(0);
			expect(world.asked).toEqual([`MSB_HOME=${cache}`]);
			expect(world.killed).toEqual([101]);
			expect(world.removed).toEqual([cache]);
			expect(world.refused).toEqual([]);
		},
	);

	/** A home's runtime as this version keeps it: the link in the temporary folder to the home's runtime files. */
	const linked = (home: string, target = `${home}/cache/computer/msb`) => {
		world.homes.set(home, world.homes.get(home) ?? false);
		world.links.set(cacheOf(home), target);
		return cacheOf(home);
	};

	it.each([`${run}/home-3`, `${canonical}/home-4`])(
		"stops the machines of this run's gone home %s by their MSB_HOME and removes its link, asking no runtime",
		async (home) => {
			const link = linked(home);
			expect(await sweepMicrovmBoxes({ within: roots })).toBe(1);
			expect(world.asked).toEqual([`MSB_HOME=${link}`]);
			// only banda's machine: not a shell that names the link, nor a machine of another program's
			expect(world.killed).toEqual([101]);
			expect(world.removed).toEqual([link]);
			expect(world.runtime).toEqual([]);
			expect(world.runtimeRequests).toBe(0);
			expect(world.refused).toEqual([]);
		},
	);

	it("leaves the link of a home that exists, of one outside the roots, and one that names other files", async () => {
		world.homes.set(`${run}/home-live`, true);
		linked(`${run}/home-live`);
		linked("/Users/someone/.banda");
		linked(`${run}/home-elsewhere`, `${run}/home-elsewhere/computer/workspace`);
		// a link whose name is not its target's home's: another home's files are never taken for this one's
		world.homes.set(`${run}/home-a`, false);
		world.links.set(cacheOf(`${run}/home-a`), `${run}/home-b/cache/computer/msb`);
		// home-b is gone too: only the link's name keeps its machines and files from being taken for home-b's
		world.gone.add(`${run}/home-b`);
		expect(await sweepMicrovmBoxes({ within: roots })).toBe(0);
		expect(world.asked).toEqual([]);
		expect(world.killed).toEqual([]);
		expect(world.removed).toEqual([]);
		expect(world.refused).toEqual([]);
	});
});
