/**
 * The box (DESIGN.md "The box"): the agents' computer, a container. The daemon reaches it through pi-env's daemon over
 * one connection, so the box is only its setup (`ensure`) and the command that starts pi-env in it. Its network is the
 * egress proxy's, when it has one; inside, tools run freely.
 */

import { randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { RemoteExecutionEnv } from "@earendil-works/pi-env";
import type { EgressControl } from "../core/egress.ts";
import type { PreparedBrowser } from "./browser-preparation.ts";
import { BoxConnection } from "./connection.ts";
import { containerBox, dockerReady } from "./container.ts";
import type { Pushed } from "./egress-config.ts";
import { hostBox } from "./host.ts";
import { microvmBox } from "./microvm.ts";
import { microvmTarget } from "./microvm-assets.ts";
import { type ComputerProblem, problemOf } from "./problem.ts";

/** What the daemon tells the egress proxy: whose logins it trusts, credentials, and what goes straight through. */
export type EgressConfig = {
	/** The key proxy logins are marked with (hex). */
	readonly key: string;
	/** Forges whose git fetches (a POST to upload-pack) the proxy reads; elsewhere such a POST is a write. */
	readonly git?: readonly string[];
	/** The daemon's own port, never reached. */
	readonly daemonPort?: number;
	/** Credentials set at the proxy for a host, never in the box. */
	readonly credentials: readonly {
		readonly host: string;
		readonly header: string;
		readonly value: string;
		readonly scheme?: "http";
	}[];
	/**
	 * The hosts the owner allowed, by chat, for the agent each chat runs (`permittedHosts`): a chat's writes there go
	 * straight through, a credential its command set included; none carrying one of its own to a host `credentials`
	 * sets the owner's for, and never the browser's.
	 */
	readonly permitted?: { readonly [chat: string]: readonly string[] };
	/** The generation of this config, which the proxy never goes back from (set by the push). */
	readonly generation?: number;
	/** Each agent's browser's tabs, by chat: whether the owner holds each. A stamped request is its tab's chat's. */
	readonly browsers?: {
		readonly [agent: string]: { readonly tabs: { readonly [chat: string]: { readonly owner: boolean } } };
	};
};

/** The box's egress proxy, as the daemon drives it. */
export type BoxEgress = EgressControl & {
	/** The environment that sends a command of `chat` (0: nobody's, the daemon's own listing, which only reads) through the proxy as itself. */
	env(chat: number): Record<string, string>;
	/** Where the config comes from; it is pushed at every bring-up of the box and by `configure`. */
	source(from: () => Promise<Omit<EgressConfig, "key">>): void;
	/**
	 * Push the config now, after any push before it, read from the store at its turn: resolved once the proxy has it, or
	 * was stopped because it could not be told; thrown only when it could be neither.
	 */
	configure(): Promise<Pushed>;
	/** The chats with held or sent receipts the daemon has not taken yet (`sweepReceipts`). */
	receiptChats(ctx: Context): Promise<readonly number[]>;
	/** Let one browser write of `chat` with this hash through the proxy, once. */
	pass(chat: number, hash: string): Promise<void>;
};

/** How a box is made. */
export type BoxSetup = {
	readonly kind: BoxKind;
	/** The workspace, in the box's own paths. */
	readonly workspace: string;
	/** Where attachments that came in are written, outside the workspace. */
	readonly attachments: string;
	/** Bring up the base runtime, reporting image preparation and accepting the box's shutdown signal. */
	ensure(building?: () => void, shutdown?: AbortSignal): Promise<void>;
	/**
	 * Whether its workspace has ever been made (host: the folder; computer: its folder in the home; container: its
	 * volume), asked without bringing anything up. A workspace that never existed holds nothing to read, so a read of
	 * its files can answer "none" at once rather than wait for a bring-up; absent, nothing is known and every read waits.
	 */
	exists?(): Promise<boolean>;
	/**
	 * Whether what leaves the box still goes through what the last bring-up left: a native computer's proxy, the one
	 * that was told then and every time since, with no change to it under way. Asked at no cost, and false whenever
	 * that is not known; absent for a box that has no such thing to say.
	 */
	intact?(): boolean;
	/** The command that starts pi-env in the box, before its own `serve` arguments. */
	readonly command: readonly string[];
	/** Its egress proxy, when its network is closed but for one; a box without one is a test's. */
	readonly egress?: BoxEgress;
	readonly browser?: PreparedBrowser;
	/** Release owned runtime resources after pi-env stops; retain persistent files. */
	close?(): Promise<void>;
};

/**
 * Whether the box is up, as its last bring-up went: `building` while its image is built (the first run), `offline` with
 * its `problem` (`problem.ts`), set where the failure was born, rather than any fallback. `why` is the failure's own
 * message, for the log and a developer: never words for the owner.
 */
export type BoxState =
	| { readonly state: "starting" | "building" | "up" }
	| { readonly state: "offline"; readonly problem: ComputerProblem; readonly why: string };

export type Box = {
	readonly workspace: string;
	readonly kind: BoxKind;
	readonly attachments: string;
	readonly egress?: BoxEgress;
	readonly browser?: PreparedBrowser;
	/** Bring it up, if it is not; what failed, thrown. */
	ensure(): Promise<void>;
	/** Whether its workspace has ever been made (`BoxSetup.exists`), without bringing it up; true once it has been. */
	exists(): Promise<boolean>;
	/**
	 * Repair it before a new effect on something already open in it, where part of it can go while the rest stays up
	 * (a native computer's proxy); absent for a box whose loss ends its connection, which costs such an effect nothing.
	 * A computer that is up and intact (`BoxSetup.intact`) is left as it is; any other is brought up again, whole.
	 */
	readonly recover?: () => Promise<void>;
	/** The box as an `ExecutionEnv`, at `cwd` (default the workspace), with `env` added to every command's environment. */
	env(cwd?: string, env?: Record<string, string>): ExecutionEnv;
	/** Bring it up now rather than at the first tool call; its failure is logged, and the next use tries again. */
	warm(): void;
	/**
	 * Bring it up now, as the owner asked, when it is offline: `starting` until it is up or offline again. Nothing new
	 * when it is up or already on its way. Settles, never rejecting, once that attempt (or the one under way) is over.
	 */
	start(): Promise<void>;
	/** How its last bring-up went. */
	state(): BoxState;
	/** Told whenever its state changes. */
	watch(listener: () => void): () => void;
	/** Stop pi-env and release owned runtime resources; persistent files remain. */
	close(): Promise<void>;
};

export function openBox(setup: BoxSetup, log: (line: string) => void): Box {
	const filesystemId = setup.kind === "host" ? "node:local" : `banda:box:${randomUUID()}`;
	let running: Promise<void> | undefined;
	let state: BoxState = { state: "starting" };
	const listeners = new Set<() => void>();
	// while offline, it tries again now and then, so the app says when it is back without waiting for a tool call
	let retry: NodeJS.Timeout | undefined;
	let closed = false;
	let closing: Promise<void> | undefined;
	const shutdown = new AbortController();
	const set = (next: BoxState) => {
		clearTimeout(retry);
		if (next.state === "offline" && !closed) {
			retry = setTimeout(() => void ensure().catch(() => undefined), RETRY_OFFLINE_MS);
			retry.unref();
		}
		if (JSON.stringify(next) === JSON.stringify(state)) return;
		state = next;
		for (const listener of listeners) listener();
	};
	// one bring-up at a time, and a fresh one at every start of pi-env: a lost connection may mean the box went away
	const ensure = (): Promise<void> => {
		if (closed) return Promise.reject(new Error("The computer is closed"));
		if (running !== undefined) return running;
		running = setup
			.ensure(() => set({ state: "building" }), shutdown.signal)
			.then(
				() => {
					if (closed) throw new Error("The computer is closed");
					set({ state: "up" });
				},
				(error: unknown) => {
					set({
						state: "offline",
						problem: problemOf(error),
						why: error instanceof Error ? error.message : String(error),
					});
					throw error;
				},
			)
			.finally(() => (running = undefined));
		return running;
	};
	const attempt = () =>
		ensure().then(
			() => log("box: up"),
			(error: unknown) => log(`box: ${error instanceof Error ? error.message : String(error)}`),
		);
	// a workspace made once is never unmade under a running daemon: asked of the setup until it says so, then known.
	// Asked once per state of the box (a bring-up under way, an image being built): the answer, or the failure to get
	// one (Docker not answering), holds until the state moves, so a prompt never asks again what the last one asked
	let known = false;
	let asked: { readonly state: BoxState; readonly answer: Promise<boolean> } | undefined;
	const exists = (): Promise<boolean> => {
		if (known || setup.exists === undefined) return Promise.resolve(true);
		if (asked?.state !== state) {
			const answer = setup.exists().then((yes) => {
				if (yes) known = true;
				return yes;
			});
			answer.catch(() => undefined);
			asked = { state, answer };
		}
		return asked.answer;
	};
	const connection = new BoxConnection({
		command: async () => {
			await ensure();
			if (closed) throw new Error("The computer is closed");
			return setup.command;
		},
		onLog: (text) => log(`box: ${text.trimEnd()}`),
	});
	class ComputerEnv extends RemoteExecutionEnv {
		override async exec(...args: Parameters<RemoteExecutionEnv["exec"]>) {
			args[2].abortSignal?.throwIfAborted();
			await ensure();
			return super.exec(...args);
		}
	}
	const Environment = setup.kind === "microvm" ? ComputerEnv : RemoteExecutionEnv;
	const egress =
		setup.egress === undefined
			? undefined
			: setup.kind === "microvm"
				? recoveringEgress(setup.egress, ensure)
				: setup.egress;
	const browserOf = setup.browser;
	const unwatchBrowser = browserOf?.watch(() => {
		for (const listener of listeners) listener();
	});
	return {
		workspace: setup.workspace,
		attachments: setup.attachments,
		kind: setup.kind,
		...(egress === undefined ? {} : { egress }),
		...(browserOf === undefined
			? {}
			: {
					browser: {
						state: () => browserOf.state(),
						watch: (listener: () => void) => browserOf.watch(listener),
						prepare: async () => {
							await ensure();
							await browserOf.prepare();
							if (closed) throw new Error("The computer is closed");
						},
						forAgent: (agent: string) => {
							const browser = browserOf.forAgent(agent);
							return {
								...browser,
								command: async () => {
									await ensure();
									const command = await browser.command();
									if (closed) throw new Error("The computer is closed");
									return command;
								},
							};
						},
					},
				}),
		ensure,
		exists,
		// what its last bring-up left up, and stands as that left it, needs no repair
		...(setup.kind === "microvm"
			? {
					recover: () => (!closed && state.state === "up" && setup.intact?.() === true ? Promise.resolve() : ensure()),
				}
			: {}),
		env: (cwd, env) =>
			new Environment({
				connection,
				id: filesystemId,
				cwd: cwd ?? setup.workspace,
				...(env === undefined || Object.keys(env).length === 0 ? {} : { shellEnv: env }),
			}),
		warm: () => void attempt(),
		start: () => {
			if (closed || state.state === "up") return Promise.resolve();
			if (state.state !== "offline") return running?.then(nothing, nothing) ?? Promise.resolve();
			set({ state: "starting" });
			return attempt();
		},
		state: () => state,
		watch: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		close: () => {
			if (closing !== undefined) return closing;
			closed = true;
			unwatchBrowser?.();
			clearTimeout(retry);
			shutdown.abort();
			connection.close();
			closing = (async () => {
				await running?.catch(() => undefined);
				await setup.close?.();
			})();
			return closing;
		},
	};
}

function recoveringEgress(egress: BoxEgress, ensure: () => Promise<void>): BoxEgress {
	return {
		...egress,
		pass: async (chat, hash) => {
			await ensure();
			await egress.pass(chat, hash);
		},
		take: async (chat, ctx) => {
			await ensure();
			return egress.take(chat, ctx);
		},
		receiptChats: async (ctx) => {
			await ensure();
			return egress.receiptChats(ctx);
		},
		ack: async (chat, bytes, tickets, ctx) => {
			await ensure();
			await egress.ack(chat, bytes, tickets, ctx);
		},
		replay: async (request, ctx) => {
			try {
				await ensure();
			} catch (error) {
				return { failed: error instanceof Error ? error.message : String(error), reached: false };
			}
			return egress.replay(request, ctx);
		},
	};
}

const nothing = () => {};

/** How long an offline box waits before trying to come up again. */
const RETRY_OFFLINE_MS = 15_000;

/**
 * Which box: the computer banda ships (a microVM, the default wherever there is one), the container, which needs
 * Docker and is asked for by name, or host mode, which the owner asks for by name and nothing falls back to.
 */
export type BoxKind = "container" | "microvm" | "host";

/** The box a home gets unless one is named: the bundled computer, on the platforms it is built for; else the container. */
export function defaultBox(platform: string = process.platform, arch: string = process.arch): BoxKind {
	return microvmTarget({ platform, arch }) === undefined ? "container" : "microvm";
}

/** The box kind `value` names (`--box`, `BANDA_BOX`); unset is `defaultBox`. */
export function boxKind(
	value: string | undefined,
	platform: NodeJS.Platform = process.platform,
	arch: string = process.arch,
): BoxKind {
	if (value === undefined || value === "") return defaultBox(platform, arch);
	if (value === "container") return "container";
	if (value === "microvm") return "microvm";
	// host mode runs pi-env under `/usr/bin/env -i` (host.ts), which Windows does not have
	if (value === "host" && platform === "win32")
		throw new Error("--box host needs macOS or Linux; on Windows, commands run only in the box");
	if (value === "host") return "host";
	throw new Error(`--box is container, microvm or host, not ${value}`);
}

/** What host mode drops, in one line: said at start. */
export const HOST_WARNING =
	"no box: commands run on this computer, in the home's workspace, without banda's network guard, the credentials it sets or a browser";

/**
 * The container box; banda needs Docker Engine (`DOCKER_MIN` or later). Without one the box is offline, and says why,
 * until one answers: there is no box without its closed network. Host mode only when `kind` names it. Starting touches
 * no box but this home's: what homes since deleted left behind stays until an explicit `npm run boxes:sweep`, since a
 * home missing from this disk is no evidence it was this daemon's (another machine's on a shared engine, a disk not
 * mounted now).
 */
export async function chooseBox(
	home: string,
	log: (line: string) => void = () => {},
	kind: BoxKind = defaultBox(),
): Promise<BoxSetup> {
	if (kind === "host") return hostBox(home);
	if (kind === "microvm") return microvmBox(home);
	const trouble = await dockerReady().then(
		() => undefined,
		(error: unknown) => (error instanceof Error ? error.message : String(error)),
	);
	if (trouble !== undefined) log(`box: banda needs Docker: ${trouble}`);
	return containerBox(home);
}
