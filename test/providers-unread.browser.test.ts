/**
 * Settings' Model tab before its providers are read, on the real page against a daemon with Groq connected: the
 * providers' read is held between the page and the daemon, and Add a provider is watched every frame from the tab's
 * first paint until the list landed. It may be absent and then appear; it never appears in one place and then moves, a
 * tap on its way landing on the provider row the list pushed under it.
 *
 * `BANDA_PROVIDERS_SHOTS=<folder>` keeps screenshots of the tab while the read is held and once it landed.
 */

import { writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { fauxProvider } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

const SHOTS = process.env.BANDA_PROVIDERS_SHOTS;

const button = `[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Add a provider")`;

/** Where Add a provider is drawn on each frame, from now on: its top in the page, or null while it is not drawn. */
const watch = `(() => {
	window.__tops = [];
	const frame = () => {
		const at = (${button})?.getBoundingClientRect();
		window.__tops.push(at === undefined ? null : Math.round(at.top + window.scrollY));
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
})()`;

async function flow(width: number) {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const daemon = await startDaemon({
		home,
		port: 0,
		models: (credentials) => {
			const models = builtinModels({ credentials });
			models.setProvider(fauxProvider().provider);
			return models;
		},
		log: () => {},
		box: hostBox(home),
		// Groq takes any key and refuses every request; nothing else is asked
		fetch: async (input) => {
			const url = String(input instanceof Request ? input.url : input);
			if (!url.startsWith("https://api.groq.com/")) throw new TypeError(`not a fake of ${url}`);
			return new Response(JSON.stringify({ error: { message: "No credit.", type: "billing_error" } }), {
				status: 400,
				headers: { "content-type": "application/json" },
			});
		},
	});
	const token = (await readDaemonFile(home))?.token ?? "";
	const api = async <T>(path: string, body?: object): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
			headers: { authorization: `Bearer ${token}` },
		});
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	// the page's reads of the providers wait here while `held` is set, before the dev server passes them on
	const gate: { held?: Promise<void> | undefined } = {};
	const port = process.env.BANDA_PORT;
	process.env.BANDA_PORT = String(daemon.port);
	const web = await webServer({
		plugins: [
			{
				name: "hold-providers",
				configureServer: (server) => {
					server.middlewares.use((request: IncomingMessage, _response: ServerResponse, next: () => void) => {
						if (request.method === "GET" && request.url?.split("?")[0] === "/api/providers")
							void (gate.held ?? Promise.resolve()).then(next);
						else next();
					});
				},
			},
		],
	});
	const shot = async (page: Page, name: string) => {
		if (SHOTS !== undefined) await page.shoot(join(SHOTS, `${width}-${name}.png`));
	};
	try {
		await api("/greeting", {});
		await until(async () => ((await api<{ state: string }>("/greeting")).state === "failed" ? true : undefined));
		await api("/greeting/skip", {});
		await api("/providers/groq", { type: "api_key", key: "gsk-a-key-0123456789" });
		await withPage(`${web.origin}/#token=${token}`, { width, height: 900 }, async (page) => {
			await page.until("document.body.innerText.trim().length > 0", 90_000);
			await page.run("location.hash = '#/settings'");
			const tab = `[...document.querySelectorAll("[role=tab]")].find((tab) => tab.textContent.trim().startsWith("Model"))`;
			await page.until(`Boolean(${tab})`);
			let release!: () => void;
			gate.held = new Promise<void>((resolve) => {
				release = resolve;
			});
			await page.run(watch);
			await page.click(tab);
			// the tab drawn, its providers not read
			await page.until(`document.body.innerText.includes("Providers")`);
			await new Promise((resolve) => setTimeout(resolve, 500));
			await shot(page, "held");
			release();
			gate.held = undefined;
			await page.until(`Boolean(${button}) && document.body.innerText.includes("Groq")`);
			// a few frames more, drawn where the list left it
			await page.run("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))");
			await shot(page, "read");
			const tops = await page.run<(number | null)[]>("window.__tops");
			const drawn = tops.filter((top): top is number => top !== null);
			expect(drawn.length).toBeGreaterThan(0);
			// absent, then drawn in one place: never drawn and then moved
			expect(tops.slice(tops.indexOf(drawn[0] ?? 0))).not.toContain(null);
			expect(new Set(drawn)).toEqual(new Set([drawn[0]]));
			expect(page.errors()).toEqual([]);
		});
	} finally {
		if (port === undefined) delete process.env.BANDA_PORT;
		else process.env.BANDA_PORT = port;
		await web.close();
		await daemon.close();
	}
}

it.skipIf(!hasChrome())(
	"draws Add a provider once the providers are read, where the list leaves it, at desktop and phone width",
	async () => {
		await flow(1280);
		await flow(390);
	},
	300_000,
);
