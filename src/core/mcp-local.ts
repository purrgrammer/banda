/**
 * Local MCP servers (DESIGN.md "Connections"): a command the owner gave, run by the daemon on this computer with the
 * owner's access, spoken to over stdio through pi-mcp. Starting one can take seconds (`npx` fetches its package), so
 * each local connection keeps one live process, started at its first call and shared by every call after: closed
 * once idle, started again after it stopped or failed, and closed when its record changes, when it is removed and
 * when the daemon stops.
 *
 * It gets no variable of the daemon's but the few a command needs to be found and run (its model keys stay out), and
 * the owner's own: the values they said are not secret, from its record, and its secrets, read from where they are
 * kept as credentials. A variable that changes what runs is never given (`changesWhatRuns`). What it says on stderr
 * is kept, bounded, for the owner's error, with every secret banda keeps hidden in it, as in a server's answers.
 *
 * Before it is spawned, a marker is recorded under `run/mcp/` and set in its environment, which everything it starts
 * inherits; once it runs, its process group is recorded beside the marker. A daemon killed outright closes nothing,
 * and the next start kills what is recorded there (`sweepLocalServers`): the processes carrying the marker, and the
 * group only while a recorded member is still the process it was, so a number the system gave to another process
 * since is never killed.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { McpClient, StdioTransport } from "@earendil-works/pi-mcp";
import { type LocalCommand, secrets, serverEnvOf } from "./connections.ts";
import { homeIdentity } from "./home-identity.ts";
import { changesWhatRuns, expandArgs } from "./mcp-command.ts";
import { killGroups, killMarked, type ProcessGroup, treeGroups } from "./processes.ts";
import { scrub } from "./scrub.ts";

/** What a local server's answer may weigh: as much as a remote one's (`mcp-remote.ts`). */
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
/** What is kept of its stderr, for an error. */
const MAX_STDERR_BYTES = 16 * 1024;
/** The version a server is started at before its record exists (`adopt` gives it the record's). */
export const PROBE = "probe-";
/** How long a server stays up with no call, by default. */
export const IDLE_MS = 10 * 60_000;
/** How long a server has to start and answer `initialize`: `npx` fetching a package cold takes seconds. */
const START_MS = 120_000;

/**
 * The variables a local server gets from the daemon's environment, as a command in the host box does
 * (`src/box/host.ts`), with HOME: every other one, the daemon's model keys among them, is left out.
 */
const PASSED = ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "SHELL", "USER", "LOGNAME", "TMPDIR", "TZ"] as const;

/** The variable every process a local server starts carries, and its value: the marker its record names. */
export const LOCAL_MARKER = "BANDA_MCP";

/**
 * The environment a local server starts with: the daemon's few passed variables, then the owner's own, never one that
 * changes what runs (a record is checked when it is added; this holds whatever a file kept says), then its marker.
 */
export function localEnv(
	own: { readonly [name: string]: string },
	from: NodeJS.ProcessEnv = process.env,
	marker?: string,
): { [name: string]: string } {
	const env: { [name: string]: string } = { HOME: homedir() };
	for (const name of PASSED) {
		const value = from[name];
		if (value !== undefined) env[name] = value;
	}
	for (const [name, value] of Object.entries(own)) if (!changesWhatRuns(name)) env[name] = value;
	return marker === undefined ? env : { ...env, [LOCAL_MARKER]: marker };
}

/**
 * What `run/mcp/<connection>.json` says: the identity of the home whose daemon spawned it (`homeIdentity`: a copy of
 * the home carries the file, never the processes; none from a build before records said it), the marker its
 * processes carry, and the groups they were seen in.
 */
type Recorded = { readonly home?: string; readonly marker: string; readonly groups: readonly ProcessGroup[] };

const runDir = (home: string) => join(home, "run", "mcp");

/** A file name for connection `name`'s record: names are lowercase words and dashes, so this is the name. */
const recordPath = (home: string, name: string) => join(runDir(home), `${name}.json`);

/** Record connection `name`'s server, whole or not at all: written aside, then renamed over the last. */
function record(home: string, name: string, recorded: Recorded): void {
	mkdirSync(runDir(home), { recursive: true, mode: 0o700 });
	const path = recordPath(home, name);
	const temp = `${path}.${process.pid}.tmp`;
	writeFileSync(temp, JSON.stringify(recorded), { mode: 0o600 });
	renameSync(temp, path);
}

