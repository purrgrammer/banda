/**
 * LIVE, opt-in (`BANDA_LIVE_BITREFILL=1`), never in CI: a page's own tools on bitrefill.com, the real site, in banda's
 * own browser (DevTools on its pipe, WebMCP on) in the Chrome the browser tests use, with a throwaway profile and no
 * session of anyone's. It lists the site's tools and calls only `search-products`, which the site says only reads; the
 * write gate holds anything else the page writes, and the test lets go nothing. Bitrefill's edge answers a
 * HeadlessChrome user agent with a challenge page, so this test's browser says it is a desktop Chrome (banda's does
 * not: DESIGN.md "The browser").
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PageToolSaid } from "../src/box/browser.ts";
import { type Browser, openBrowser } from "../src/box/browser.ts";
import { CHROME, hasChrome } from "./smoke/chrome.ts";

/** A page tool's call as the model reads it: its answer, then the page. */
const joined = (said: Promise<PageToolSaid>) => said.then(({ answer, page }) => `${answer}\n\n${page}`);

const LIVE = process.env.BANDA_LIVE_BITREFILL === "1";
const UA =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";

describe.skipIf(!LIVE || !hasChrome())("LIVE: bitrefill.com's own tools", () => {
	let home = "";
	let browser: Browser;
	beforeAll(() => {
		home = mkdtempSync(join(tmpdir(), "banda-webmcp-live-"));
		browser = openBrowser({
			setup: {
				command: async () => [
					"/bin/sh",
					"-c",
					'exec 3<&0 4>&1 1>&2; exec "$@"',
					"sh",
					"/usr/bin/env",
					"-i",
					`HOME=${home}`,
					`TMPDIR=${home}`,
					"PATH=/usr/bin:/bin",
					CHROME,
					"--headless=new",
					"--remote-debugging-pipe",
					`--user-data-dir=${join(home, "profile")}`,
					"--no-first-run",
					"--disable-sync",
					"--use-mock-keychain",
					"--password-store=basic",
					`--user-agent=${UA}`,
					"--disable-features=DeclarativeWebMCP",
					"--enable-features=WebMCP",
					"about:blank",
				],
				login: { username: "u", password: "p" },
			},
			ensure: async () => {},
			tell: async () => {},
			log: () => {},
			webmcp: true,
			settleMs: 5_000,
		});
	});
	afterAll(() => {
		browser?.close();
		if (home !== "") rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
	});

	it("lists its tools and searches its catalog", async () => {
		await browser.act(1, { type: "navigate", url: "https://www.bitrefill.com/" });
		await browser.act(1, { type: "wait", seconds: 10 });
		const list = await browser.pageTools(1);
		for (const name of ["search-products", "get-product-details", "buy-products"]) expect(list).toContain(`"${name}"`);
		const handle = /"handle": "(p[0-9a-z]+x\d+t\d+)",\s*"name": "search-products"/.exec(list)?.[1] ?? "";
		const said = await joined(
			browser.callPageTool(
				1,
				handle,
				{ query: "amazon", country: "US", limit: 2 },
				{ started: async () => {}, free: async () => [] },
			),
		);
		expect(said).toContain("The page's tool answered");
		expect(said).toContain("amazon");
	}, 120_000);

	// The checkout loads its captcha inside the call: its frame swaps to another process and Chromium drops the answer
	// while the page's script goes on. The invoice the script then posts is never let go here, so no order is made.
	it("buy-products: the browser loses the answer as the checkout loads its captcha, and banda says the tool may finish", async () => {
		await browser.act(1, { type: "navigate", url: "https://www.bitrefill.com/us/en/" });
		await browser.act(1, { type: "wait", seconds: 10 });
		const list = await browser.pageTools(1);
		const handle = /"handle": "(p[0-9a-z]+x\d+t\d+)",\s*"name": "buy-products"/.exec(list)?.[1] ?? "";
		const input = {
			cart_items: [{ product_id: "ppq-ai-international", package_value: 1 }],
			payment_method: "lightning",
			email: "webmcp-live-test@example.com",
		};
		const info = await browser.pageToolInfo(1, handle, input);
		if (typeof info === "string") throw new Error(info);
		const sent: string[] = [];
		try {
			const { answer } = await browser.callPageTool(1, handle, input, {
				started: async () => {},
				free: async () => {
					for (const write of await browser.writes(1)) {
						if (/\/accounts\/invoice/.test(write.url)) continue;
						await browser.release(1, write.id, async () => {});
						sent.push(write.url);
					}
					return [];
				},
				approved: { digest: info.digest, origin: info.origin },
			});
			expect(answer).toContain("The browser lost the page tool's answer");
			expect(answer).toContain("Do not call it again");
		} finally {
			for (const write of await browser.writes(1)) await browser.drop(1, write.id);
		}
		expect(sent.filter((url) => /\/accounts\/invoice/.test(url))).toEqual([]);
	}, 120_000);
});
