/**
 * A page's scripts in the built app (DESIGN.md "The app"): the app as it is built, under its own policy, served by a
 * real daemon, and by a server that sends no header and answers any other path with the app, as the phone's shell does.
 * A page an agent published runs its scripts and reaches nothing of banda's, wherever its frame goes; where no service
 * worker controls the app, or a frame's load cannot have been the page, the frame is a sandboxed `srcdoc` and the app
 * says what cannot run.
 */
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { ArtifactView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { until, viteCacheDir } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

/** Says it ran, then what it could reach: each a value, or how it was refused. */
const PROBE = `<!doctype html><p>probe</p><button onclick="this.dataset.pressed = 'yes'">Press</button><script>
parent.postMessage('ran', '*');
(async () => {
	const read = (f) => { try { return String(f()); } catch (e) { return 'threw ' + e.name; } };
	const reach = async (url) => { try { await fetch(url); return 'reached'; } catch (e) { return 'failed ' + e.name; } };
	document.querySelector('button').click();
	parent.postMessage({
		origin: self.origin,
		pressed: document.querySelector('button').dataset.pressed,
		token: read(() => parent.localStorage.getItem('banda.token')),
		storage: read(() => localStorage.length),
		cookie: read(() => document.cookie),
		parent: read(() => parent.document.title),
		api: await reach('/api/chats'),
		root: await reach('/'),
		https: await reach('https://example.com/'),
		top: read(() => { top.location.href = '#/escaped'; }),
	}, '*');
})();
</script>`;

/** Navigates its own frame to what `to` (a script's expression) says. */
const leave = (to: string) =>
	`<p>leaving</p><script>addEventListener('load', () => setTimeout(() => { parent.postMessage('leaving', '*'); location.href = ${to}; }));</script>`;

const PAGES = {
	"probe.html": PROBE,
	"to-app.html": leave("'/'"),
	"to-api.html": leave("'/api/chats'"),
	"to-data.html": leave(`'data:text/html,<scr' + 'ipt>parent.postMessage("escaped", "*")</scr' + 'ipt>'`),
	"script-only.html": `<div id="count"></div><script>parent.postMessage('ran', '*'); count.textContent = 1;</script>`,
	"parts.html": `<h1>Plan</h1><script>parent.postMessage('ran', '*')</script>`,
	// reloads its own frame when told to
	"again.html": `<h1>Plan</h1><script>parent.postMessage('ran', '*'); addEventListener('message', () => location.reload());</script>`,
	// code from outside the page, which a page never loads: alone, and beside a script of the page's own
	"outside.html": `<h1>Plan</h1><script src="https://cdn.example/chart.js"></script>`,
	"mixed.html": `<h1>Plan</h1><script src="https://cdn.example/chart.js"></script><script>parent.postMessage('ran', '*')</script>`,
	// a frame the page makes of its own text
	"framing.html": `<h1>Plan</h1><iframe srcdoc="<script>parent.parent.postMessage('framed', '*')</script>"></iframe>`,
	// a handler alone, which only the browser's own elements tell
	"handler.html": `<p onclick="parent.postMessage('ran', '*')">Press</p>`,
	// an element's handler that only its own element takes: an SVG animation's
	"animate.html": `<h1>Plan</h1><svg><animate attributeName="x" dur="1s" onbegin="parent.postMessage('ran', '*')"/></svg>`,
	// a handler on an element whose name the parser takes and the app cannot make (no local name after the colon)
	"unnamed.html": `<style>@keyframes k { to { opacity: 1 } }</style><h1>Plan</h1><a: style="animation: k 1ms" onanimationstart="parent.postMessage('ran', '*')">Go</a:>`,
	// a template the parser makes its parent's shadow root, whose script runs as the page's own
	"shadow.html": `<div><template shadowrootmode="open"><p>Plan</p><script>parent.postMessage('ran', '*')</script></template></div>`,
	// nothing a browser runs, though it reads like it
	"reads.html": `<meta name="description" content="JavaScript: The Definitive Guide"><p title="javascript: the good parts" once>Book</p><noscript><p onclick="go()">Turn on scripts</p></noscript>`,
	// deeper than its parser reads in time (the time grows with the square of the depth)
	"deep.html": `${"<div>".repeat(200_000)}Deep<script>parent.postMessage('ran', '*')</script>`,
};
type Name = keyof typeof PAGES;

const FULL = "This page uses scripts, which banda can't run here.";
const PARTS = "Parts of this page need scripts, which banda can't run here.";
const FULL_RELOAD = "This page uses scripts. Reload banda to run them.";
const PARTS_RELOAD = "Parts of this page need scripts. Reload banda to run them.";
const UNREAD = "If this page uses scripts, banda can't run them here.";

/** A model that publishes the file a message names (`publish <path>`). */
function publishing() {
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	type Said = { role: string; content: unknown };
	const textOf = (content: unknown) =>
		typeof content === "string"
			? content
			: Array.isArray(content)
				? content.map((part: { text?: string }) => part.text ?? "").join("")
				: "";
	faux.setResponses(
		Array.from({ length: 100 }, () => (context: { messages: readonly Said[] }) => {
			const last = context.messages.at(-1);
			const path = last?.role === "user" ? /^publish (\S+)$/.exec(textOf(last.content))?.[1] : undefined;
			return path === undefined
				? fauxAssistantMessage("done")
				: fauxAssistantMessage([fauxToolCall("publish", { path })], { stopReason: "toolUse" });
		}) as never,
	);
	return models;
}

/** The built app, served as the phone's shell serves it: a file when there is one, the app for any other path, no header. */
function shellServer(dist: string, daemon: string): Server {
	const types: Record<string, string> = {
		".html": "text/html",
		".js": "text/javascript",
		".css": "text/css",
		".svg": "image/svg+xml",
		".json": "application/json",
		".webmanifest": "application/manifest+json",
	};
	return createServer((req, res) => {
		void (async () => {
			const url = new URL(req.url ?? "/", "http://shell");
			if (url.pathname.startsWith("/api/")) {
				// the API is the daemon's, as the phone reaches it over Iroh
				const chunks: Buffer[] = [];
				for await (const chunk of req) chunks.push(chunk as Buffer);
				const headers: Record<string, string> = {};
				for (const key of ["authorization", "content-type", "accept", "last-event-id"])
					if (typeof req.headers[key] === "string") headers[key] = req.headers[key];
				const aborted = new AbortController();
				res.once("close", () => aborted.abort());
				const answer = await fetch(`${daemon}${url.pathname}${url.search}`, {
					method: req.method ?? "GET",
					headers,
					...(chunks.length === 0 ? {} : { body: Buffer.concat(chunks) }),
					signal: aborted.signal,
				}).catch(() => undefined);
				if (answer === undefined) return void res.writeHead(502).end();
				res.writeHead(answer.status, { "content-type": answer.headers.get("content-type") ?? "text/plain" });
				if (answer.body === null) return void res.end();
				Readable.fromWeb(answer.body as never)
					.on("error", () => res.destroy())
					.pipe(res);
				return;
			}
			const file = extname(url.pathname) === "" ? "/index.html" : normalize(decodeURIComponent(url.pathname));
			const body = await readFile(join(dist, file)).catch(() => undefined);
			if (body === undefined) return void res.writeHead(404).end();
			res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(body);
		})().catch(() => res.destroy());
	});
}

let dist = "";
let home = "";
let daemon: Daemon | undefined;
let token = "";
/** The modules of the app's own entry chunk, as the build bundled them. */
const entry: string[] = [];
const ids = new Map<Name, string>();

beforeAll(async () => {
	if (!hasChrome()) return;
	dist = await mkdtemp(join(tmpdir(), "banda-page-scripts-"));
	const { build } = await import("vite");
	// the build the daemon serves, as `npm run build:web` makes it: vitest's own NODE_ENV would make it a development one
	const environment = process.env.NODE_ENV;
	process.env.NODE_ENV = "production";
	try {
		const built = await build({
			configFile: fileURLToPath(new URL("../web/vite.config.ts", import.meta.url)),
			build: { outDir: dist, emptyOutDir: true },
			cacheDir: await viteCacheDir(),
			logLevel: "error",
		});
		for (const output of [built].flat())
			if ("output" in output)
				for (const chunk of output.output) if (chunk.type === "chunk" && chunk.isEntry) entry.push(...chunk.moduleIds);
	} finally {
		process.env.NODE_ENV = environment;
	}
	// the file's own, kept for both tests (a test's `tempHome` goes when that test ends)
	home = await mkdtemp(join(tmpdir(), "banda-page-scripts-home-"));
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	await mkdir(join(home, "workspace"), { recursive: true });
	for (const [name, html] of Object.entries(PAGES)) await writeFile(join(home, "workspace", name), html);
	daemon = await startDaemon({ home, port: 0, models: publishing(), box: hostBox(home), web: dist, log: () => {} });
	token = (await readDaemonFile(home))?.token ?? "";
	const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${daemon?.port}/api${path}`, {
			...init,
			headers: { authorization: `Bearer ${token}`, ...init.headers },
		});
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	let chat: number | undefined;
	for (const name of Object.keys(PAGES) as Name[]) {
		const posted = await api<{ chat: number }>("/messages", {
			method: "POST",
			body: JSON.stringify({
				id: randomUUID(),
				text: `publish ${name}`,
				...(chat === undefined ? { thread: randomUUID() } : { chat }),
			}),
		});
		chat = posted.chat;
		const made = await until(async () =>
			(await api<ArtifactView[]>("/artifacts")).find((artifact) => artifact.path.endsWith(`/${name}`)),
		);
		expect(made.kind).toBe("page");
		ids.set(name, made.id);
	}
}, 180_000);

afterAll(async () => {
	await daemon?.close();
	for (const made of [dist, home]) if (made !== "") await rm(made, { recursive: true, force: true });
});

const frame = "document.querySelector('iframe')";

/** Show the page published as `name`, with what its frame posts and how many documents it loaded counted afresh. */
async function show(page: Page, name: Name) {
	await page.run(
		`(() => { window.said = []; window.loads = 0; location.hash = '#/artifact/${ids.get(name)}'; return true; })()`,
	);
}

/** What the app's frames post, and how many documents they loaded. */
const LISTEN = `(() => {
	window.said = [];
	window.loads = 0;
	addEventListener('message', (event) => window.said.push(event.data));
	document.addEventListener('load', (event) => { if (event.target instanceof HTMLIFrameElement) window.loads++; }, true);
	return true;
})()`;

/** Wait for the app to be the one a service worker controls, listening to its frames. */
async function controlled(page: Page) {
	await page.until("navigator.serviceWorker.controller !== null");
	await page.run(LISTEN);
	await page.run("document.cookie = 'kept=1'; true");
}

/** What the probe reached, from its frame, and that it ran in a frame of its own, never readable from here. */
async function probe(page: Page) {
	await show(page, "probe.html");
	await page.until("window.said.some((one) => typeof one === 'object' && one !== null)");
	expect(await page.run("window.said[0]")).toBe("ran");
	expect(await page.run("window.said.find((one) => typeof one === 'object')")).toEqual({
		origin: "null",
		pressed: "yes",
		token: "threw SecurityError",
		storage: "threw SecurityError",
		cookie: "threw SecurityError",
		parent: "threw SecurityError",
		api: "failed TypeError",
		root: "failed TypeError",
		https: "failed TypeError",
		top: "threw SecurityError",
	});
	expect(await page.run(`${frame}.getAttribute('src')`)).toBe(`/page/${ids.get("probe.html")}/1`);
	expect(await page.run(`${frame}.contentDocument === null`)).toBe(true);
	expect(await page.run("location.hash")).toBe(`#/artifact/${ids.get("probe.html")}`);
	expect(await page.run("localStorage.getItem('banda.token')")).toBe(token);
}

/** A page that navigates its own frame lands on nothing of the app's: still the served page's frame, never readable. */
async function escapes(page: Page) {
	for (const name of ["to-app.html", "to-api.html", "to-data.html"] as const) {
		await show(page, name);
		await page.until("window.said.includes('leaving')");
		// the page's own document loaded once, then left; what it navigated its frame to, once more
		await page.until("window.loads >= 2");
		const served = `/page/${ids.get(name)}/1`;
		await page.until(`${frame}?.contentDocument === null`);
		expect(await page.run(`${frame}.getAttribute('src')`), name).toBe(served);
		expect(await page.run("window.said.includes('escaped')"), name).toBe(false);
	}
}

/** The page's frame is the sandboxed `srcdoc` now, under `notice`, and nothing of the page ran in it. */
async function inline(page: Page, notice: string) {
	await page.until(`document.body.innerText.includes(${JSON.stringify(notice)}) && ${frame}?.hasAttribute('srcdoc')`);
	expect(await page.run(`${frame}.hasAttribute('src')`)).toBe(false);
	expect(await page.run(`${frame}.getAttribute('sandbox')`)).toBe("allow-scripts");
	expect(await page.run(`${frame}.contentDocument === null`)).toBe(true);
}

/** A new build's worker takes over and clears the build before it: the pages the app wrote stay. */
async function updated(page: Page) {
	const stored = `/page/${ids.get("probe.html")}/1`;
	const worker = await readFile(join(dist, "sw.js"), "utf8");
	const build = /"(banda-[0-9a-f]{12}[^"]*)"/.exec(worker)?.[1] ?? "";
	const next = `${build}-next`;
	expect(await page.run("caches.keys().then((keys) => keys.sort())")).toEqual(["banda-pages", build].sort());
	await writeFile(join(dist, "sw.js"), worker.replace(`"${build}"`, `"${next}"`));
	await page.run(
		"navigator.serviceWorker.getRegistration().then((registration) => registration.update()).then(() => true)",
	);
	await page.until(
		`caches.keys().then((keys) => keys.includes(${JSON.stringify(next)}) && !keys.includes(${JSON.stringify(build)}))`,
	);
	expect(await page.run("caches.keys().then((keys) => keys.sort())")).toEqual(["banda-pages", next].sort());
	expect(
		await page.run(
			"caches.open('banda-pages').then((pages) => pages.keys()).then((keys) => keys.map((key) => new URL(key.url).pathname))",
		),
	).toContain(stored);
}

