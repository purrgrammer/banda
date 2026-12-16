/**
 * Opens the app on a scene: a daemon on a throwaway home, with the scripted model, the host box and stand-in services,
 * never a provider, a key or the network; and, in Chrome, the scene at each width, in each colour scheme. It takes no
 * browser slot (test/slots.ts): a caller does, as a test file holds one already and a second could wait on it forever.
 */
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hostBox } from "../../src/box/host.ts";
import { startDaemon } from "../../src/daemon.ts";
import { readDaemonFile, webLink } from "../../src/home.ts";
import { API, type CompanionView } from "../../src/server/api.ts";
import { SHIPPED } from "../../src/server/capabilities.ts";
import { demoEffects, type Ran } from "../../test/fixtures/effects.ts";
import { githubObjectDefinition, startGithubObjects } from "../../test/fixtures/github-objects.ts";
import { withPage } from "../../test/smoke/chrome.ts";
import { wordsOf } from "./command.ts";
import { frameFile } from "./proof-artifact.ts";
import type { Fact, Scene, Scheme, Screen, Stage, Width } from "./scene.ts";
import { scripted } from "./scripted.ts";

export const SIZES: Record<Width, { width: number; height: number }> = {
	desktop: { width: 1440, height: 900 },
	phone: { width: 390, height: 844 },
};
export const WIDTHS: readonly Width[] = ["desktop", "phone"];
export const SCHEMES: readonly Scheme[] = ["light", "dark"];

/** The one key the stand-in GitHub takes (test/fixtures/mcp-server.ts). */
const GITHUB_KEY = "fake-key-0123456789";

/** How long a state may take to come before the scene is said not to get there. */
const PATIENCE_MS = 30_000;

/** The services behind connections are on this computer or not reached: a scene shows nothing the network decides. */
const onlyHere: typeof fetch = async (input, init) => {
	const { hostname } = new URL(input instanceof Request ? input.url : input);
	if (!["127.0.0.1", "localhost", "[::1]"].includes(hostname)) throw new Error(`npm run try reaches no ${hostname}`);
	return fetch(input, init);
};

export type Opened = { readonly link: string; readonly stage: Stage; readonly close: () => Promise<void> };

type OpenOptions = {
	/** A folder of the caller's, which the throwaway home goes in. */
	readonly root: string;
	/** The built web app. */
	readonly web: string;
	readonly signal?: AbortSignal | undefined;
	readonly log?: ((line: string) => void) | undefined;
};

/** The scene's daemon, its setup done, until `close`, which removes its home. */
export async function open(scene: Scene, { root, web, signal, log = () => {} }: OpenOptions): Promise<Opened> {
	const closing: (() => Promise<void>)[] = [];
	const close = async () => {
		for (const step of closing.splice(0).reverse()) await step();
	};
	try {
		const home = await mkdtemp(join(root, "home-"));
		closing.push(() => rm(home, { recursive: true, force: true, maxRetries: 10 }));
		await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
		const shipped = join(home, "shipped");
		await cp(SHIPPED, shipped, { recursive: true });
		if (scene.with?.includes("github")) {
			const github = await startGithubObjects({ auth: "key" });
			closing.push(() => github.close());
			await writeFile(join(shipped, "github.json"), githubObjectDefinition(github.url, "key"));
		}
		const { models, on } = scripted();
		const ran: Ran[] = [];
		const daemon = await startDaemon({
			home,
			port: 0,
			models,
			box: hostBox(home),
			effects: demoEffects((run) => ran.push(run)),
			remote: { reach: "off" },
			shipped,
			web,
			fetch: onlyHere,
			log,
		});
		closing.push(() => daemon.close());
		const { token = "" } = (await readDaemonFile(home)) ?? {};
		const request = async (path: string, init: RequestInit = {}) => {
			const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
				...init,
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-banda-api": String(API) },
			});
			if (!response.ok)
				throw new Error(`${init.method ?? "GET"} ${path}: ${response.status} ${(await response.text()).slice(0, 500)}`);
			return response;
		};
		const api = async <T>(path: string, body?: object) =>
			(await (
				await request(path, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) })
			).json()) as T;
		const until: Stage["until"] = async (what, check) => {
			const end = Date.now() + PATIENCE_MS;
			for (;;) {
				signal?.throwIfAborted();
				const value = await check();
				if (value !== undefined && value !== null && value !== false) return value;
				if (Date.now() > end) throw new Error(`timed out waiting until ${what}`);
				await new Promise((resolve) => setTimeout(resolve, 25));
			}
		};
		const agent = (await api<CompanionView>("/companion")).id;
		const pull = "https://github.com/acme/banda/pull/34";
		const stage: Stage = {
			api,
			until,
			agent,
			shell: async <T>(type: string) => {
				const gone = new AbortController();
				const stream = await request("/events", {
					signal: AbortSignal.any([gone.signal, AbortSignal.timeout(PATIENCE_MS)]),
				});
				let text = "";
				try {
					for await (const chunk of (stream.body as ReadableStream<Uint8Array>).pipeThrough(new TextDecoderStream())) {
						text += chunk;
						const frames = text.split("\n\n");
						text = frames.pop() ?? "";
						for (const frame of frames) {
							if (!frame.startsWith("data: ")) continue;
							const event = JSON.parse(frame.slice("data: ".length)) as { type: string };
							if (event.type === type) return event as T;
						}
					}
				} finally {
					gone.abort();
				}
				throw new Error(`the shell's stream ended before it said ${type}`);
			},
			tell: async (text) => void (await api("/messages", { id: randomUUID(), agent, text })),
			model: { on },
			ran: () => [...ran],
			github: {
				pull,
				connect: async () => {
					if (!scene.with?.includes("github")) throw new Error('a scene that connects GitHub says with: ["github"]');
					await api("/capabilities/connections/github/add", {});
					await api("/capabilities/connections/github/key", { key: GITHUB_KEY, agent });
				},
			},
		};
		if (scene.firstRun === undefined) await api("/greeting/skip", {});
		await scene.setup?.(stage);
		return { link: webLink(daemon.port, token), stage, close };
	} catch (error) {
		await close().catch(() => undefined);
		throw error;
	}
}

