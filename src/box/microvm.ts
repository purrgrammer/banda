import { type ChildProcessWithoutNullStreams, execFile, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { constants, lstatSync, readlinkSync, symlinkSync } from "node:fs";
import {
	access,
	chmod,
	lstat,
	mkdir,
	readdir,
	readFile,
	readlink,
	realpath,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { marked } from "../core/processes.ts";
import type { BoxSetup } from "./box.ts";
import type { BrowserPreparation } from "./browser-preparation.ts";
import { BROWSER_UID, browserStart } from "./browser-start.ts";
import { type Docker, dockerComputerFolders, importDockerComputer } from "./docker-import.ts";
import { guardedProxy, type ProxyTransport, proxyReady, TRUST, TRUST_ENV } from "./guarded-proxy.ts";
import { installedMicrovmAssets, type MicrovmAssets, microvmTarget } from "./microvm-assets.ts";
import { BrowserDownloadError, downloadMicrovmBrowser } from "./microvm-download.ts";
import { ComputerError } from "./problem.ts";
import { within } from "./within.ts";

const CacheHome = Type.Object({ home: Type.String() }, { additionalProperties: false });
const Inspection = Type.Object({
	name: Type.String(),
	status: Type.String(),
	config: Type.Object({
		labels: Type.Record(Type.String(), Type.String()),
		manifest_digest: Type.String(),
		network: Type.Object({ ports: Type.Array(Type.Unknown()) }),
	}),
});
type Inspection = Static<typeof Inspection>;
const Listing = Type.Array(Type.Object({ name: Type.String(), status: Type.String() }));
const Image = Type.Object({
	digest: Type.String(),
	config: Type.Object({ digest: Type.String() }),
	architecture: Type.Union([Type.Literal("arm64"), Type.Literal("amd64")]),
	os: Type.Literal("linux"),
});
const VM_NAME = /^banda-microvm-[a-f0-9]{10}-([a-f0-9]{12})(?:-(?:proxy|browser))?$/;
const uid = process.getuid?.() ?? 0;
const cachePrefix = `banda-msb-${uid}-`;
const endpoint = "127.0.0.1:80";
const cacheRoot = process.platform === "darwin" ? "/private/tmp" : "/tmp";
/**
 * The runtime's `MSB_HOME`: a short name in the system's temporary folder, because the runtime binds its sockets below
 * it and a socket's path holds 104 bytes on a Mac. It is only a link: the runtime's files (its database, images and
 * machines) live in the home's `cache/computer/msb`, where no system cleaner reaches, and the link is all that is left
 * in the temporary folder, which a Mac empties of files left untouched for three days. A real folder under this name
 * is the runtime's files as earlier versions kept them, there.
 */
const linkPath = (home: string) =>
	join(cacheRoot, `${cachePrefix}${createHash("sha256").update(home).digest("hex").slice(0, 16)}`);
const FILES = join("cache", "computer", "msb");
/**
 * The mark that leaves a folder out of Time Machine, as `tmutil addexclusion` writes it (a binary plist of
 * "com.apple.backupd"); written directly, because tmutil waits on the backup daemon, seconds at a time.
 */
const BACKUP_EXCLUDED = "com.apple.metadata:com_apple_backup_excludeItem";
const BACKUP_EXCLUDED_VALUE =
	"62706C69737430305F1011636F6D2E6170706C652E6261636B75706408000000000000010100000000000000010000000000000000000000000000001C";
const filesPath = (home: string) => join(home, FILES);

function parse<T extends TSchema>(schema: T, text: string): Static<T> {
	const value: unknown = JSON.parse(text);
	if (!Value.Check(schema, value)) throw new Error("The computer runtime returned an invalid response.");
	return value;
}

async function directory(path: string, mode = 0o700): Promise<void> {
	await mkdir(path, { mode }).catch((error: unknown) => {
		if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
	});
	const entry = await lstat(path);
	if (!entry.isDirectory() || entry.uid !== uid)
		throw new Error(`The computer directory must be your own directory, not a link: ${path}`);
	await chmod(path, mode);
}

const absent = (error: unknown) => {
	if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
	throw error;
};

/**
 * The runtime's files gone from under the runtime the daemon opened (a cleaner, a hand). Opening it again mends it:
 * openRuntime makes the files' folder and claims it, retiring nothing, since the link is still this home's. So the
 * computer forgets the runtime it opened, and a start opens it again.
 */
export class StaleRuntime extends ComputerError {
	constructor(message: string) {
		super("failed", message);
	}
}

/**
 * A real folder where the runtime's link belongs: the runtime's files as an earlier version kept them, in /tmp. Found
 * when the computer is opened, it is retired then (openRuntime). Found while this daemon runs, it is another build of
 * banda that took the link over this home: retiring it would stop every machine started under the link, this
 * generation's too, so it is left to a restart of banda, which retires it before any machine of its own runs.
 */
export class EarlierRuntimeFiles extends ComputerError {
	readonly path: string;
	constructor(path: string) {
		super("restart", `An earlier version of banda kept the computer's files in ${path}. Restart banda to retire them.`);
		this.path = path;
	}
}

/**
 * Checks that the runtime's link is this user's link to exactly the home's runtime files, before every runtime command,
 * the streams to a machine included: a runtime started where the link is missing makes a real folder there, with a
 * new database, and loses sight of every machine. A link that is gone (a restart empties the temporary folder, a
 * cleaner may take it) is made again, to files that are there: nothing here makes a folder, so a home that is gone is
 * never made again through its link. Synchronous, so a stream is checked as it starts.
 */
function linked(home: string): void {
	const link = linkPath(home);
	const target = filesPath(home);
	const entry = (path: string) => lstatSync(path, { throwIfNoEntry: false });
	for (let made = false; ; made = true) {
		const found = entry(link);
		if (found?.isDirectory()) throw new EarlierRuntimeFiles(link);
		if (found !== undefined && (!found.isSymbolicLink() || found.uid !== uid || readlinkSync(link) !== target))
			throw new Error(`The computer's runtime link must be your own link to its files: ${link}`);
		const files = entry(target);
		if (files === undefined || !files.isDirectory() || files.uid !== uid)
			throw new StaleRuntime(`The computer's runtime files are missing from ${target}.`);
		if (found !== undefined) return;
		if (made) throw new Error(`The computer's runtime link could not be made: ${link}`);
		try {
			symlinkSync(target, link);
		} catch (error) {
			if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
		}
	}
}

async function canonicalHome(home: string): Promise<string> {
	const canonical = await realpath(resolve(home));
	if (/[,:\\\0\r\n]/.test(canonical))
		throw new Error("The computer's home path cannot contain a comma, colon or backslash.");
	return canonical;
}

function owned(vm: Inspection, home: string, generation?: string): void {
	if (
		!VM_NAME.test(vm.name) ||
		vm.config.labels["banda.home"] !== home ||
		vm.config.labels["banda.runtime"] !== "microvm" ||
		(generation !== undefined && vm.config.labels["banda.generation"] !== generation)
	)
		throw new Error("Refusing a computer that belongs to another home or daemon.");
}

type LifecycleCommand = readonly [
	"image" | "load" | "inspect" | "list" | "create" | "start" | "stop" | "remove",
	...string[],
];
type GuestCommand = {
	readonly name: string;
	readonly user: string;
	readonly argv: readonly [string, ...string[]];
};

function execution(command: GuestCommand, mode: "stream" | "detach"): string[] {
	return ["exec", "--require-running", `--${mode}`, "--user", command.user, command.name, "--", ...command.argv];
}

/**
 * The runtime of `home`, its commands run with the link as `MSB_HOME`. With `earlier`, the real folder an earlier version
 * kept under the link's name is used as it is, to retire what runs from it.
 */
function runtime(assets: MicrovmAssets, home: string, earlier = false) {
	const cache = linkPath(home);
	const files = earlier ? cache : filesPath(home);
	const env = {
		PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
		HOME: homedir(),
		LANG: "C.UTF-8",
		MSB_HOME: cache,
		MSB_PATH: assets.msb,
		MSB_LIBKRUNFW_PATH: assets.firmware,
	};
	const execute = async (
		args: readonly string[],
		input?: string,
		timeoutMs = 60_000,
		signal?: AbortSignal,
	): Promise<string> => {
		if (!earlier) linked(home);
		return new Promise((yes, no) => {
			const child = execFile(
				assets.msb,
				[...args],
				{ cwd: assets.root, env, timeout: timeoutMs, killSignal: "SIGKILL", signal, maxBuffer: 16 << 20 },
				(error, stdout, stderr) => {
					if (error === null) return yes(stdout.trim());
					const detail = (stderr.trim() || error.message).slice(-4000);
					no(new Error(`The computer could not ${args[0]}: ${detail}`));
				},
			);
			child.stdin?.on("error", () => {});
			child.stdin?.end(input);
		});
	};
	const run = (args: LifecycleCommand, input?: string, timeoutMs?: number, signal?: AbortSignal) =>
		execute(args, input, timeoutMs, signal);
	const exec = (command: GuestCommand, input?: string, timeoutMs?: number, signal?: AbortSignal) =>
		execute(execution(command, "stream"), input, timeoutMs, signal);
	const detach = (command: GuestCommand, signal?: AbortSignal) =>
		execute(execution(command, "detach"), undefined, undefined, signal);
	const stream = (command: GuestCommand) => {
		if (!earlier) linked(home);
		return spawn(assets.msb, execution(command, "stream"), { cwd: assets.root, env, stdio: ["pipe", "pipe", "pipe"] });
	};
	const inspect = async (name: string, signal?: AbortSignal): Promise<Inspection | undefined> => {
		if (!VM_NAME.test(name)) throw new Error("Invalid computer identifier.");
		try {
			return parse(Inspection, await run(["inspect", name, "--format", "json"], undefined, undefined, signal));
		} catch (error) {
			if (error instanceof Error && error.message.includes(`sandbox not found: ${name}`)) return undefined;
			throw error;
		}
	};
	const remove = async (name: string) => {
		const vm = await inspect(name);
		if (vm === undefined) return;
		owned(vm, home);
		await run(["remove", "--force", name], undefined, 30_000);
	};
	return { assets, home, cache, files, earlier, run, exec, detach, stream, inspect, remove };
}
type Runtime = ReturnType<typeof runtime>;

/**
 * Opens the runtime of `home`, making its files' folder and the link to it. An earlier version's runtime folder under
 * the link's name is retired first (`retireEarlier`), except by a command `launching` in a machine: that one runs
 * from the folder as it is, which the daemon retires when it next opens the computer.
 */
async function openRuntime(home: string, { launching = false, retire = true } = {}): Promise<Runtime> {
	// asked before the bundle is verified: a computer offline for this is tried again now and then, and each try
	// would hash the whole bundle to say the same thing
	if (process.platform === "linux") {
		await access("/dev/kvm", constants.R_OK | constants.W_OK).catch(() => {
			throw new ComputerError(
				"no-kvm",
				"The computer needs access to /dev/kvm. Enable hardware virtualization and give your account access to KVM, then reopen banda.",
			);
		});
	}
	const assets = await installedMicrovmAssets();
	const storage = join(home, "computer");
	for (const path of [assets.root, assets.msb, assets.firmware, assets.box.archive, assets.proxy.archive]) {
		const below = relative(storage, await realpath(path));
		if (below === "" || (below !== ".." && !below.startsWith("../") && !isAbsolute(below)))
			throw new Error("The computer's runtime bundle must stay outside its writable files.");
	}
	const computer = runtime(assets, home);
	// outside `computer/`, which the machines write: the runtime's files are the daemon's alone
	for (const path of [join(home, "cache"), dirname(computer.files), computer.files]) await directory(path);
	// what the home rebuilds stays out of Time Machine, as out of banda's own backups; a mark that fails changes nothing
	if (process.platform === "darwin")
		await new Promise<void>((done) => {
			execFile(
				"/usr/bin/xattr",
				["-wx", BACKUP_EXCLUDED, BACKUP_EXCLUDED_VALUE, join(home, "cache")],
				{ timeout: 5_000 },
				() => done(),
			);
		});
	try {
		linked(home);
	} catch (error) {
		if (!(error instanceof EarlierRuntimeFiles)) throw error;
		if (launching) return runtime(assets, home, true);
		// only a daemon's first opening retires: by a later one this generation's machines run under the link too
		if (!retire) throw error;
		await retireEarlier(home);
		linked(home);
	}
	await claimed(home, computer.files, launching);
	return computer;
}

/**
 * The runtime's files are this home's when they say they were made for it (`home.json`). Files that say otherwise came
 * with a copied or moved home (`cp -a`, a restore elsewhere): their database lists machines labelled with another
 * home, which may be that home's live ones and are never this one's. They are a cache, so they are removed as they
 * are, asking no runtime and stopping nothing, and this home starts its own; files that say nothing are new. A command
 * `launching` in a machine only reads the claim: the daemon made it when it opened the computer.
 */
async function claimed(home: string, files: string, launching: boolean): Promise<void> {
	const path = join(files, "home.json");
	const claim = await readFile(path, "utf8").then(
		(text) => {
			try {
				const value: unknown = JSON.parse(text);
				return Value.Check(CacheHome, value) ? value.home : undefined;
			} catch {
				return undefined;
			}
		},
		(error: unknown) => absent(error),
	);
	if (claim === home) return;
	if (launching) throw new Error("The computer's runtime files are not this home's. Restart banda.");
	await rm(files, { recursive: true, force: true });
	await directory(files);
	const temporary = `${path}.${process.pid}.${randomBytes(6).toString("hex")}`;
	await writeFile(temporary, JSON.stringify({ home }), { mode: 0o600, flag: "wx" });
	await rename(temporary, path);
}

/**
 * The runtime folder an earlier version kept under `home`'s link name in /tmp, retired without asking the runtime: by
 * the time it is retired the cleaner may have taken the runtime's own locks from it, and the runtime then refuses to
 * remove a machine ("sandbox still running") or to read the folder at all. Nothing of the owner's is in it (what the
 * machines keep is the home's `computer/`, mounted in; a machine's own disk never outlives its generation), and its
 * machines are this home's earlier generations: they are stopped by the variable they were started with, then the
 * folder goes. A retirement cut short leaves the folder, and the next one goes on from there. Its images are loaded
 * again into the home, from the bundle and the browser's kept download, when the computer is next prepared.
 */
async function retireEarlier(home: string): Promise<void> {
	const folder = linkPath(home);
	const entry = await lstat(folder);
	if (!entry.isDirectory() || entry.uid !== uid)
		throw new Error(`The computer directory must be your own directory, not a link: ${folder}`);
	kill(machinesOf(folder));
	await rm(folder, { recursive: true, force: true });
}

function kill(pids: readonly number[]): void {
	for (const pid of pids)
		try {
			process.kill(pid, "SIGKILL");
		} catch {
			// gone already
		}
}

/**
 * Make `asset` the image under its name, from its verified archive, and give its manifest digest. An image already
 * there is used only when its config is the bundle's: one an earlier version loaded under the same name (built again
 * from the same sources, with other bytes) is replaced from the archive, never refused for good and never trusted.
 * Whether its files are all there is the runtime's to say, when a machine is made of it (`create`); with `reload` it
 * is loaded again from the archive whatever it looks like.
 */
export async function image(
	computer: Pick<Runtime, "run" | "assets">,
	asset: MicrovmAssets["box"],
	building: () => void,
	signal: AbortSignal,
	{ reload = false } = {},
) {
	signal.throwIfAborted();
	const inspect = () =>
		computer.run(["image", "inspect", asset.ref, "--format", "json"]).then(
			(text) => parse(Image, text),
			(error: unknown) => {
				if (error instanceof Error && /image.*not found|not found.*image|image.*does not exist/i.test(error.message))
					return undefined;
				throw error;
			},
		);
	let present = await inspect();
	if (reload || present?.config.digest !== asset.digest) {
		building();
		// The earlier version's sandboxes were retired before this, so nothing runs from this image. A machine running
		// from another image that shares layers with it goes on working through its removal and load (as one from this
		// very image did, in a spike on msb 0.7.14).
		if (present !== undefined) await computer.run(["image", "remove", "--force", "--quiet", asset.ref]);
		await computer.run(["load", "--input", asset.archive, "--tag", asset.ref], undefined, 300_000, signal);
		present = await inspect();
	}
	if (present === undefined || present.config.digest !== asset.digest)
		throw new ComputerError("bundle-corrupt", "The computer image differs from its verified bundle.");
	if (present.architecture !== (computer.assets.target === "linux-x64" ? "amd64" : "arm64"))
		throw new ComputerError("bundle-corrupt", "The computer image was built for a different CPU.");
	return present.digest;
}

/**
 * Make the machine `name` of `asset`, whose manifest `image` gave, with `flags`. The runtime is the authority on
 * whether an image's files are all there (its database says an image is there whatever is left of them): should it
 * say the image is not cached, the image is loaded again from its verified archive and the machine made once more; a
 * second refusal is said to the owner as it is, never tried again here.
 *
 * msb 0.7.14 says so only in words: `create` has no structured output and exits 1 for every error, and its message is
 * `image not cached: <reference>` (ImageError::NotCached). This match is the one place banda depends on them.
 */
export async function create(
	computer: Pick<Runtime, "run" | "assets" | "inspect" | "remove">,
	asset: MicrovmAssets["box"],
	manifest: string,
	name: string,
	flags: readonly string[],
	building: () => void,
	signal: AbortSignal,
): Promise<void> {
	const make = () =>
		computer.run(["create", "--name", name, ...flags, "--pull", "never", asset.ref], undefined, 120_000, signal);
	const missing = (error: unknown) => error instanceof Error && /image not cached/i.test(error.message);
	try {
		return void (await make());
	} catch (error) {
		if (!missing(error)) throw error;
	}
	if ((await image(computer, asset, building, signal, { reload: true })) !== manifest)
		throw new ComputerError("bundle-corrupt", "The computer image differs from its verified bundle.");
	// a machine the refused try left half made is this home's to remove; one of another's is refused
	if ((await computer.inspect(name, signal)) !== undefined) await computer.remove(name);
	try {
		await make();
	} catch (error) {
		if (!missing(error)) throw error;
		throw new ComputerError(
			"restart",
			"The computer could not start: its image is missing from its runtime even after banda loaded it again from its own copy. Restart banda; if this keeps happening, reinstall banda.",
			{ cause: error },
		);
	}
}

/**
 * Whether `home`'s computer has a workspace: its folder, through a link as every read goes; or, before the computer's
 * folder first exists, the Docker volume the first bring-up brings it from (`importDockerComputer`), read by the same
 * listing that decides the import, so memory a home kept in Docker is never read as none while it waits.
 */
export async function computerWorkspaceExists(home: string, docker?: Docker): Promise<boolean> {
	const storage = join(home, "computer");
	const made = await stat(join(storage, "workspace")).then(
		(found) => found.isDirectory(),
		() => false,
	);
	if (made) return true;
	const fresh = await lstat(storage).then(
		() => false,
		() => true,
	);
	return fresh && (await dockerComputerFolders(home, docker)).includes("workspace");
}

async function exportsFor(home: string): Promise<string> {
	const storage = join(home, "computer");
	// a home that comes from the Docker computer brings its files, once: before this folder first exists
	const fresh = await lstat(storage).then(
		() => false,
		() => true,
	);
	if (fresh) {
		const brought = await importDockerComputer(home, storage);
		if (brought.length > 0) console.log(`computer: brought ${brought.join(", ")} from Docker`);
	}
	await directory(storage);
	for (const name of ["workspace", "work", "tools", "proxy"]) await directory(join(storage, name));
	for (const name of ["ca", "kept"]) await directory(join(storage, "proxy", name));
	await directory(join(storage, "proxy", "trust"), 0o755);
	return storage;
}

function forwarding(
	computer: Runtime,
	proxy: string,
	generation: string,
	role: "box" | "browser",
	signal: AbortSignal,
) {
	const path = join(computer.cache, `p-${generation}-${role}.sock`);
	const sockets = new Set<Socket>();
	const children = new Set<ChildProcessWithoutNullStreams>();
	let server: Server | undefined;
	const close = async () => {
		const current = server;
		server = undefined;
		const exiting = [...children].map(
			(child) =>
				new Promise<void>((done) => {
					child.once("close", () => done());
					child.kill("SIGKILL");
				}),
		);
		for (const socket of sockets) socket.destroy();
		if (current !== undefined) await new Promise<void>((done) => current.close(() => done()));
		await Promise.all(exiting);
		await rm(path, { force: true });
	};
	const ensure = async () => {
		signal.throwIfAborted();
		if (server?.listening) return;
		await close();
		signal.throwIfAborted();
		server = createServer((socket) => {
			if (signal.aborted || sockets.size >= 128) {
				socket.destroy();
				return;
			}
			let child: ChildProcessWithoutNullStreams;
			try {
				child = computer.stream({
					name: proxy,
					user: "1000:1000",
					argv: ["/usr/local/bin/python3", "/banda/connect.py"],
				});
			} catch {
				// the runtime's link refused: this connection goes, and the next command says why
				socket.destroy();
				return;
			}
			sockets.add(socket);
			children.add(child);
			child.stderr.resume();
			child.stdin.on("error", () => socket.destroy());
			child.once("error", () => socket.destroy());
			child.once("close", () => {
				children.delete(child);
				socket.destroy();
			});
			socket.on("error", () => child.kill("SIGKILL"));
			socket.once("close", () => {
				sockets.delete(socket);
				child.kill("SIGKILL");
			});
			socket.pipe(child.stdin);
			child.stdout.pipe(socket);
		});
		const current = server;
		await new Promise<void>((done, reject) => {
			current.once("error", reject);
			current.listen(path, () => {
				current.off("error", reject);
				current.on("error", () => {
					for (const socket of sockets) socket.destroy();
				});
				done();
			});
		});
		await chmod(path, 0o600);
	};
	return { ensure, close, path, listening: () => server?.listening === true };
}

/** What a tether asks: a request with no login, which only banda's guard answers this way, and which it keeps nothing of. */
const KNOCK = "GET http://banda.invalid/ HTTP/1.1\r\nHost: banda.invalid\r\n\r\n";
const KNOCK_ANSWER = /^HTTP\/1\.[01] 407 [^\r\n]*\r\n(?:[^\r\n]+\r\n)*\r\nbanda: /;
/** How often a tether knocks again: well inside the ten minutes after which the proxy drops a silent connection. */
const KNOCK_MS = 120_000;

/**
 * A connection held open to the proxy's port, over the path a box's requests take (the runtime's exec channel, the
 * proxy's own connector). It stands once the guard answered a knock on it, and for as long as the connection does:
 * that ends with the guard's process or its VM, so a tether that stands says the guard that answered is the one there
 * now, at no cost to whoever asks. One that fell says nothing, and nothing brings it back but a new one.
 */
export function tether(computer: Pick<Runtime, "stream">, proxy: string, every = KNOCK_MS) {
	const child = computer.stream({
		name: proxy,
		user: "1000:1000",
		argv: ["/usr/local/bin/python3", "/banda/connect.py"],
	});
	let fallen = false;
	let answered = false;
	let asked = false;
	let heard = "";
	const fall = () => {
		if (fallen) return;
		fallen = true;
		clearInterval(knocking);
		child.kill("SIGKILL");
	};
	const knock = () => {
		// a knock the guard never answered: it is there, perhaps, but not as it was
		if (asked) return fall();
		asked = true;
		heard = "";
		child.stdin.write(KNOCK);
	};
	const knocking = setInterval(knock, every);
	knocking.unref();
	child.stderr.resume();
	child.stdin.on("error", fall);
	child.once("error", fall);
	child.once("close", fall);
	child.stdout.on("data", (chunk: Buffer) => {
		heard += chunk.toString("latin1");
		const head = heard.indexOf("\r\n\r\n");
		if (head === -1) {
			if (heard.length > 8192) fall();
			return;
		}
		const length = Number(/\r\ncontent-length: *(\d+)\r\n/i.exec(heard.slice(0, head + 2))?.[1] ?? Number.NaN);
		if (!asked || !(length <= 8192)) return fall();
		if (heard.length < head + 4 + length) return;
		if (heard.length > head + 4 + length || !KNOCK_ANSWER.test(heard)) return fall();
		asked = false;
		answered = true;
	});
	knock();
	return { fall, fallen: () => fallen, stands: () => answered && !fallen };
}

/** The command VM starts alone; the isolated browser VM is prepared on its first use. */
export function microvmBox(input: string): BoxSetup {
	const homeArg = resolve(input);
	const generation = randomBytes(6).toString("hex");
	const name = `banda-microvm-${createHash("sha256").update(homeArg).digest("hex").slice(0, 10)}-${generation}`;
	const names = { box: name, proxy: `${name}-proxy`, browser: `${name}-browser` };
	const launcher = fileURLToPath(
		new URL(import.meta.url.endsWith(".ts") ? "./microvm-launch.ts" : "./microvm-launch.js", import.meta.url),
	);
	let loading: Promise<Runtime> | undefined;
	let computer: Runtime | undefined;
	const bridges = new Map<"box" | "browser", ReturnType<typeof forwarding>>();
	let browserBringing: Promise<void> | undefined;
	let browserState: BrowserPreparation = { state: "idle" };
	const browserListeners = new Set<() => void>();
	const browserSet = (next: BrowserPreparation) => {
		const previous = browserState;
		browserState = next;
		if (JSON.stringify(previous) === JSON.stringify(next)) return;
		if (
			previous.state === "preparing" &&
			previous.phase === "downloading" &&
			next.state === "preparing" &&
			next.phase === "downloading" &&
			Math.floor((previous.received * 100) / previous.total) === Math.floor((next.received * 100) / next.total)
		)
			return;
		for (const listener of browserListeners) listener();
	};
	let closing: Promise<void> | undefined;
	let closed = false;
	let takenOver = false;
	let takingOver: Promise<void> | undefined;
	const startup = new AbortController();
	const assertOpen = () => {
		if (closed || startup.signal.aborted) throw new Error("This computer is closed.");
	};
	const baseWork = new Set<Promise<void>>();
	let proxyWork: Promise<void> = Promise.resolve();
	/** Bring-ups and pushes of the proxy asked for and not yet over: while there is one, the proxy is between two states. */
	let transitions = 0;
	const transition = <T>(operation: () => Promise<T>): Promise<T> => {
		assertOpen();
		transitions++;
		const next = proxyWork.then(() => {
			assertOpen();
			return operation();
		});
		const over = () => {
			transitions--;
		};
		proxyWork = next.then(over, over);
		return next;
	};
	/** The tether to the proxy the last bring-up left told; every push since told it too, or felled the tether. */
	let tied: ReturnType<typeof tether> | undefined;
	const untie = () => {
		tied?.fall();
		tied = undefined;
	};
	/** A push of the config, as the pusher makes it; anything but the proxy told leaves no tether standing. */
	const push = async () => {
		try {
			const pushed = await guarded.egress.configure();
			if (pushed !== "told") untie();
			return pushed;
		} catch (error) {
			untie();
			throw error;
		}
	};
	const loaded = () =>
		(loading ??= canonicalHome(homeArg)
			// opened again (its files went), it retires nothing: an opened one has machines of its own running
			.then((home) => openRuntime(home, { retire: computer === undefined }))
			.then((value) => (computer = value))
			.catch((error: unknown) => {
				loading = undefined;
				throw error;
			}));
	const transport: ProxyTransport = {
		exec: async (args, input, timeout) => {
			const current = await loaded();
			const [program, ...rest] = args;
			if (program === undefined) throw new Error("The computer expects a proxy command.");
			return current.exec(
				{ name: names.proxy, user: "1000:1000", argv: [program, ...rest] },
				input,
				timeout,
				startup.signal,
			);
		},
		running: async () => {
			if (closed) return false;
			const current = await loaded();
			const vm = await current.inspect(names.proxy);
			if (vm === undefined) return false;
			owned(vm, current.home, generation);
			return vm.status === "Running";
		},
		halt: async () => {
			const current = await loaded();
			const vm = await current.inspect(names.proxy);
			if (vm === undefined) return;
			owned(vm, current.home, generation);
			await current.run(["stop", names.proxy], undefined, 30_000);
		},
	};
	const guarded = guardedProxy({ home: homeArg, endpoint, transport });
	const bringUp = async (
		role: keyof typeof names,
		asset: MicrovmAssets["box"],
		manifest: string,
		flags: readonly string[],
		building: () => void,
	) => {
		assertOpen();
		const current = await loaded();
		assertOpen();
		const vmName = names[role];
		const existing = await current.inspect(vmName, startup.signal);
		assertOpen();
		if (existing === undefined) {
			await create(
				current,
				asset,
				manifest,
				vmName,
				[
					"--label",
					`banda.home=${current.home}`,
					"--label",
					"banda.runtime=microvm",
					"--label",
					`banda.generation=${generation}`,
					...flags,
				],
				building,
				startup.signal,
			);
		} else {
			owned(existing, current.home, generation);
			if (existing.config.manifest_digest !== manifest) throw new Error("The computer has a different image.");
			if (existing.status !== "Running") await current.run(["start", vmName], undefined, 120_000, startup.signal);
		}
		const found = existing?.status === "Running";
		const running = await current.inspect(vmName, startup.signal);
		if (running === undefined) throw new Error("The computer disappeared while starting.");
		owned(running, current.home, generation);
		if (running.config.network.ports.length !== 0) throw new Error("The computer must not publish host network ports.");
		assertOpen();
		return found;
	};
	const forward = async (role: "box" | "browser") => {
		assertOpen();
		const current = await loaded();
		assertOpen();
		let bridge = bridges.get(role);
		if (bridge === undefined) {
			bridge = forwarding(current, names.proxy, generation, role, startup.signal);
			bridges.set(role, bridge);
		}
		await bridge.ensure();
		assertOpen();
		return bridge.path;
	};
	const relay = async (role: "box" | "browser") => {
		assertOpen();
		const current = await loaded();
		const check: GuestCommand = {
			name: names[role],
			user: "1000:1000",
			argv: ["/bin/sh", "/banda/proxy-bridge.sh", "--check"],
		};
		try {
			await current.exec(check, undefined, 5_000, startup.signal);
		} catch {
			assertOpen();
			await current.detach(
				{ name: names[role], user: "0:0", argv: ["/bin/sh", "/banda/proxy-bridge.sh"] },
				startup.signal,
			);
			const until = Date.now() + 10_000;
			for (;;) {
				assertOpen();
				try {
					await current.exec(check, undefined, 5_000, startup.signal);
					break;
				} catch (error) {
					if (Date.now() >= until) throw error;
					await new Promise((done) => setTimeout(done, 100));
				}
			}
		}
		assertOpen();
	};
	const confinement = (socket: string, user: number) => [
		"--security",
		"restricted",
		"--user",
		`${user}:${user}`,
		"--workdir",
		"/",
		"--no-net",
		"--vsock",
		`${socket}:23456`,
		...Object.entries(TRUST_ENV).flatMap(([key, value]) => ["--env", `${key}=${value}`]),
	];
	const retirePriorGenerations = () => {
		if (takenOver) return Promise.resolve();
		if (takingOver !== undefined) return takingOver;
		takingOver = (async () => {
			assertOpen();
			const current = await loaded();
			for (const prior of parse(Listing, await current.run(["list", "--format", "json"]))) {
				if (!VM_NAME.test(prior.name) || Object.values(names).includes(prior.name)) continue;
				const vm = await current.inspect(prior.name);
				if (vm === undefined) continue;
				owned(vm, current.home);
				await current.remove(prior.name);
			}
			takenOver = true;
		})().finally(() => {
			takingOver = undefined;
		});
		return takingOver;
	};
	const prepare = async (building: () => void) => {
		assertOpen();
		const current = await loaded();
		assertOpen();
		const storage = await exportsFor(current.home);
		assertOpen();
		await retirePriorGenerations();
		const manifests = {
			box: await image(current, current.assets.box, building, startup.signal),
			proxy: await image(current, current.assets.proxy, building, startup.signal),
		};
		await transition(async () => {
			const found = await bringUp(
				"proxy",
				current.assets.proxy,
				manifests.proxy,
				[
					"--memory",
					"512M",
					"--cpus",
					"1",
					"--user",
					"1000:1000",
					"--net-rule",
					"allow@public,allow@dns",
					"--net-default-ingress",
					"deny",
					...["ca", "trust", "kept"].flatMap((directory) => [
						"--mount-dir",
						`${join(storage, "proxy", directory)}:/${directory}:uid=1000,gid=1000`,
					]),
				],
				building,
			);
			// a guard that answers is asked once: this runs before every command
			let answering = false;
			try {
				answering = await proxyReady(transport);
			} finally {
				// a proxy started here, or one that cannot say it is there, is not the one a tether was to
				if (!found || !answering) untie();
			}
			if (!answering) {
				// A VM keeps its files through a stop, the config it was last told among them: it is told what the store
				// says now before its guard listens, so the guard never serves what it was told before it went.
				if ((await push()) !== "told") throw new Error("The computer's network guard could not be configured.");
				await current.detach(
					{ name: names.proxy, user: "1000:1000", argv: ["/usr/local/bin/python3", "/banda/start.py"] },
					startup.signal,
				);
				const deadline = Date.now() + 30_000;
				while (!(await proxyReady(transport))) {
					assertOpen();
					if (Date.now() >= deadline) throw new Error("The computer's network guard did not start.");
					await new Promise((done) => setTimeout(done, 150));
				}
			}
			if ((await push()) !== "told") throw new Error("The computer's network guard could not be configured.");
			assertOpen();
			if (tied?.fallen() !== false) tied = tether(current, names.proxy);
		});
		const socket = await forward("box");
		await bringUp(
			"box",
			current.assets.box,
			manifests.box,
			[
				"--memory",
				"4G",
				"--cpus",
				"2",
				...confinement(socket, 1000),
				...["workspace", "work", "tools"].flatMap((directory) => [
					"--mount-dir",
					`${join(storage, directory)}:/${directory}:uid=1000,gid=1000`,
				]),
				"--mount-dir",
				`${join(storage, "proxy", "trust")}:/etc/ssl/certs:ro,uid=1000,gid=1000`,
			],
			building,
		);
		await relay("box");
	};
	const ensure = (building = () => {}, shutdown?: AbortSignal): Promise<void> => {
		const abort = () => startup.abort();
		if (shutdown?.aborted) abort();
		else shutdown?.addEventListener("abort", abort, { once: true });
		const work = prepare(building).catch((error: unknown) => {
			// the runtime's files went from under it: the next start opens it again, as a restart would. Its machines
			// of this generation run on with no runtime that knows them, over the same folders the new ones mount: they
			// are stopped first, and only they (their names are this daemon's alone)
			if (error instanceof StaleRuntime) {
				if (computer !== undefined) kill(machinesOf(computer.cache, Object.values(names)));
				// its browser's machine among them: ready no more, it is prepared again on its next use
				if (browserState.state === "ready") browserSet({ state: "idle" });
				loading = undefined;
			}
			throw error;
		});
		baseWork.add(work);
		const settled = () => {
			baseWork.delete(work);
			shutdown?.removeEventListener("abort", abort);
		};
		work.then(settled, settled);
		return work;
	};
	const ensureBrowser = () => {
		assertOpen();
		if (browserBringing !== undefined) return browserBringing;
		browserSet({ state: "preparing", phase: "checking" });
		browserBringing = (async () => {
			const current = await loaded();
			assertOpen();
			const asset = await downloadMicrovmBrowser({
				home: current.home,
				browser: current.assets.browser,
				signal: startup.signal,
				progress: (progress) => {
					if (!closed) browserSet({ state: "preparing", phase: "downloading", ...progress });
				},
			});
			assertOpen();
			browserSet({ state: "preparing", phase: "starting" });
			const manifest = await image(current, asset, () => {}, startup.signal);
			assertOpen();
			const storage = join(current.home, "computer");
			await directory(join(storage, "browser"));
			const socket = await forward("browser");
			await bringUp(
				"browser",
				asset,
				manifest,
				[
					"--memory",
					"2G",
					"--cpus",
					"2",
					...confinement(socket, BROWSER_UID),
					"--mount-dir",
					`${join(storage, "browser")}:/browser:uid=${BROWSER_UID},gid=${BROWSER_UID}`,
					"--mount-dir",
					`${join(storage, "proxy", "trust")}:/etc/ssl/certs:ro,uid=1000,gid=1000`,
				],
				() => {},
			);
			await relay("browser");
			assertOpen();
			browserSet({ state: "ready" });
		})()
			.catch((error: unknown) => {
				if (!closed)
					browserSet({ state: "failed", problem: error instanceof BrowserDownloadError ? error.problem : "startup" });
				throw error;
			})
			.finally(() => {
				browserBringing = undefined;
			});
		return browserBringing;
	};
	return {
		kind: "microvm",
		workspace: "/workspace",
		attachments: "/work/attachments",
		command: [process.execPath, launcher, "env", homeArg, names.box],
		egress: {
			...guarded.egress,
			source: (from) =>
				guarded.egress.source(
					() =>
						new Promise((resolve, reject) => {
							assertOpen();
							const abort = () => reject(new Error("This computer is closed."));
							startup.signal.addEventListener("abort", abort, { once: true });
							Promise.resolve()
								.then(() => {
									assertOpen();
									return from();
								})
								.then(resolve, reject)
								.finally(() => startup.signal.removeEventListener("abort", abort));
						}),
				),
			configure: async () =>
				transition(async () => {
					await retirePriorGenerations();
					return push();
				}),
		},
		browser: {
			prepare: ensureBrowser,
			state: () => browserState,
			watch: (listener) => {
				browserListeners.add(listener);
				return () => browserListeners.delete(listener);
			},
			forAgent: (agent) => ({
				...guarded.browser(agent),
				command: async () => {
					if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(agent)) throw new Error("Invalid computer browser identifier.");
					await ensureBrowser();
					assertOpen();
					return [process.execPath, launcher, "browser", homeArg, names.browser, agent];
				},
			}),
		},
		ensure,
		// the workspace is a folder of the home's computer storage, made at its first bring-up (`image`)
		exists: () => computerWorkspaceExists(homeArg),
		intact: () =>
			!closed &&
			!startup.signal.aborted &&
			transitions === 0 &&
			tied?.stands() === true &&
			[...bridges.values()].every((bridge) => bridge.listening()),
		close: () =>
			(closing ??= (async () => {
				closed = true;
				untie();
				browserSet({ state: "idle" });
				startup.abort();
				await Promise.allSettled(baseWork);
				await browserBringing?.catch(() => undefined);
				await loading?.catch(() => undefined);
				await takingOver?.catch(() => undefined);
				await proxyWork;
				untie();
				if (computer === undefined) return;
				let failure: unknown;
				for (const operation of [
					() => computer?.remove(names.browser),
					() => computer?.remove(names.box),
					...[...bridges.values()].map((bridge) => () => bridge.close()),
					() => computer?.remove(names.proxy),
				]) {
					try {
						await operation();
					} catch (error) {
						failure ??= error;
					}
				}
				if (failure !== undefined) throw failure;
			})()),
	};
}

/** The trusted launch entry, shared by the source and compiled command prefixes. */
export async function launchMicrovm(argv: readonly string[]): Promise<void> {
	const [mode, homeArg, name, ...args] = argv;
	if (homeArg === undefined || name === undefined || !VM_NAME.test(name) || name.endsWith("-proxy"))
		throw new Error("Invalid computer command identifiers.");
	const home = await canonicalHome(homeArg);
	const computer = await openRuntime(home, { launching: true });
	const vm = await computer.inspect(name);
	if (vm === undefined || vm.status !== "Running") throw new Error("The computer is not running.");
	const generation = VM_NAME.exec(name)?.[1];
	if (generation === undefined) throw new Error("Invalid computer generation.");
	owned(vm, home, generation);
	if (vm.config.network.ports.length !== 0) throw new Error("The computer must not publish host network ports.");
	let command: GuestCommand;
	if (mode === "env") {
		if (name.endsWith("-browser")) throw new Error("The browser VM cannot run agent commands.");
		if (args.length !== 3 || args[0] !== "serve" || args[1] !== "--token" || !/^[a-f0-9]{32}$/.test(args[2] ?? ""))
			throw new Error("The computer expects pi-env serve with its connection token.");
		command = { name, user: "1000:1000", argv: ["/usr/local/bin/pi-env", ...args] };
	} else if (mode === "browser") {
		if (!name.endsWith("-browser")) throw new Error("The command VM cannot run the browser.");
		const [agent] = args;
		if (args.length !== 1 || agent === undefined || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(agent))
			throw new Error("Invalid computer browser identifier.");
		command = {
			name,
			user: `${BROWSER_UID}:${BROWSER_UID}`,
			argv: ["/bin/sh", "-c", browserStart({ agent, proxy: endpoint, trust: TRUST })],
		};
	} else throw new Error("Unknown computer command.");
	const child = computer.stream(command);
	child.stdout.pipe(process.stdout);
	child.stderr.pipe(process.stderr);
	process.stdin.pipe(child.stdin);
	child.stdin.on("error", () => {});
	let stopping: NodeJS.Timeout | undefined;
	const end = () => {
		process.stdin.unpipe(child.stdin);
		child.stdin.end();
		stopping ??= setTimeout(() => child.kill("SIGKILL"), 2_000);
		stopping.unref();
	};
	process.stdin.once("end", end);
	process.once("SIGINT", end);
	process.once("SIGTERM", end);
	try {
		await new Promise<void>((done, reject) => {
			child.once("error", reject);
			child.once("close", (code) => {
				process.exitCode = code ?? 1;
				done();
			});
		});
	} finally {
		clearTimeout(stopping);
		process.stdin.unpipe(child.stdin);
		process.stdin.off("end", end);
		process.off("SIGINT", end);
		process.off("SIGTERM", end);
		process.stdin.destroy();
	}
}

/**
 * Only abandoned runtimes of this OS user, bound to their exact absent home, are swept; with `within`, only those whose
 * home is under one of those roots (as `sweepBoxes`). How many homes' it removed.
 *
 * A home's runtime files went with the home, so its machines are found by the variable they were started with, the
 * home's own link as `MSB_HOME`, stopped, and the link removed. An earlier version's real folder under the link's
 * name is retired as opening the computer retires it (`retireEarlier`): its machines stopped the same way, then it.
 */
export async function sweepMicrovmBoxes({ within: roots }: { within?: readonly string[] } = {}): Promise<number> {
	if (microvmTarget(process) === undefined) return 0;
	const entries = await readdir(cacheRoot, { withFileTypes: true });
	let swept = 0;
	for (const entry of entries) {
		if (!entry.name.startsWith(cachePrefix) || !(entry.isDirectory() || entry.isSymbolicLink())) continue;
		const link = join(cacheRoot, entry.name);
		try {
			const stat = await lstat(link);
			if (stat.uid !== uid) continue;
			let home: string;
			if (stat.isSymbolicLink()) {
				const target = await readlink(link);
				if (!isAbsolute(target) || !target.endsWith(`/${FILES}`)) continue;
				home = target.slice(0, -FILES.length - 1);
			} else if (stat.isDirectory()) {
				home = parse(CacheHome, await readFile(join(link, "home.json"), "utf8")).home;
			} else continue;
			if (!isAbsolute(home) || linkPath(home) !== link) continue;
			if (roots !== undefined && !within(home, roots)) continue;
			if ((await lstat(home).catch(absent)) !== undefined) continue;
			if (stat.isSymbolicLink()) {
				for (const pid of machinesOf(link))
					try {
						process.kill(pid, "SIGKILL");
					} catch {
						// gone already
					}
				await rm(link, { force: true });
			} else await retireEarlier(home);
			swept += 1;
		} catch {
			// A missing bundle or unreadable/foreign runtime authorizes no process or byte deletion.
		}
	}
	return swept;
}

/**
 * The machines the runtime started with `link` as their MSB_HOME: processes carrying it in their environment, each
 * running the runtime's `machine` for one of banda's computers. A command line that only mentions the link is not one.
 * With `named`, only the machines of those names.
 */
function machinesOf(link: string, named?: readonly string[]): number[] {
	return marked(link, "MSB_HOME").filter((pid) => {
		try {
			const args = execFileSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf8" }).trim();
			const machine =
				/(?:^|\/)msb machine --name (banda-microvm-[a-f0-9]{10}-[a-f0-9]{12}(?:-proxy|-browser)?)(?:\s|$)/.exec(args);
			return machine !== null && (named === undefined || named.includes(machine[1] ?? ""));
		} catch {
			return false;
		}
	});
}

/** Every computer of the runtime's home, then its files; none at all when one it lists is not the home's own. */
async function removeComputers(current: Runtime): Promise<void> {
	const listed = parse(Listing, await current.run(["list", "--format", "json"]));
	if (listed.some((item) => !VM_NAME.test(item.name)))
		throw new Error("Refusing a computer runtime that lists another program's machines.");
	for (const item of listed) {
		const vm = await current.inspect(item.name);
		if (vm !== undefined) owned(vm, current.home);
	}
	for (const item of listed) await current.remove(item.name);
	if (current.files !== current.cache) await rm(current.files, { recursive: true, force: true });
	await rm(current.cache, { recursive: true, force: true });
}

/**
 * The computers of `home`, which exists, for tests and diagnostics: those the runtime lists for it, a command run in
 * one as a user (to its end, or streamed), one removed, or all of them with the cache (as `removeContainerBox` is to the container). It starts
 * none, and reaches no other home's: each is checked as the home's own first.
 */
export async function homeComputers(home: string) {
	const current = await openRuntime(await canonicalHome(home));
	const own = async (name: string) => {
		const vm = await current.inspect(name);
		if (vm === undefined) throw new Error(`No computer ${name}.`);
		owned(vm, current.home);
		return vm;
	};
	return {
		list: async () =>
			parse(Listing, await current.run(["list", "--format", "json"])).filter((item) => VM_NAME.test(item.name)),
		status: async (name: string) => (await own(name)).status,
		exec: async (name: string, argv: readonly [string, ...string[]], user = "1000:1000", input?: string) => {
			await own(name);
			return current.exec({ name, user, argv }, input, 120_000);
		},
		stream: async (name: string, argv: readonly [string, ...string[]], user = "1000:1000") => {
			await own(name);
			return current.stream({ name, user, argv });
		},
		remove: async (name: string) => {
			await own(name);
			await current.remove(name);
		},
		removeAll: () => removeComputers(current),
	};
}