/** A page that reloads its frame once the worker no longer holds it: that load was not the page, and the app says so. */
async function vanished(page: Page) {
	await show(page, "again.html");
	await page.until("window.said.includes('ran')");
	const stored = `/page/${ids.get("again.html")}/1`;
	expect(await page.run(`${frame}.getAttribute('src')`)).toBe(stored);
	expect(await page.run(`caches.open('banda-pages').then((pages) => pages.delete(${JSON.stringify(stored)}))`)).toBe(
		true,
	);
	await page.run(`(() => { ${frame}.contentWindow.postMessage('again', '*'); return true; })()`);
	await inline(page, PARTS_RELOAD);
	expect(await page.run("window.said.filter((one) => one === 'ran').length")).toBe(1);
}

/**
 * A worker in control that is not why the page cannot show (the browser refuses to say what serves it, or to keep
 * the page): the app falls back, and names no reload, which would end nothing.
 */
async function failed(page: Page) {
	await page.run("(() => { window.said = []; return true; })()");
	await page.run(
		"(() => { navigator.serviceWorker.getRegistration = () => Promise.reject(new Error('refused')); return true; })()",
	);
	await show(page, "script-only.html");
	await page.until(`document.body.innerText.includes(${JSON.stringify(FULL)})`);
	expect(await page.run("delete navigator.serviceWorker.getRegistration")).toBe(true);
	await page.run("(() => { caches.open = () => Promise.reject(new Error('refused')); return true; })()");
	await show(page, "parts.html");
	await inline(page, PARTS);
	expect(await page.run("delete caches.open")).toBe(true);
	expect(await page.run("window.said.includes('ran')")).toBe(false);
}

