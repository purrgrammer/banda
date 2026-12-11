/**
 * A refused or unread answer on a watch is said where the owner gave it, in the app against a daemon (DESIGN.md
 * "Copy"): Follow from an object's card when GitHub fails its first look, Check now on the panel's row with GitHub
 * down, and the watch's detail, whose Pause and Resume keep the focus on the button pressed. A line read out
 * (`role="alert"`) beneath what was pressed, the pressed button described by it and still focused, no toast, and the
 * next try clears it.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { githubObjectDefinition, startGithubObjects } from "./fixtures/github-objects.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

const PR = "https://github.com/acme/banda/pull/34";
const KEY = "fake-key-0123456789";

/** Focus what `expression` finds and press Enter on it, as a keyboard does. */
async function enter(page: Page, expression: string) {
	await page.run(`(window.pressed = ${expression}).focus()`);
	await page.input("Input.dispatchKeyEvent", {
		type: "keyDown",
		key: "Enter",
		code: "Enter",
		windowsVirtualKeyCode: 13,
		text: "\r",
	});
	await page.input("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
}

const byText = (selector: string, text: string) =>
	`[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}))`;

/** The problem line, the focus and the toasts, as the owner's screen reader and eyes have them. */
const said = (page: Page) =>
	page.run<{
		line: string | null;
		lineId: string | null;
		focused: boolean;
		describedBy: string | null;
		toasts: number;
	}>(`(() => {
		const line = document.querySelector("[role=alert][data-act-problem]");
		return {
			line: line?.textContent ?? null,
			lineId: line?.id ?? null,
			focused: document.activeElement === window.pressed,
			describedBy: window.pressed?.getAttribute("aria-describedby") ?? null,
			toasts: document.querySelectorAll("[data-sonner-toast]").length,
		};
	})()`);

it.skipIf(!hasChrome())(
	"says a refused Follow, an unread Check now and keeps the detail's focus through Pause and Resume",
	async () => {
		// GitHub, faked: its reads fail while `failing` counts down, or all of them while it is down
		const fake = await startGithubObjects({ auth: "key" });
		const original = fake.onCall;
		let failing = 0;
		let down = false;
		fake.onCall = async (tool, args, auth) => {
			if (down) return { text: `upstream exploded; token=${KEY}`, isError: true };
			if (failing > 0 && tool === "pull_request_read") {
				failing--;
				return { text: `Fake GitHub unavailable; token=${KEY}`, isError: true };
			}
			return original?.(tool, args, auth) ?? { text: "{}" };
		};
		// the agent shows the pull request as a card
		const faux = fauxProvider({ tokensPerSecond: 400 });
		const models = createModels();
		models.setProvider(faux.provider);
		faux.setResponses(
			Array.from({ length: 50 }, () => (context: { messages: { role: string }[] }) => {
				const last = context.messages.filter((m) => m.role !== "system").at(-1);
				if (last?.role !== "user") return fauxAssistantMessage("Done.");
				return fauxAssistantMessage([fauxToolCall("message_user", { text: "Here:", objects: [PR] } as never)], {
					stopReason: "toolUse",
				});
			}) as never,
		);
		const home = await tempHome();
		await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
		const shipped = join(home, "shipped");
		await mkdir(shipped, { recursive: true });
		await writeFile(join(shipped, "github.json"), githubObjectDefinition(fake.url, "key"));
		const daemon = await startDaemon({ home, port: 0, shipped, models, box: hostBox(home), log: () => {} });
		const port = process.env.BANDA_PORT;
		process.env.BANDA_PORT = String(daemon.port);
		const web = await webServer();
		try {
			const token = (await readDaemonFile(home))?.token ?? "";
			const api = (path: string, body: unknown) =>
				fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
					method: "POST",
					headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
					body: JSON.stringify(body),
				});
			await api("/capabilities/connections/github/add", {});
			await api("/capabilities/connections/github/key", { key: KEY, agent: "sancho" });
			await api("/messages", { agent: "sancho", text: "show objects" });
			await withPage(`${web.origin}/#token=${token}`, { width: 1280, height: 900 }, async (page) => {
				await page.until("document.body.innerText.trim().length > 0", 90_000);
				await page.run("location.hash = '#/a/sancho'");
				const menu = `document.querySelector('[aria-label^="Actions for"]')`;
				await page.until(menu, 60_000);

				// Follow, refused: GitHub fails the first look
				failing = 1;
				await enter(page, menu);
				await page.run("void (window.trigger = window.pressed)");
				await page.until(byText("[role=menuitem]", "Follow until merged"));
				await enter(page, byText("[role=menuitem]", "Follow until merged"));
				await page.until(`document.querySelector("[role=alert][data-act-problem]")`);
				// the menu closed: the focus is back on its button, the one the owner pressed
				await page.until("document.activeElement === window.trigger", 5_000);
				await page.run("void (window.pressed = window.trigger)");
				const refused = await said(page);
				expect(refused.line).toMatch(/^Couldn't follow it\. /);
				expect(refused.line).not.toContain(KEY);
				expect(refused).toMatchObject({ focused: true, describedBy: refused.lineId, toasts: 0 });
				// the next try clears it, and holds
				await enter(page, menu);
				await page.until(byText("[role=menuitem]", "Follow until merged"));
				await enter(page, byText("[role=menuitem]", "Follow until merged"));
				await page.until(
					`!document.querySelector("[role=alert][data-act-problem]") && document.querySelector("[data-following]")`,
				);

				// Check now on the panel's row, GitHub down: the look ran and could not read, said on the row
				await page.click(`document.querySelector('[aria-label="Show the panel"]')`);
				const more = `document.querySelector('[aria-label$=": more"]')`;
				await page.until(more, 20_000);
				down = true;
				await enter(page, more);
				await page.run("void (window.trigger = window.pressed)");
				await page.until(byText("[role=menuitem]", "Check now"));
				await enter(page, byText("[role=menuitem]", "Check now"));
				await page.until(`document.querySelector("li [role=alert][data-act-problem]")`, 20_000);
				await page.until("document.activeElement === window.trigger", 5_000);
				await page.run("void (window.pressed = window.trigger)");
				const unread = await said(page);
				expect(unread.line).toMatch(/^Couldn't check it\. /);
				expect(unread.line).not.toContain(KEY);
				expect(unread).toMatchObject({ focused: true, describedBy: unread.lineId, toasts: 0 });
				down = false;

				// the detail: Pause, then Resume, each keeping the focus on the button pressed
				await page.click(`document.querySelector('[aria-label$=": open"]')`);
				const pause = byText("[data-watch-controls] button", "Pause");
				await page.until(pause, 10_000);
				await enter(page, pause);
				await page.until(`window.pressed.textContent.trim() === "Resume"`, 10_000);
				expect(await page.run("document.activeElement === window.pressed")).toBe(true);
				await enter(page, "window.pressed");
				await page.until(`window.pressed.textContent.trim() === "Pause"`, 10_000);
				expect(await page.run("document.activeElement === window.pressed")).toBe(true);
				expect(await page.run("window.pressed.isConnected")).toBe(true);
			});
		} finally {
			if (port === undefined) delete process.env.BANDA_PORT;
			else process.env.BANDA_PORT = port;
			await web.close();
			await daemon.close();
			await fake.close();
		}
	},
	240_000,
);
