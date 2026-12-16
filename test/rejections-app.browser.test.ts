/**
 * A change that does not happen, in the app itself against a real daemon, through the control the owner presses: the
 * enlarged browser's Take over, which a daemon whose computer has no browser refuses; a group's rename, which the
 * daemon refuses once the group is archived; and a removal the daemon never answers. Each says so in a line where it
 * was pressed, in the daemon's words when it gave some, and what was typed is kept.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

/** In the page: the element `selector` picks whose label or own text is `name`. */
const named = (name: string, selector = "button") =>
	`[...document.querySelectorAll(${JSON.stringify(selector)})].find((each) => each.getAttribute("aria-label") === ${JSON.stringify(name)} || each.textContent?.trim() === ${JSON.stringify(name)})`;

/** In the page, before the app: `holdPushes()` keeps what its streams read from it until `passPushes()`. */
const HOLDABLE = `{
	const { read } = ReadableStreamDefaultReader.prototype;
	let held = Promise.resolve();
	window.passPushes = () => {};
	window.holdPushes = () => { held = new Promise((resolve) => { window.passPushes = resolve; }); };
	ReadableStreamDefaultReader.prototype.read = async function () {
		const chunk = await read.call(this);
		await held;
		return chunk;
	};
}`;

/** Focus the element `expression` gives and press Enter on it, as a keyboard would. */
async function enter(page: Page, expression: string) {
	await page.run(`(${expression}).focus()`);
	for (const type of ["keyDown", "keyUp"])
		await page.input("Input.dispatchKeyEvent", {
			type,
			key: "Enter",
			code: "Enter",
			windowsVirtualKeyCode: 13,
			...(type === "keyDown" ? { text: "\r" } : {}),
		});
}

/** The one line within `scope`, and whether `control` has the focus and is described by it. */
const standing = (page: Page, scope: string, control: string) =>
	page.run<{ lines: string[]; focus: boolean; described: boolean }>(`(() => {
		const lines = [...(${scope}).querySelectorAll("[role=alert][data-act-problem]")];
		const control = ${control};
		return {
			lines: lines.map((line) => line.textContent),
			focus: document.activeElement === control,
			described: control.getAttribute("aria-describedby") === lines[0]?.id,
		};
	})()`);

it.skipIf(!hasChrome())(
	"says a take-over and a rename the daemon refuses, and a removal it never answers, where each was pressed",
	async () => {
		const home = await tempHome();
		await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
		const daemon = await startDaemon({ home, port: 0, models: echoModels().models, log: () => {}, box: hostBox(home) });
		let closed = false;
		const close = async () => {
			if (!closed) await daemon.close();
			closed = true;
		};
		const token = (await readDaemonFile(home))?.token ?? "";
		const owner = async <T>(path: string, body?: object): Promise<T> => {
			const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
				method: "POST",
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-banda-api": "9" },
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			});
			return (await response.json()) as T;
		};
		const web = await webServer({ daemon: daemon.port });
		try {
			await owner("/greeting/skip");
			const { room } = await owner<{ room: number }>("/groups", { members: ["sancho"], name: "Trip" });
			await withPage(`${web.origin}/#token=${token}`, { width: 1280, height: 900 }, async (page) => {
				await page.until("document.body.innerText.trim().length > 0", 90_000);
				await page.goto(`${web.origin}/#/g/${room}`);
				await page.reload();
				await page.until(`Boolean(${named("Trip: open its panel")})`, 90_000);

				// the enlarged browser, as a chat's card opens it: this computer has no browser, so the daemon refuses
				await page.run(`import("/src/lib/browser.ts").then((browser) => browser.setBrowserOpen(1))`);
				const takeOver = named("Take over", "[role=dialog] button");
				await page.until(`Boolean(${takeOver})`);
				await enter(page, takeOver);
				await page.until(`Boolean(document.querySelector("[role=dialog] [role=alert]"))`, 10_000);
				const window = await standing(page, `document.querySelector("[role=dialog]")`, takeOver);
				expect(window).toMatchObject({ focus: true, described: true });
				expect(window.lines).toEqual(["Couldn't take over. Browsing is not available on this computer."]);
				// (a take-over that may have reached the daemon keeps the window until the page is given back, which this
				// daemon cannot do either: the page is loaded again instead, holding what the daemon pushes when told to)
				await page.input("Page.addScriptToEvaluateOnNewDocument", { source: HOLDABLE });
				await page.reload();
				await page.until(`Boolean(${named("Trip: open its panel")})`, 90_000);

				// the group's panel, the new name typed; then the group is archived elsewhere, so the daemon refuses it
				await page.click(named("Trip: open its panel"));
				await page.until(`Boolean(${named("Trip: rename")})`);
				await page.click(named("Trip: rename"));
				const name = `document.querySelector('input[aria-label="The group\\'s name"]')`;
				await page.until(`Boolean(${name})`);
				await page.run(`(${name}).focus(), (${name}).select()`);
				await page.input("Input.insertText", { text: "Lisbon" });
				// the page hears of the archive only once its refusal was read: told at once, it would swap the chat for its
				// archived page, and the form with it, before or after Enter as the push's timing has it
				await page.run("window.holdPushes()");
				await owner(`/groups/${room}/archive`, { archived: true });

				// renamed with Enter: the form stays, the name as typed, and says why under it in the daemon's words
				await enter(page, name);
				await page.until(`Boolean(document.querySelector("[data-act-problem]"))`, 20_000);
				const renamed = await standing(page, "document", named("Save"));
				expect(renamed.lines).toEqual([
					"Couldn't rename Trip. This group is archived: restore it from Settings first.",
				]);
				expect(renamed.described).toBe(true);
				expect(await page.run(`(${name}).value`)).toBe("Lisbon");

				// restored, and the page shown the restore before the daemon goes. The daemon pushes its changes in batches
				// (100 ms): a batch read while the group was archived swaps the chat for its archived page, which drops the
				// panel, and a restore pushed after the daemon went never comes back to it
				await owner(`/groups/${room}/archive`, { archived: false });
				await page.run("window.passPushes()");
				await page.until(`document.body.innerText.includes("You restored the group")`);
				if (!(await page.run<boolean>(`Boolean(${named("Remove")})`))) await page.click(named("Trip: open its panel"));
				await page.until(`Boolean(${named("Remove")})`);
				// then the daemon goes and the page has no way to it: what is pressed now gets no answer
				await close();
				await page.input("Network.enable", {});
				await page.input("Network.emulateNetworkConditions", {
					offline: true,
					latency: 0,
					downloadThroughput: -1,
					uploadThroughput: -1,
				});

				// a member removed: its confirm, then the line under the members, the focus on Remove
				await enter(page, named("Remove"));
				await page.until(`Boolean(${named("Remove", "[role=alertdialog] button")})`);
				await page.click(named("Remove", "[role=alertdialog] button"));
				await page.until(`!document.querySelector("[role=alertdialog]")`);
				const members = `(${named("Remove")}).closest("section")`;
				await page.until(`Boolean((${members}).querySelector("[data-act-problem]"))`, 20_000);
				const removed = await standing(page, members, named("Remove"));
				expect(removed).toMatchObject({ focus: true, described: true });
				expect(removed.lines).toEqual([
					"Couldn't remove Sancho. banda on this computer didn't answer. Check it's still running.",
				]);
			});
		} finally {
			await web.close();
			await close();
		}
	},
	180_000,
);