/** A worker that was unregistered still controls the app, but answers no frame: the app sees it, and says so. */
async function unregistered(page: Page) {
	expect(
		await page.run("navigator.serviceWorker.getRegistration().then((registration) => registration.unregister())"),
	).toBe(true);
	expect(await page.run("navigator.serviceWorker.controller !== null")).toBe(true);
	await page.run("(() => { window.said = []; return true; })()");
	await show(page, "script-only.html");
	await page.until(`document.body.innerText.includes(${JSON.stringify(FULL_RELOAD)})`);
	expect(await page.run(`${frame} === null`)).toBe(true);
	await show(page, "parts.html");
	await inline(page, PARTS_RELOAD);
	expect(await page.run("window.said.includes('ran')")).toBe(false);
	// and a reload runs them, as the notice said: the app registers its worker again as it loads
	await page.reload();
	await controlled(page);
	await show(page, "script-only.html");
	await page.until("window.said.includes('ran')");
}

/** No worker at all (a browser that refuses one): the page is inline, and no reload is named, since none would help. */
async function workerless(page: Page) {
	expect(
		await page.run("navigator.serviceWorker.getRegistration().then((registration) => registration.unregister())"),
	).toBe(true);
	await page.input("Page.addScriptToEvaluateOnNewDocument", {
		source: "navigator.serviceWorker.register = () => Promise.reject(new Error('no worker here'))",
	});
	await page.reload();
	expect(await page.run("navigator.serviceWorker.controller")).toBeNull();
	expect(
		await page.run("navigator.serviceWorker.getRegistration().then((registration) => registration === undefined)"),
	).toBe(true);
	await page.run(LISTEN);
	await show(page, "script-only.html");
	await page.until(`document.body.innerText.includes(${JSON.stringify(FULL)})`);
	await show(page, "parts.html");
	await inline(page, PARTS);
	for (const name of ["handler.html", "animate.html", "shadow.html", "unnamed.html"] as const) {
		await show(page, name);
		await inline(page, PARTS);
		expect(await page.run("window.said.includes('ran')"), name).toBe(false);
	}
}

