/**
 * Settings > Usage shows the tool calls made on each connection's server: a row per connection and account, named by
 * the account's label (its key for one since removed), with its total, opened to the split by what asked for them and
 * to its tools, and it fits a phone's width.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { type WebServer, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

let server: WebServer;
beforeAll(async () => {
	if (!hasChrome()) return;
	server = await webServer();
});
afterAll(async () => {
	await server?.close();
});

const rows = `[...document.querySelectorAll('[aria-label="Calls by connection"] > li')]`;

for (const [width, stage] of [
	[390, "phone"],
	[1440, "desktop"],
] as const)
	it.skipIf(!hasChrome())(`shows connection calls, the most called first, at ${width}px`, async () => {
		const url = `${server.origin}/#/specimen?section=settings-usage&only=1&scheme=light&width=${stage}`;
		await withPage(url, { width, height: 900 }, async (page) => {
			await page.until(`${rows}.length === 3`);
			const shown = await page.run<string[][]>(
				`${rows}.map((li) => [...li.querySelectorAll('summary span')].filter((span) => span.children.length === 0 && !span.closest('[aria-hidden="true"]')).map((span) => span.textContent))`,
			);
			expect(shown).toEqual([
				["X", "Studio", "103 calls"],
				["GitHub", "ana", "39 calls"],
				["X", "2 calls"],
			]);
			await page.run(`${rows}[0].querySelector('summary').click()`);
			await page.until(`${rows}[0].querySelector('details').open`);
			const opened = await page.run<string>(
				`${rows}[0].querySelector('details > div').innerText.replace(/\\s+/g, ' ').trim()`,
			);
			expect(opened).toBe("From agents 4 Approved 3 Cards 0 Watches 96 Sign-ins 0 search_posts 100 create_post 3");
			expect(await page.run<boolean>("document.documentElement.scrollWidth > window.innerWidth")).toBe(false);
			expect(page.errors()).toEqual([]);
		});
	});
