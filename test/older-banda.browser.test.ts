/**
 * The app against banda on the computer that speaks an older API than it does (DESIGN.md "Clients"): `GET /api/status`
 * says no `api`, as a daemon from before it said one, and the band's foot tells the owner, at phone and desktop width,
 * that banda there needs updating. Against a daemon that speaks the app's API it says nothing. `BANDA_SHOTS=<dir>`
 * saves shots.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxProvider } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const SHOTS = process.env.BANDA_SHOTS;
const NOTICE = "banda on your computer is older than this app";
const shows = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;

/** What the page last heard from `GET /api/status`, as `window.__heard`. */
const HEARD = `(() => { const real = window.fetch;
	window.fetch = async (input, init) => {
		const response = await real(input, init);
		const url = typeof input === 'string' ? input : input.url;
		if (url.endsWith('/api/status')) response.clone().json().then(body => { window.__heard = body; });
		return response;
	}; })()`;

/** The page's every `GET /api/status` answered as a daemon from before it said its API: the same, without `api`. */
const OLDER = `(() => { const real = window.fetch;
	window.fetch = async (input, init) => {
		const response = await real(input, init);
		const url = typeof input === 'string' ? input : input.url;
		if (!url.endsWith('/api/status')) return response;
		const { api, ...status } = await response.json();
		return new Response(JSON.stringify(status), { status: response.status, headers: response.headers });
	}; })()`;

for (const width of [390, 1440])
	it.skipIf(!hasChrome())(
		`says banda on the computer needs updating when it speaks an older API, at ${width}px`,
		async () => {
			const home = await tempHome();
			if (SHOTS !== undefined) await mkdir(SHOTS, { recursive: true });
			await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
			const faux = fauxProvider();
			const models = createModels();
			models.setProvider(faux.provider);
			const daemon = await startDaemon({ home, port: 0, models, box: hostBox(home), log: () => {} });
			const base = `http://127.0.0.1:${daemon.port}`;
			const token = (await readDaemonFile(home))!.token!;
			try {
				const server = await webServer({
					server: { proxy: { "/api": { target: base, changeOrigin: true, headers: { origin: base } } } },
				});
				try {
					await withPage("about:blank", { width, height: 900 }, async (page) => {
						await page.input("Page.addScriptToEvaluateOnNewDocument", { source: HEARD });
						await page.goto(`${server.origin}/#token=${token}`);
						// the daemon speaks the app's API: the band says nothing of it
						await page.until(shows("Sancho"));
						await page.until("window.__heard?.api === 1");
						expect(await page.run<boolean>(shows(NOTICE))).toBe(false);
						// a daemon that says no API: the band's foot says so, in plain words
						await page.input("Page.addScriptToEvaluateOnNewDocument", { source: OLDER });
						await page.reload();
						await page.until(shows(`${NOTICE}. Update banda there to use everything here.`));
						expect(await page.run("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
						expect(page.errors()).toEqual([]);
						if (SHOTS !== undefined) await page.shoot(join(SHOTS, `${width}-older-banda.png`));
					});
				} finally {
					await server.close();
				}
			} finally {
				await daemon.close();
			}
		},
		90_000,
	);