/**
 * With no worker in the page's path (a hard reload): no page is framed by path, and what cannot run is said, with
 * what ends it.
 */
async function unserved(page: Page) {
	await page.input("Network.enable", {});
	await page.input("Network.setBypassServiceWorker", { bypass: true });
	await page.reload();
	expect(await page.run("navigator.serviceWorker.controller")).toBeNull();
	await page.run(LISTEN);
	await show(page, "script-only.html");
	await page.until(`document.body.innerText.includes(${JSON.stringify(FULL_RELOAD)})`);
	expect(await page.run(`${frame} === null`)).toBe(true);
	await show(page, "parts.html");
	await page.until(`document.body.innerText.includes(${JSON.stringify(PARTS_RELOAD)}) && ${frame} !== null`);
	// a frame the page makes of its own text needs scripts too; outside code no reload runs; what only reads like a
	// script is none
	await show(page, "framing.html");
	await inline(page, PARTS_RELOAD);
	for (const name of ["outside.html", "mixed.html"] as const) {
		await show(page, name);
		await inline(page, PARTS);
	}
	await show(page, "reads.html");
	await page.until(`document.body.innerText.includes('reads.html') && ${frame}?.hasAttribute('srcdoc')`);
	expect(await page.run("document.body.innerText.includes('scripts')")).toBe(false);
	expect(await page.run("window.said")).toEqual([]);
	await show(page, "probe.html");
	await page.until(`${frame}?.hasAttribute('srcdoc')`);
	expect(await page.run(`${frame}.hasAttribute('src')`)).toBe(false);
	expect(await page.run(`${frame}.getAttribute('sandbox')`)).toBe("allow-scripts");
	expect(await page.run(`${frame}.contentDocument === null`)).toBe(true);
	await deep(page);
}