function unrecord(home: string, name: string, marker: string): void {
	const path = recordPath(home, name);
	try {
		// a newer process of the same connection recorded itself since: its record stays
		if ((JSON.parse(readFileSync(path, "utf8")) as Recorded).marker !== marker) return;
	} catch {
		return;
	}
	rmSync(path, { force: true });
}

/**
 * At start, before any local server runs: every process group a daemon of this home before this one recorded and did
 * not close (it was killed), killed while a recorded member is still the process it was, then the records forgotten.
 */
export function sweepLocalServers(home: string, log: (line: string) => void = () => {}): void {
	let files: string[];
	try {
		files = readdirSync(runDir(home));
	} catch {
		return;
	}
	const found: Recorded[] = [];
	const identity = homeIdentity(home);
	for (const file of files) {
		const path = join(runDir(home), file);
		try {
			if (file.endsWith(".json")) {
				const recorded = JSON.parse(readFileSync(path, "utf8")) as Recorded;
				// another home's record (this home is a copy of it), or one an earlier build wrote with no home (which home's
				// it is cannot be known), names processes this daemon may not own: never killed, and kept. The file is the
				// connection's own, written over when its server next starts here
				if (recorded.home !== identity) continue;
				if (typeof recorded.marker === "string" && Array.isArray(recorded.groups)) found.push(recorded);
			}
		} catch {
			// a temporary file a killed daemon left: the record it was to replace, if any, is read on its own
		}
		rmSync(path, { force: true });
	}
	const groups = found.flatMap((recorded) => recorded.groups);
	// the groups first, by their members' start times; then whatever carries a marker and left its group
	let killed = killGroups(groups);
	for (const recorded of found) killed += killMarked(recorded.marker, LOCAL_MARKER);
	// a server that closed when its daemon's end of stdin did leaves a record and nothing to stop
	if (killed === 0) return;
	log(`connections: stopped what ${found.length === 1 ? "a local server" : "local servers"} left running`);
}

/** A transport that says its process's id once it is spawned, before anything is sent to it. */
class RecordedTransport extends StdioTransport {
	readonly #spawned: (pid: number) => void;

	constructor(spawned: (pid: number) => void, options: ConstructorParameters<typeof StdioTransport>[0]) {
		super(options);
		this.#spawned = spawned;
	}

	override async start(): Promise<void> {
		await super.start();
		if (this.pid !== undefined) this.#spawned(this.pid);
	}
}

/** Why a local server could not be reached, in words: what it said on stderr, never a value of its environment. */
export class LocalServerError extends Error {}

type Live = {
	version: string;
	readonly client: McpClient;
	readonly transport: StdioTransport;
	/** Settles once it answered `initialize`, or failed to. */
	readonly ready: Promise<void>;
	/** Every secret banda keeps, its environment's among them: what its error never says. */
	readonly secrets: readonly string[];
	/** The marker its processes carry, which its record names. */
	readonly marker: string;
	busy: number;
	idle?: NodeJS.Timeout;
	closed: boolean;
};

export type LocalServersOptions = {
	readonly home: string;
	/** How long a server stays up with no call. */
	readonly idleMs?: number;
	readonly log?: (line: string) => void;
	/** The daemon's environment, which a server takes the passed variables of. */
	readonly env?: NodeJS.ProcessEnv;
	/** Each process started, for tests. */
	readonly started?: (name: string, pid: number) => void;
	/** Fault injection at its effect boundaries (test/fault/): `local:marked`, its marker recorded, before the spawn. */
	readonly fault?: (point: string) => void;
};

export type LocalServers = ReturnType<typeof openLocalServers>;

