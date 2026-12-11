/**
 * The band's computer in the chat (the specimen's "computer-notice" section, whose Start it tries for a moment and comes
 * back still off): the button stays where it is, says "Starting…" and keeps the focus while the press runs, the line
 * says it is starting, then that the computer is still off, with its fix, the focus still on the button. On a phone the
 * button sits beneath the words, across the width and 44px tall; where pressing cannot help there is none.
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

const group = (label: string) =>
	`[...document.querySelectorAll("p")].find((p) => p.textContent === ${JSON.stringify(`Computer notice: ${label}`)})?.parentElement`;
const OFF = group("Off, Start it helps: docker-stopped");
const button = `[...(${OFF})?.querySelectorAll("[data-computer-notice] button") ?? []][0]`;
const status = `(${OFF})?.querySelector("[data-computer-notice] [role=status]")?.textContent`;
const section = (origin: string, width: "desktop" | "phone") =>
	`${origin}/#/specimen?section=computer-notice&scheme=light&width=${width}&only=1`;

it.skipIf(!hasChrome())(
	"keeps the button and its focus while the press runs, and says still off with its fix",
	async () => {
		const web = await webServer();
		try {
			await withPage(section(web.origin, "desktop"), { width: 1440, height: 900 }, async (page) => {
				await page.until(`Boolean(${button})`, 90_000);
				expect(await page.run(status)).toBe("The band's computer is off · Start Docker.");
				expect(await page.run(`${button}.textContent.trim()`)).toBe("Start it");
				await page.run(`(window.pressed = ${button}).focus()`);
				await page.click("window.pressed");
				await page.until(`(${status}) === "The band's computer is starting…"`);
				const now = `({
					same: (${OFF}).contains(window.pressed),
					says: window.pressed.textContent.trim(),
					busy: window.pressed.getAttribute("aria-disabled"),
					focus: document.activeElement === window.pressed,
				})`;
				expect(await page.run(now)).toEqual({ same: true, says: "Starting…", busy: "true", focus: true });
				await page.until(`(${status}) === "The band's computer is still off · Start Docker."`, 10_000);
				expect(await page.run(now)).toEqual({ same: true, says: "Start it", busy: "false", focus: true });
				// where only the owner's fix helps, the words and no button; starting and preparing, none either
				for (const label of ["Off, only the owner's fix helps: bundle-missing", "Starting", "Prepared, the first time"])
					expect(await page.run(`(${group(label)}).querySelectorAll("[data-computer-notice] button").length`)).toBe(0);
				expect(page.errors()).toEqual([]);
			});
		} finally {
			await web.close();
		}
	},
	150_000,
);

it.skipIf(!hasChrome())(
	"puts the button beneath the words on a phone, across the width and 44px tall",
	async () => {
		const web = await webServer();
		try {
			await withPage(section(web.origin, "phone"), { width: 390, height: 844 }, async (page) => {
				await page.until(`Boolean(${button})`, 90_000);
				const box = await page.run<{ height: number; width: number; inner: number; below: boolean }>(`(() => {
					const b = ${button}.getBoundingClientRect();
					const notice = ${button}.closest("[data-computer-notice]");
					const style = getComputedStyle(notice);
					const inner = notice.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
					const words = notice.querySelector("[role=status]").getBoundingClientRect();
					return { height: b.height, width: b.width, inner, below: b.top >= words.bottom };
				})()`);
				expect(box.height).toBe(44);
				expect(Math.abs(box.width - box.inner)).toBeLessThan(1);
				expect(box.below).toBe(true);
				expect(page.errors()).toEqual([]);
			});
		} finally {
			await web.close();
		}
	},
	150_000,
);

it.skipIf(!hasChrome())(
	"says in the open chat that the band's computer is off, and that a press left it still off",
	async () => {
		const home = await tempHome();
		await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
		const host = hostBox(home);
		const daemon = await startDaemon({
			home,
			port: 0,
			models: echoModels().models,
			log: () => {},
			box: {
				...host,
				ensure: async () => {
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
				const line = `document.querySelector("[data-computer-notice] [role=status]")?.textContent ?? ""`;
				const start = `document.querySelector("[data-computer-notice] button")`;
				await page.until(`(${line}) === "The band's computer is off · Start Docker."`, 90_000);
				// beside the composer of the chat that is open, never the raw words of the failure
				expect(
					await page.run(`Boolean(document.querySelector("[data-computer-notice] + *, [data-computer-notice] ~ *"))`),
				).toBe(true);
				expect(await page.run(`document.body.innerText.includes("Cannot connect")`)).toBe(false);
				await page.click(start);
				await page.until(`(${line}) === "The band's computer is still off · Start Docker."`, 10_000);
				expect(await page.run(`document.activeElement === ${start}`)).toBe(true);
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
