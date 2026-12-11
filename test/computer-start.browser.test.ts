/**
 * Pressing Start it in Settings (the specimen's "off: docker-stopped", whose press tries for a moment and comes back
 * still off): the button stays where it is, says "Starting…" and keeps the focus while the press runs, the row says
 * it is starting, and then that the computer is still off, with its fix, the focus still on the button.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ComputerError } from "../src/box/problem.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const LABEL = "The band's computer off: docker-stopped";

it.skipIf(!hasChrome())(
	"keeps the button and its focus while the press runs, and says what it came to",
	async () => {
		const web = await webServer();
		try {
			await withPage(
				`${web.origin}/#/specimen?section=states&scheme=light&only=1`,
				{ width: 1440, height: 900 },
				async (page) => {
					const group = `[...document.querySelectorAll("p")].find((p) => p.textContent === ${JSON.stringify(LABEL)})?.parentElement`;
					const button = `[...(${group})?.querySelectorAll("button") ?? []].find((b) => b.textContent?.trim() === "Start it")`;
					const status = `(${group})?.querySelector("[role=status]")?.textContent`;
					await page.until(`Boolean(${button})`, 90_000);
					expect(await page.run(status)).toBe("OffStart Docker.");
					await page.run(`(window.pressed = ${button}).focus()`);
					await page.click("window.pressed");
					await page.until(`(${status}) === "Starting…"`);
					expect(
						await page.run(`({
					same: (${group}).contains(window.pressed),
					says: window.pressed.textContent.trim(),
					busy: window.pressed.getAttribute("aria-disabled"),
					focus: document.activeElement === window.pressed,
				})`),
					).toEqual({ same: true, says: "Starting…", busy: "true", focus: true });
					await page.until(`(${status}) === "Still offStart Docker."`, 10_000);
					expect(
						await page.run(`({
					same: (${group}).contains(window.pressed),
					says: window.pressed.textContent.trim(),
					busy: window.pressed.getAttribute("aria-disabled"),
					focus: document.activeElement === window.pressed,
				})`),
					).toEqual({ same: true, says: "Start it", busy: "false", focus: true });
					expect(page.errors()).toEqual([]);
				},
			);
		} finally {
			await web.close();
		}
	},
	150_000,
);

it.skipIf(!hasChrome())(
	"follows the daemon: a press that comes back off says so at once, and a start from elsewhere shows as it happens",
	async () => {
		const home = await tempHome();
		await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
		const host = hostBox(home);
		// every bring-up takes a while, then finds Docker not running
		const daemon = await startDaemon({
			home,
			port: 0,
			models: echoModels().models,
			log: () => {},
			box: {
				...host,
				ensure: async () => {
					await new Promise((done) => setTimeout(done, 1_500));
					throw new ComputerError("docker-stopped", "Cannot connect to the Docker daemon (raw)");
				},
			},
		});
		const token = (await readDaemonFile(home))?.token ?? "";
		const port = process.env.BANDA_PORT;
		process.env.BANDA_PORT = String(daemon.port);
		const web = await webServer();
		try {
			await withPage(`${web.origin}/#token=${token}`, { width: 1440, height: 900 }, async (page) => {
				await page.until("document.body.innerText.trim().length > 0", 90_000);
				await page.goto(`${web.origin}/#/settings`);
				await page.reload();
				const status = `document.querySelector("[role=status]")?.textContent ?? ""`;
				const button = `[...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Start it")`;
				await page.until(`(${status}) === "OffStart Docker."`, 30_000);
				// the owner's press: said as still off as soon as the route answers
				const answered = page.run<number>(
					`new Promise((done) => { const real = window.fetch; window.fetch = (u, i) => { const r = real(u, i); if (String(u).includes("/computer/start")) r.then(() => done(Date.now())); return r; }; })`,
				);
				await page.click(button);
				await page.until(`(${status}) === "Still offStart Docker."`, 10_000);
				const shown = Date.now();
				expect(shown - (await answered)).toBeLessThan(1_000);
				// a start from another client: the page says it is starting while it is, then off (no longer "still")
				const elsewhere = fetch(`http://127.0.0.1:${daemon.port}/api/computer/start`, {
					method: "POST",
					headers: { authorization: `Bearer ${token}` },
				});
				await page.until(`(${status}).startsWith("Starting…")`, 1_000);
				await elsewhere;
				await page.until(`(${status}) === "OffStart Docker."`, 5_000);
				expect(page.errors()).toEqual([]);
			});
		} finally {
			if (port === undefined) delete process.env.BANDA_PORT;
			else process.env.BANDA_PORT = port;
			await web.close();
			await daemon.close();
		}
	},
	150_000,
);