/**
 * A page too deep to read in time: the app's thread never waits on reading it, the page shows at once, and the notice
 * that comes when reading gives up holds whatever the page is.
 */
async function deep(page: Page) {
	await page.run(`(() => {
		window.said = [];
		window.longest = 0;
		let last = performance.now();
		window.ticking = setInterval(() => { const now = performance.now(); window.longest = Math.max(window.longest, now - last); last = now; }, 5);
		window.started = last;
		return true;
	})()`);
	await show(page, "deep.html");
	await page.until(`${frame}?.hasAttribute('srcdoc')`);
	const framed = await page.run<number>("performance.now() - window.started");
	expect(await page.run("document.body.innerText.includes('scripts')")).toBe(false);
	await page.until(`document.body.innerText.includes(${JSON.stringify(UNREAD)})`);
	const noticed = await page.run<number>("performance.now() - window.started");
	const longest = await page.run<number>("(() => { clearInterval(window.ticking); return window.longest; })()");
	expect(longest).toBeLessThan(200);
	// the page shows before its reading ends, not after
	expect(framed).toBeLessThan(noticed);
	expect(await page.run(`${frame}.hasAttribute('srcdoc')`)).toBe(true);
	expect(await page.run("window.said")).toEqual([]);
}

it.skipIf(!hasChrome())(
	"served by the daemon: a page's scripts run, reaching nothing of banda's, and say so where no worker serves it",
	async () => {
		const link = `http://127.0.0.1:${daemon?.port}/#token=${token}`;
		await withPage(link, { width: 1280, height: 800 }, async (page) => {
			await controlled(page);
			await probe(page);
			await escapes(page);
			await updated(page);
			await vanished(page);
			await failed(page);
			// a frame the page makes of its own text runs under the page's policy
			await show(page, "framing.html");
			await page.until("window.said.includes('framed')");
			// an element the app cannot make runs its handler where the page is served
			await show(page, "unnamed.html");
			await page.until("window.said.includes('ran')");
			await unserved(page);
			// a plain reload ends it, as the notice said
			await page.input("Network.setBypassServiceWorker", { bypass: false });
			await page.reload();
			await controlled(page);
			await show(page, "again.html");
			await page.until("window.said.includes('ran')");
			await unregistered(page);
			await workerless(page);
			expect(page.errors()).toEqual([]);
		});
	},
	120_000,
);