/** The live local servers of one daemon, by connection. */
export function openLocalServers(options: LocalServersOptions) {
	const { home } = options;
	// read once, as the daemon starts under its lock, as the harness does: one identity for the daemon's life
	const identity = homeIdentity(home);
	const idleMs = options.idleMs ?? IDLE_MS;
	const say = options.log ?? (() => {});
	const live = new Map<string, Live>();
	let closing = false;

	const tailOf = (transport: StdioTransport, secrets: readonly string[]) => {
		const said = saidOf(scrub(transport.stderr, secrets));
		return said === "" ? "" : `; it said: ${said}`;
	};

	/** Why `error` stopped a server from answering, in the owner's words, its environment's values hidden. */
	const wordsOf = (error: unknown, entry: Live, command: string): string => {
		const code = (error as NodeJS.ErrnoException | undefined)?.code;
		if (code === "ENOENT") return `"${command}" was not found on this computer (its PATH)`;
		if (code === "EACCES") return `"${command}" may not be run here`;
		const said = saidOf(scrub(entry.transport.stderr, entry.secrets));
		// what the server said is why; the transport's own words ("connection closed") only say that it stopped
		if (said !== "") return `${command} said: ${said}`;
		return scrub(error instanceof Error ? error.message : String(error), entry.secrets);
	};

	function stopEntry(name: string, entry: Live): Promise<void> {
		if (live.get(name) === entry) live.delete(name);
		clearTimeout(entry.idle);
		if (entry.closed) return Promise.resolve();
		entry.closed = true;
		return entry.client
			.close()
			.catch(() => undefined)
			.finally(() => unrecord(home, name, entry.marker));
	}

	async function start(name: string, version: string, local: LocalCommand): Promise<Live> {
		const kept = (await serverEnvOf(home, name)) ?? {};
		const shown = local.shown ?? {};
		const missing = local.env.filter((variable) => shown[variable] === undefined && kept[variable] === undefined);
		if (missing.length > 0)
			throw new LocalServerError(
				`the value of ${missing.join(", ")} is not kept: remove the connection and add it again`,
			);
		const own = Object.fromEntries(
			local.env.map((variable) => [variable, (shown[variable] ?? kept[variable]) as string]),
		);
		// the same secrets, at the same length, a server's answers are cleaned of: its own, kept before it starts, too
		const hidden = await secrets(home);
		// recorded before it is spawned: a daemon killed at any moment after leaves a marker the next start finds
		const marker = `${name}-${randomUUID()}`;
		record(home, name, { home: identity, marker, groups: [] });
		options.fault?.("local:marked");
		const keep = (pid: number) => {
			const groups = treeGroups(pid).filter((group) => group.id === pid);
			if (groups.length > 0) record(home, name, { home: identity, marker, groups });
		};
		const transport = new RecordedTransport(
			(pid) => {
				options.started?.(name, pid);
				keep(pid);
			},
			{
				command: local.command,
				// a secret an argument needs is written as ${NAME} and comes from the environment kept for it
				args: expandArgs(local.args, own),
				// the owner's home, as a terminal opens in: never a folder anything in the box wrote
				cwd: homedir(),
				env: localEnv(own, options.env, marker),
				inheritEnv: false,
				stderr: "pipe",
				maxMessageBytes: MAX_MESSAGE_BYTES,
				maxStderrBytes: MAX_STDERR_BYTES,
			},
		);
		const client = new McpClient({ name: "banda", version: "0.1.0", requestTimeoutMs: 60_000 });
		let entry!: Live;
		const ready = (async () => {
			const timeout = setTimeout(() => void client.close().catch(() => undefined), START_MS);
			try {
				await client.connect(transport);
			} catch (error) {
				await stopEntry(name, entry);
				throw new LocalServerError(wordsOf(error, entry, local.command));
			} finally {
				clearTimeout(timeout);
			}
			// again once it answered: what a wrapper such as npx started in its group since is recorded too
			const pid = transport.pid;
			if (pid !== undefined && !entry.closed) keep(pid);
		})();
		entry = { version, client, transport, ready, secrets: hidden, marker, busy: 0, closed: false };
		ready.catch(() => undefined);
		// it stopped on its own, or failed: the next call starts it again
		client.onClose(() => {
			if (live.get(name) === entry) live.delete(name);
			clearTimeout(entry.idle);
			if (!entry.closed) {
				entry.closed = true;
				unrecord(home, name, marker);
				if (!closing) say(`connections: ${name}'s local server stopped${tailOf(transport, hidden)}`);
			}
		});
		client.onError(() => {});
		return entry;
	}

	/** Starts under way, by connection: calls at the same moment share one process. */
	const starting = new Map<string, Promise<Live>>();

	/** Connection `name`'s live server at `version`: the one running, the one starting, or one started now. */
	async function entryFor(name: string, version: string, local: LocalCommand): Promise<Live> {
		for (;;) {
			if (closing) throw new LocalServerError("the daemon is stopping");
			const entry = live.get(name);
			if (entry !== undefined && !entry.closed && entry.version === version) return entry;
			if (entry !== undefined) await stopEntry(name, entry);
			let pending = starting.get(name);
			if (pending === undefined) {
				pending = start(name, version, local)
					.then((started) => {
						live.set(name, started);
						return started;
					})
					.finally(() => starting.delete(name));
				starting.set(name, pending);
			}
			const started = await pending;
			if (started.version === version) return started;
		}
	}

	/**
	 * Run `call` against connection `name`'s server, at record version `version`: the live one, or one started now. A
	 * server of another version is closed first. Its error says what the server said, its environment hidden.
	 */
	async function session<T>(
		name: string,
		version: string,
		local: LocalCommand,
		signal: AbortSignal | undefined,
		call: (client: McpClient) => Promise<T>,
	): Promise<T> {
		const used = await entryFor(name, version, local);
		used.busy++;
		clearTimeout(used.idle);
		try {
			await abortable(used.ready, signal);
			return await call(used.client);
		} catch (error) {
			if (error instanceof LocalServerError || signal?.aborted) throw error;
			throw new LocalServerError(wordsOf(error, used, local.command));
		} finally {
			used.busy--;
			if (used.busy === 0 && !used.closed)
				used.idle = setTimeout(() => void stopEntry(name, used), idleMs).unref() as NodeJS.Timeout;
		}
	}

	/** The server started at version `from` is connection `name`'s at version `to`: the record it was started for. */
	const adopt = (name: string, from: string, to: string): void => {
		const entry = live.get(name);
		if (entry !== undefined && entry.version === from) entry.version = to;
	};

	/** Close connection `name`'s server, if one runs. */
	const stop = async (name: string): Promise<void> => {
		const entry = live.get(name);
		if (entry !== undefined) await stopEntry(name, entry);
	};

	/** Close every server not of a connection in effect at the version it has now: one changed or removed. */
	const retire = async (inEffect: { readonly [name: string]: string }): Promise<void> => {
		await Promise.all(
			[...live.entries()]
				// a server being tried before its record exists is not out of effect: it is not in it yet
				.filter(([name, entry]) => !entry.version.startsWith(PROBE) && inEffect[name] !== entry.version)
				.map(([name, entry]) => stopEntry(name, entry)),
		);
	};

	/** The daemon stops: every server closed, as its transport closes one (stdin, then SIGTERM, then SIGKILL). */
	const close = async (): Promise<void> => {
		closing = true;
		// a start under way joins `live` once it settles: wait for it, or its process outlives the daemon's close
		await Promise.allSettled(starting.values());
		await Promise.all([...live.entries()].map(([name, entry]) => stopEntry(name, entry)));
	};

	/** The live servers' process ids, by connection, for tests. */
	const pids = (): { [name: string]: number | undefined } =>
		Object.fromEntries([...live.entries()].map(([name, entry]) => [name, entry.transport.pid]));

	return { session, adopt, stop, retire, close, pids };
}

/**
 * What a server's stderr says went wrong, in one line: its last error, without a stack's frames, the fields printed
 * after it or an error class's prefix ("Failed to connect to NWC wallet: Invalid URL"); else its last line. The frames
 * name paths on this computer and say nothing the owner can act on.
 */
export function saidOf(stderr: string): string {
	const lines = stderr
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "" && !/^at\s/.test(line) && !/^[{}[\]],?$/.test(line) && !/^\w+: .*,$/.test(line));
	const last = [...lines].reverse().find((line) => /error/i.test(line)) ?? lines.at(-1) ?? "";
	return last
		.replace(/^(\w*Error: )+/, "")
		.replace(/^MCP error -?\d+: /, "")
		.replace(/\s*\{$/, "")
		.slice(0, 300);
}

/** `promise`, or the abort: a caller that stopped waiting leaves a start shared by others running. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
	if (signal === undefined) return promise;
	if (signal.aborted) return Promise.reject(signal.reason);
	return new Promise<T>((resolve, reject) => {
		const aborted = () => reject(signal.reason);
		signal.addEventListener("abort", aborted, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", aborted);
				resolve(value);
			},
			(error: unknown) => {
				signal.removeEventListener("abort", aborted);
				reject(error);
			},
		);
	});
}
