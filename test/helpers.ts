import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cp, mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Harness } from "@earendil-works/pi-durable";
import type { InlineConfig, ViteDevServer } from "vite";
import { afterEach, inject, onTestFinished } from "vitest";
import { Accepted, agentPath, shaOf } from "../src/core/agents.ts";
import { BlobStore } from "../src/core/blobs.ts";
import { type Gateway, type Origin, type Outbound, PermanentSendError } from "../src/core/gateway.ts";
import { formOf, type IdentityForm, identityOf } from "../src/core/home-identity.ts";
import { context } from "../src/core/store.ts";
import type { WatchView } from "../src/server/api.ts";
import { daemonProxy } from "../web/scripts/daemon-proxy.ts";

export { echoModels, FAUX_MODEL } from "./fixtures/models.ts";

const homes: string[] = [];
afterEach(async () => {
	for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true });
});

/**
 * Wait on state, never on time: poll `check` until it gives a value (anything but undefined, null or false). It has no
 * clock of its own: the test's timeout bounds it, so a loaded machine only makes a test slower, never makes it fail on
 * a deadline a quiet one meets. Once the test ended it stops, so nothing polls a store that was closed under it.
 */
export async function until<T>(
	check: () => T | undefined | null | false | Promise<T | undefined | null | false>,
	every = 10,
): Promise<T> {
	let ended = false;
	try {
		onTestFinished(() => {
			ended = true;
		});
	} catch {
		// outside a test (a hook): the hook's own timeout bounds it
	}
	for (;;) {
		const value = await check();
		if (value !== undefined && value !== null && value !== false) return value;
		if (ended) throw new Error("the test ended while waiting");
		await new Promise((resolve) => setTimeout(resolve, every));
	}
}

/**
 * A faux reply that says when the model was asked for it. A turn asks the model again only once its tools returned, so
 * by `asked` what they wrote is whole. A file existing says nothing of that: a write creates the file before it fills it.
 */
export function whenAsked(reply: AssistantMessage): {
	readonly response: () => AssistantMessage;
	readonly asked: Promise<void>;
} {
	let resolve: () => void = () => {};
	const asked = new Promise<void>((done) => {
		resolve = done;
	});
	return {
		response: () => {
			resolve();
			return reply;
		},
		asked,
	};
}

export async function tempHome(): Promise<string> {
	const home = await mkdtemp(join(tmpdir(), "banda-test-"));
	homes.push(home);
	return home;
}

/** A blob store in a temporary folder of its own, removed after the test. */
export function blobStore(): BlobStore {
	const root = mkdtempSync(join(tmpdir(), "banda-blobs-"));
	homes.push(root);
	return new BlobStore(root);
}

/** Accept the agent `name`'s file as giving it `tools`. */
export async function allowTools(harness: Harness, name: string, tools: readonly string[]): Promise<void> {
	const text = `---\ndescription: ${name}, for a test\ntools: [${tools.join(", ")}]\n---\n`;
	await harness.commit(async (tx) => {
		(await tx.doc(Accepted)).files[agentPath(name)] = { sha: shaOf(text), text, at: 0 };
	}, context);
}

/** A gateway that records what it sends; `fail` decides per attempt whether a send fails, and how. */
export class FakeGateway implements Gateway {
	readonly strength = "bearer";
	readonly can = { buttons: false, files: false, threads: true };
	readonly sent: { to: Origin; out: Outbound; id: string }[] = [];
	attempts = 0;
	fail: (attempt: number, out: Outbound) => "transient" | "permanent" | undefined = () => undefined;
	readonly name: string;
	constructor(name = "fake") {
		this.name = name;
	}
	start() {}
	async send(to: Origin, out: Outbound): Promise<string> {
		const verdict = this.fail(++this.attempts, out);
		if (verdict === "permanent") throw new PermanentSendError("rejected");
		if (verdict === "transient") throw new Error("unreachable");
		const id = `out-${this.attempts}`;
		this.sent.push({ to, out, id });
		return id;
	}
}

/**
 * A dependency cache of its own for a Vite dev server. Servers sharing `node_modules/.vite` deleted it from under each
 * other: one whose config hashes differently (a fixture's plugin) removes the cache and rebuilds it while another serves
 * a page from it, and that page stays blank. A copy of the run's bundle of the app's dependencies (test/global-setup.ts),
 * so a server with the app's config starts with them bundled; a copy, since a server rewrites its cache as it goes.
 */
export async function viteCacheDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "banda-vite-"));
	const bundled = inject("viteDeps");
	if (bundled !== undefined) await cp(join(bundled, "deps"), join(dir, "deps"), { recursive: true });
	return dir;
}

export interface WebServer {
	readonly vite: ViteDevServer;
	readonly origin: string;
	close(): Promise<void>;
}

