/**
 * Until #129: a Mac's download on the landing opens, under the button, the steps past macOS's first refusal; the
 * download goes on, focus moves to the steps' heading, and no other platform's download opens them.
 */
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type WebServer, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

let server: WebServer | undefined;
beforeAll(async () => {
	if (!hasChrome()) return;
	server = await webServer({
		daemon: null,
		configFile: fileURLToPath(new URL("../site/vite.config.ts", import.meta.url)),
	});
});
afterAll(async () => {
	await server?.close();
});

it.skipIf(!hasChrome())("opens the Mac steps for a Mac's download only, and moves focus to them", async () => {
	await withPage(`${server?.origin}/site/`, { width: 1440, height: 900 }, async (page) => {
		await page.until("document.readyState === 'complete'");
		await page.run(`
			window.prevented = [];
			document.addEventListener('click', (event) => { window.prevented.push(event.defaultPrevented); event.preventDefault(); });
		`);
		const shown = () => page.run<boolean>("!document.getElementById('mac-guide').hidden");
		expect(await shown()).toBe(false);
		await page.run(`document.querySelector('#download-sub a[data-file="desktop/linux/x64/deb"]').click()`);
		expect(await shown()).toBe(false);
		await page.run(`document.querySelector('#download-sub a[data-file="desktop/mac/arm64/dmg"]').click()`);
		expect(await shown()).toBe(true);
		expect(await page.run("document.activeElement.id")).toBe("mac-guide-title");
		// the page never stops the download itself
		expect(await page.run("window.prevented")).toEqual([false, false]);
		expect(page.errors()).toEqual([]);
	});
});
