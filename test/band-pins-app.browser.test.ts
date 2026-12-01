/**
 * Pinning through the app: an agent and a group pinned to the top of the band and let go again, with the pin button on
 * a computer and the long press's sheet on a phone. The app speaks each pin typed; `band.json` keeps its strings.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome, until, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

const CURRO = "---\nname: Curro\ndescription: Drafts summaries\n---\nCurro drafts summaries.\n";

const tile = (row: string) => `document.querySelector('[aria-label="Pinned"] [data-pin="${row}"]')`;
const row = (name: string) => `document.querySelector('nav[aria-label="Your band"] button[aria-label="${name}"]')`;

for (const [width, height] of [
	[1440, 900],
	[390, 900],
] as const)
	it.skipIf(!hasChrome())(
		`pins an agent and a group and lets them go, at ${width}px`,
		async () => {
			const phone = width < 768;
			const home = await tempHome();
			await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
			const daemon = await startDaemon({
				home,
				port: 0,
				models: echoModels().models,
				box: hostBox(home),
				log: () => {},
			});
			const token = (await readDaemonFile(home))?.token;
			if (token === undefined) throw new Error("The throwaway daemon has no token.");
			const base = `http://127.0.0.1:${daemon.port}`;
			const ask = async (method: string, path: string, body?: unknown) => {
				const response = await fetch(`${base}/api${path}`, {
					method,
					headers: { authorization: `Bearer ${token}`, "x-banda-api": "2" },
					...(body === undefined ? {} : { body: JSON.stringify(body) }),
				});
				if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
				return (await response.json()) as Record<string, unknown>;
			};
			const file = async () =>
				(
					JSON.parse(await readFile(join(home, "workspace", "band.json"), "utf8").catch(() => "{}")) as {
						pinned?: string[];
					}
				).pinned;
			await ask("PUT", "/agents/curro", { text: CURRO, base: null });
			const { room } = (await ask("POST", "/groups", { members: ["sancho", "curro"], name: "Trips" })) as {
				room: number;
			};
			const server = await webServer({
				server: { proxy: { "/api": { target: base, changeOrigin: true, headers: { origin: base } } } },
			});
			/** Pin or unpin `name`'s row: its button on a computer, its long press's sheet on a phone. */
			const toggle = async (page: Page, name: string, on: boolean) => {
				if (!phone) return page.click(`document.querySelector('button[aria-label="${on ? "Pin" : "Unpin"} ${name}"]')`);
				const held = on ? row(name) : `${tile(name === "Curro" ? "a:curro" : `g:${room}`)}?.querySelector('button')`;
				await page.until(held);
				await page.run(`(${held}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
				await page.click(
					`[...document.querySelectorAll('[role=dialog] button')].find((el) => el.textContent.trim() === ${JSON.stringify(on ? "Pin to the top" : "Unpin")})`,
				);
			};
			try {
				await withPage(`${server.origin}/#token=${token}`, { width, height }, async (page) => {
					await page.until("!location.hash.includes('token=')");
					await page.until(tile("a:sancho"));
					await page.until(row("Curro"));
					await toggle(page, "Curro", true);
					await page.until(tile("a:curro"));
					await toggle(page, "Trips", true);
					await page.until(tile(`g:${room}`));
					await until(async () => (await file())?.length === 3);
					expect(await file()).toEqual(["sancho", "curro", `group:${room}`]);
					expect((await ask("GET", "/band")).pinned).toEqual([{ agent: "sancho" }, { agent: "curro" }, { room }]);
					await toggle(page, "Curro", false);
					await page.until(`!${tile("a:curro")}`);
					await until(async () => (await file())?.length === 2);
					expect(await file()).toEqual(["sancho", `group:${room}`]);
					expect(await page.run("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
					expect(page.errors()).toEqual([]);
				});
			} finally {
				await server.close();
				await daemon.close();
			}
		},
		120_000,
	);