/**
 * The web app's Vite dev server, on a port the kernel assigns as it binds. Vite takes `port: 0` as "count up from 5173",
 * and a port found free and bound later can be taken in between, so Vite runs as middleware of a server that binds port 0.
 * Its API is the daemon's on port `daemon`, or none with `daemon: null` (a page that needs no daemon: the specimen, the
 * site, the hosted app). Required, so a test that forgets fails here, saying so, not on a blank page at its timeout.
 */
export async function webServer({ daemon, ...config }: InlineConfig & { daemon: number | null }): Promise<WebServer> {
	if (daemon === undefined)
		throw new Error(
			"webServer: pass { daemon: <port> } for the daemon this page talks to, or { daemon: null } if it has none (the specimen, the site)",
		);
	if (daemon !== null && config.server?.proxy !== undefined)
		throw new Error("webServer: { daemon } is the page's proxy; pass server.proxy only with { daemon: null }");
	// here and not at the top: every test imports this file and few start a server
	const { createServer } = await import("vite");
	const listener = createHttpServer((req, res) => vite.middlewares(req, res));
	// a WebSocket is no longer the server's connection once upgraded: closeAllConnections does not reach it
	const upgraded = new Set<Duplex>();
	listener.on("upgrade", (_request, socket: Duplex) => {
		upgraded.add(socket);
		socket.once("close", () => upgraded.delete(socket));
	});
	const vite = await createServer({
		configFile: fileURLToPath(new URL("../web/vite.config.ts", import.meta.url)),
		...config,
		cacheDir: await viteCacheDir(),
		// `middlewareMode.server` is what lets a `ws` entry of `server.proxy` see upgrades
		server: {
			...config.server,
			...(daemon === null ? {} : { proxy: daemonProxy(daemon) }),
			// A worktree may share dependencies through a symlink; Vite serves fonts from their real path.
			fs: {
				...config.server?.fs,
				allow: [
					await realpath(new URL("..", import.meta.url)),
					await realpath(new URL("../node_modules", import.meta.url)),
					...(config.server?.fs?.allow ?? []),
				],
			},
			middlewareMode: { server: listener },
			hmr: { server: listener },
			open: false,
		},
	});
	await new Promise<void>((resolve, reject) => {
		listener.once("error", reject);
		listener.listen(0, "127.0.0.1", resolve);
	});
	const address = listener.address();
	if (!address || typeof address === "string") throw new Error("the web server did not listen");
	return {
		vite,
		origin: `http://127.0.0.1:${address.port}`,
		close: async () => {
			await vite.close();
			await new Promise<void>((resolve, reject) => {
				listener.close((error) => (error ? reject(error) : resolve()));
				// a page's open stream would otherwise hold the close; Vite does this for a server of its own
				listener.closeAllConnections();
				for (const socket of upgraded) socket.destroy();
			});
		},
	};
}

/** The watches the daemon at `base` says in its shell stream's first push: where a client learns their ids. */
export async function shellWatches(base: string, token: string): Promise<WatchView[]> {
	const stop = new AbortController();
	const response = await fetch(`${base}/api/events`, {
		headers: { authorization: `Bearer ${token}` },
		signal: stop.signal,
	});
	if (!response.ok || response.body === null) throw new Error(`GET /events: ${response.status}`);
	const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let text = "";
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) throw new Error("the shell stream ended before it said the watches");
			text += value;
			const frames = text.split("\n\n");
			text = frames.pop() ?? "";
			for (const frame of frames) {
				if (!frame.startsWith("data: ")) continue;
				const event = JSON.parse(frame.slice("data: ".length)) as { type: string; watches?: WatchView[] };
				if (event.type === "watches") return event.watches ?? [];
			}
		}
	} finally {
		stop.abort();
	}
}

/**
 * Home `home`'s identity in `form`, the form its store decided. With no form, in the one its folder would decide now,
 * for a home with no store: once per home, as a home decides once (a folder's later changes can move what it would
 * decide), so a test that reads the identity again, or a copy's, gives the form it read first.
 */
export function folderIdentity(home: string, form?: IdentityForm): string {
	const folder = statSync(home, { bigint: true });
	return identityOf(folder, form ?? formOf(folder));
}

/** The form the file system at `home` gives a home: birth where a folder changed after its birth shows both times. */
export async function supportedForm(home: string): Promise<IdentityForm> {
	const probe = mkdtempSync(join(dirname(home), "banda-form-"));
	try {
		const born = statSync(probe, { bigint: true });
		// until the file system's clock moved: a change in the tick of the birth says nothing (up to a second on some)
		for (let n = 0; statSync(probe, { bigint: true }).ctimeNs === born.ctimeNs && n < 300; n++) {
			await new Promise((done) => setTimeout(done, 10));
			writeFileSync(join(probe, `file-${n}`), "");
		}
		return formOf(statSync(probe, { bigint: true }));
	} finally {
		rmSync(probe, { recursive: true, force: true });
	}
}