it.skipIf(!hasChrome())("the app carries no HTML parser: only the worker that reads a page's scripts does", () => {
	expect(entry.some((id) => id.includes("/web/src/main.tsx"))).toBe(true);
	expect(entry.filter((id) => id.includes("/node_modules/parse5/"))).toEqual([]);
});

it.skipIf(!hasChrome())(
	"served with no header and the app for any path: the same, and the app never runs inside a frame",
	async () => {
		const shell = shellServer(dist, `http://127.0.0.1:${daemon?.port}`);
		await new Promise<void>((resolve) => shell.listen(0, "127.0.0.1", resolve));
		const address = shell.address();
		if (address === null || typeof address === "string") throw new Error("the shell did not listen");
		try {
			await withPage(`http://127.0.0.1:${address.port}/#token=${token}`, { width: 390, height: 844 }, async (page) => {
				await controlled(page);
				await probe(page);
				await escapes(page);
				await updated(page);
				await vanished(page);
				// the worker in control and holding the page, but out of its frame's path: this server answers the frame
				// with the app, which the app can read from here, and which is not the page
				await page.input("Network.enable", {});
				await page.input("Network.setBypassServiceWorker", { bypass: true });
				await page.run("(() => { window.said = []; return true; })()");
				await show(page, "script-only.html");
				await page.until(`document.body.innerText.includes(${JSON.stringify(FULL)})`);
				expect(await page.run("window.said.includes('ran')")).toBe(false);
				await unserved(page);
				// the app framed by its own origin, as a page that navigated its frame to it would have it: it stops at once
				await page.run(
					`(() => { const one = document.createElement('iframe'); one.id = 'app'; one.src = '/'; document.body.append(one); return true; })()`,
				);
				await page.until(
					"document.getElementById('app').contentDocument?.URL.startsWith('http') && document.getElementById('app').contentDocument.readyState === 'complete'",
				);
				expect(await page.run("document.getElementById('app').contentDocument.documentElement.childElementCount")).toBe(
					0,
				);
			});
		} finally {
			shell.closeAllConnections();
			await new Promise<void>((resolve) => shell.close(() => resolve()));
		}
	},
	120_000,
);