/** The fonts and pictures are in, no caret blinks and every animation that ends has: two captures of one state are alike. */
const STILL = `(async () => {
	document.documentElement.style.caretColor = "transparent";
	await document.fonts.ready;
	await Promise.all([...document.images].map((each) => each.loading === "lazy" || each.decode().catch(() => undefined)));
	const ending = () => document.getAnimations().filter((each) =>
		each.playState === "running" && each.effect?.getComputedTiming().endTime !== Infinity);
	while (ending().length > 0) await Promise.all(ending().map((each) => each.finished.catch(() => undefined)));
	for (let n = 0; n < 2; n++) await new Promise(requestAnimationFrame);
})()`;

export type Captured = {
	/** The frames, by file name, in the order they were taken. */
	readonly frames: readonly string[];
	readonly facts: { readonly [width in Width]?: Fact };
	/** The page's own uncaught errors, which a screenshot does not show. */
	readonly errors: readonly string[];
};

/** Drive the app to the scene at each width, on a home of its own, and leave its frames in `out`. */
export async function capture(
	scene: Scene,
	{
		out,
		widths = WIDTHS,
		schemes = SCHEMES,
		...options
	}: OpenOptions & { out: string; widths?: readonly Width[]; schemes?: readonly Scheme[] },
): Promise<Captured> {
	const frames: string[] = [];
	const facts: { [width in Width]?: Fact } = {};
	const errors: string[] = [];
	for (const width of widths) {
		let opened: Opened | undefined;
		try {
			opened = await open(scene, options);
			const { link, stage } = opened;
			await withPage("about:blank", SIZES[width], async (page) => {
				const colour = (scheme: Scheme) =>
					page.input("Emulation.setEmulatedMedia", {
						features: [
							{ name: "prefers-color-scheme", value: scheme },
							{ name: "prefers-reduced-motion", value: "reduce" },
						],
					});
				const shoot = async (extra?: string) => {
					for (const scheme of schemes) {
						const file = frameFile(scene.name, width, scheme, extra);
						await colour(scheme);
						await page.run(STILL);
						await page.shoot(join(out, file));
						frames.push(file);
					}
					await colour(schemes[0] ?? "light");
				};
				const screen: Screen = {
					...stage,
					page,
					width,
					go: async (hash) => void (await page.run(`void (location.hash = ${JSON.stringify(hash)})`)),
					say: async (text) => {
						const form = `document.querySelector("form:has(textarea)")`;
						await page.until(form);
						await page.run(`${form}.querySelector("textarea").focus()`);
						await page.input("Input.insertText", { text });
						await page.until(`${form}.querySelector("button[type=submit]:not(:disabled)")`);
						await page.click(`${form}.querySelector("button[type=submit]")`);
					},
					shoot,
				};
				await colour(schemes[0] ?? "light");
				// a page nobody looks at runs no animation, and one that never ends holds what waits on it
				await page.input("Emulation.setFocusEmulationEnabled", { enabled: true });
				await page.goto(link);
				await page.until(`document.querySelector("#root")?.childElementCount > 0`);
				await scene.steps?.(screen);
				await page.until(scene.shows[width], PATIENCE_MS);
				facts[width] = await scene.fact(stage);
				await shoot();
				errors.push(...page.errors().map((error) => `${width}: ${error}`));
			});
		} catch (error) {
			options.signal?.throwIfAborted();
			throw new Error(`"${scene.name}" did not get there on ${width}: ${wordsOf(error)}`);
		} finally {
			await opened?.close();
		}
	}
	return { frames, facts, errors };
}
