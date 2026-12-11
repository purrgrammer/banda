/**
 * The band's computer in the chat (the specimen's "computer-notice" section, whose Start it tries for a moment and comes
 * back still off): the button stays where it is, says "Starting…" and keeps the focus while the press runs, the line
 * says it is starting, then that the computer is still off, with its fix, the focus still on the button. On a phone the
 * button sits beneath the words, across the width and 44px tall; where pressing cannot help there is none.
 */
import { realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ComputerError } from "../src/box/problem.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome, type WebServer, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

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

/**
 * The notice driven through test/fixtures/computer-notice-page.ts on the specimen's page: the daemon's state and each
 * press's answer are the test's, so a sequence the real box takes minutes or a tool call to make is a few lines.
 */
describe.skipIf(!hasChrome())("the notice, driven", () => {
	let web: WebServer;
	beforeAll(async () => {
		web = await webServer();
	}, 120_000);
	afterAll(() => web?.close());
	const OFF = { state: "offline", problem: "docker-stopped" } as const;
	const driven = async (first: object, use: (page: Page) => Promise<void>) =>
		withPage(section(web.origin, "desktop"), { width: 1440, height: 900 }, async (page) => {
			await page.until(`Boolean(${button})`, 90_000);
			const fixture = await realpath(fileURLToPath(new URL("./fixtures/computer-notice-page.ts", import.meta.url)));
			await page.run(
				`import(${JSON.stringify(`/@fs${fixture}`)}).then((m) => { window.n = m.mount(${JSON.stringify(first)}); })`,
			);
			await use(page);
			expect(page.errors()).toEqual([]);
		});
	const OFF_LINE = "The band's computer is off · Start Docker.";
	const STARTING = "The band's computer is starting…";

	it("forgets what a press came to once the computer was anything but off: off later is off, with no refusal", async () => {
		await driven(OFF, async (page) => {
			await page.until(`window.n.line() === ${JSON.stringify(OFF_LINE)}`);
			await page.run("window.n.button().click()");
			await page.until("window.n.presses.length === 1");
			await page.run(`window.n.answer(${JSON.stringify(OFF)})`);
			await page.until(`window.n.line() === "The band's computer is still off · Start Docker."`);
			await page.run(`window.n.set({ state: "up" })`);
			await page.until(`window.n.line() === ""`);
			await page.run(`window.n.set(${JSON.stringify(OFF)})`);
			await page.until(`window.n.line() !== ""`);
			expect(await page.run("window.n.line()")).toBe(OFF_LINE);
			// a refusal goes the same way
			await page.run("window.n.button().click()");
			await page.until("window.n.presses.length === 1");
			await page.run(`window.n.refuse("There is no computer to start here.", 409)`);
			await page.until(`window.n.alert() === "There is no computer to start here."`);
			await page.run(`window.n.set({ state: "up" })`);
			await page.until(`window.n.line() === ""`);
			await page.run(`window.n.set(${JSON.stringify(OFF)})`);
			await page.until(`window.n.line() !== ""`);
			expect(await page.run("({ line: window.n.line(), alert: window.n.alert() })")).toEqual({
				line: OFF_LINE,
				alert: null,
			});
		});
	}, 150_000);

	it("says a start from elsewhere once it has run a second, never one over sooner; the owner's press at once", async () => {
		await driven({ state: "up" }, async (page) => {
			// a 300 ms bring-up: nothing, at any moment, and a second after it the same
			await page.run(
				`new Promise((done) => { window.n.set({ state: "starting" }); setTimeout(() => { window.n.set({ state: "up" }); setTimeout(done, 1500); }, 300); })`,
			);
			expect(await page.run("window.n.seen.filter((s) => s.text !== '')")).toEqual([]);
			// a 3 s one: said once it has run about a second, and gone at once when it is up
			const from = await page.run<number>(`window.n.set({ state: "starting" })`);
			await page.until(`window.n.line() === ${JSON.stringify(STARTING)}`, 5_000);
			const after = await page.run<number>(`window.n.seen.find((s) => s.text !== "").at - ${from}`);
			expect(after).toBeGreaterThanOrEqual(950);
			expect(after).toBeLessThan(2_000);
			await page.run(`new Promise((done) => setTimeout(done, 2000 - ${after}))`);
			expect(await page.run("window.n.line()")).toBe(STARTING);
			await page.run(`window.n.set({ state: "up" })`);
			expect(await page.run("window.n.line()")).toBe("");
			// off, at once; the owner's press, at once and without a gap while the start it asked for runs on
			const off = await page.run<number>(`(window.n.seen.length = 0, window.n.set(${JSON.stringify(OFF)}))`);
			await page.until(`window.n.line() === ${JSON.stringify(OFF_LINE)}`);
			expect(await page.run<number>(`window.n.seen[0].at - ${off}`)).toBeLessThan(200);
			await page.run("window.n.button().click()");
			expect(await page.run("window.n.line()")).toBe(STARTING);
			await page.run(`(window.n.set({ state: "starting" }), window.n.answer({ state: "starting" }))`);
			await page.run("new Promise((done) => setTimeout(done, 500))");
			expect(await page.run("window.n.line()")).toBe(STARTING);
			await page.run(`window.n.set({ state: "up" })`);
			await page.until(`window.n.line() === ""`);
			const texts = await page.run<string[]>("window.n.seen.map((s) => s.text)");
			expect(texts).toEqual([OFF_LINE, STARTING, ""]);
		});
	}, 150_000);

	it("takes one press while one runs, the keyboard's included, and says a wordless failure in banda's words", async () => {
		await driven(OFF, async (page) => {
			await page.until(`window.n.line() === ${JSON.stringify(OFF_LINE)}`);
			await page.run("window.n.button().focus()");
			const enter = async () => {
				// a button acts on the key's text, as a real Enter carries it
				for (const type of ["keyDown", "keyUp"])
					await page.input("Input.dispatchKeyEvent", {
						type,
						key: "Enter",
						code: "Enter",
						windowsVirtualKeyCode: 13,
						...(type === "keyDown" ? { text: "\r" } : {}),
					});
			};
			await enter();
			await page.until(`window.n.button().getAttribute("aria-disabled") === "true"`);
			await enter();
			await page.run("new Promise((done) => setTimeout(done, 200))");
			expect(await page.run("window.n.presses.length")).toBe(1);
			await page.run(`window.n.refuse("HTTP 500", 500, false)`);
			await page.until("window.n.alert() !== null");
			expect(await page.run("window.n.alert()")).toBe("banda on this computer hit a problem. Try again in a moment.");
			expect(await page.run("document.body.innerText.includes('HTTP 500')")).toBe(false);
		});
	}, 150_000);
});
