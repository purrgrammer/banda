/** A click on any install link of the landing page reaches Vercel Web Analytics as a `download` event naming the platform. */
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type WebServer, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

// the landing's own Vite config serves the repository at /, the page at /site/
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

it.skipIf(!hasChrome())(
	"reports a download event per install link clicked, with its platform and release",
	async () => {
		await withPage(`${server?.origin}/site/`, { width: 1440, height: 900 }, async (page) => {
			// the page's modules, the listener's among them, run before the document is complete
			await page.until("document.readyState === 'complete'");
			// The links stay on the page: the event is what is checked, and `va` is Vercel's queue, replaced to be read.
			// The hero's shortcut is given the Mac file by hand, as download-choice.js gives it on a Mac: which file the
			// machine running this gets is that script's own test, and the event must not depend on the machine.
			await page.run(`
			window.sent = [];
			window.va = (...args) => window.sent.push(args);
			document.addEventListener('click', (event) => event.preventDefault(), true);
			document.querySelector('#download').href = document.querySelector('a[data-file="desktop/mac/arm64/dmg"]').href;
			document.querySelector('a[data-file="desktop/mac/arm64/dmg"]').click();
			document.querySelector('#download').click();
			document.querySelector('a[href="https://zapstore.dev/apps/app.banda"]').click();
			document.querySelector('a[href="https://github.com/purrgrammer/banda/releases"]').click();
			document.querySelector('a[href="#downloads"]').click();
			document.querySelector('a[href="https://github.com/purrgrammer/banda"]').click();
		`);
			const version = await page.run<string>(
				`document.querySelector('a[data-file="desktop/mac/arm64/dmg"]').href.split('/releases/download/')[1].split('/')[0]`,
			);
			expect(await page.run("window.sent")).toEqual([
				["event", { name: "download", data: { platform: "mac", version } }],
				["event", { name: "download", data: { platform: "mac", version } }],
				["event", { name: "download", data: { platform: "zapstore" } }],
				["event", { name: "download", data: { platform: "github" } }],
			]);
			expect(page.errors()).toEqual([]);
		});
	},
);
