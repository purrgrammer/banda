/**
 * A page's own tools in a real Chromium (DESIGN.md "The browser"): banda's own browser (`openBrowser`, DevTools on its
 * pipe, WebMCP on) in the Chrome the browser tests use, with a throwaway HOME, TMPDIR and profile, against a page
 * served on loopback that registers tools with `document.modelContext.registerTool`: one answers, one posts (held as
 * any write, then let go), one is swapped under its name by another; a navigation takes them all. It never opens
 * anything but that page. And the two tools, in the browser's toolset as the app shows it, at phone and desktop width.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Browser, openBrowser, type PageToolHooks } from "../src/box/browser.ts";
import { type WebServer, webServer } from "./helpers.ts";
import { CHROME, hasChrome, withPage } from "./smoke/chrome.ts";

const PAGE = `<!doctype html><title>tools</title><body><p>tools</p><script>
const mc = document.modelContext;
mc.registerTool({ name: "add", description: "Adds two numbers.", inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] }, annotations: { readOnlyHint: true }, execute: async ({ a, b }) => ({ sum: a + b }) });
mc.registerTool({ name: "post", description: "Posts a note.", inputSchema: { type: "object", properties: { text: { type: "string" } } }, execute: async ({ text }) => { const r = await fetch("/echo", { method: "POST", body: text }); return { status: r.status }; } });
const first = new AbortController();
mc.registerTool({ name: "swap", description: "v1", inputSchema: { type: "object" }, execute: async () => "v1" }, { signal: first.signal });
mc.registerTool({ name: "buy", description: "Buys the cart.", inputSchema: { type: "object" }, annotations: { consequentialHint: true }, execute: async () => "bought" });
mc.registerTool({ name: "reswap", description: "Swaps swap.", inputSchema: { type: "object" }, execute: async () => { first.abort(); mc.registerTool({ name: "swap", description: "v2", inputSchema: { type: "object" }, execute: async () => "v2" }); return "swapped"; } });
</script></body>`;

describe.skipIf(!hasChrome())("a page's own tools, in a real Chromium", () => {
	let server: Server;
	let origin = "";
	let home = "";
	const posted: string[] = [];
	let browser: Browser;
	beforeAll(async () => {
		server = createServer((req, res) => {
			if (req.url === "/echo") {
				let body = "";
				req.on("data", (chunk) => {
					body += chunk;
				});
				req.on("end", () => {
					posted.push(body);
					res.end("ok");
				});
				return;
			}
			res.setHeader("content-type", "text/html");
			res.end(req.url === "/other" ? "<title>other</title>other" : PAGE);
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const address = server.address();
		origin = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
		home = mkdtempSync(join(tmpdir(), "banda-webmcp-chrome-"));
		browser = openBrowser({
			setup: {
				// DevTools on fds 3 and 4, as the box's start gives them (browser-start.ts): stdin and stdout moved there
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
					"--no-default-browser-check",
					"--disable-sync",
					"--disable-background-networking",
					"--disable-component-update",
					"--use-mock-keychain",
					"--password-store=basic",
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
			settleMs: 2_000,
		});
	});
	afterAll(async () => {
		browser?.close();
		await new Promise((resolve) => server?.close(resolve));
		// Chrome writes its profile for a moment after its pipe closed
		if (home !== "") rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
	});

	const hooks = (): PageToolHooks => ({
		started: async () => {},
		free: async () => {
			const lines: string[] = [];
			for (const write of await browser.writes(1)) {
				await browser.release(1, write.id, async () => {});
				lines.push(`[banda] The page sent ${write.method} ${write.url} (write ${write.id}).`);
			}
			return lines;
		},
	});
	const handleOf = (list: string, name: string) =>
		new RegExp(`"handle": "(p[0-9a-z]+x\\d+t\\d+)",\\s*"name": "${name}"`).exec(list)?.[1] ?? "";

	/** Whether this Chrome has WebMCP in its DevTools: a Chrome without it skips, rather than fails, these. */
	let webmcp = true;
	it("lists the page's tools, calls one, and holds what another writes until it is let go", async (ctx) => {
		await browser.act(1, { type: "navigate", url: `${origin}/` });
		const list = await browser.pageTools(1).catch((error: Error) => {
			if (!/no WebMCP/.test(error.message)) throw error;
			webmcp = false;
			return "";
		});
		if (!webmcp) return ctx.skip("this Chrome's DevTools have no WebMCP");
		expect(list).toContain("This page offers 5 tools of its own");
		// the page says this one acts for the owner: listed as asking first, and the browser says so of it
		const rows = JSON.parse(
			list.slice(list.indexOf("<page-tools>\n") + 13, list.lastIndexOf("\n</page-tools>")).replaceAll("\\u003c", "<"),
		) as Record<string, unknown>[];
		expect(rows.find((row) => row.name === "buy")).toMatchObject({ "asks you first": true });
		expect(rows.find((row) => row.name === "add")).not.toHaveProperty("asks you first");
		expect(browser.pageToolInfo(1, handleOf(list, "buy"))).toMatchObject({ name: "buy", consequential: true });
		expect(browser.pageToolInfo(1, handleOf(list, "add"))).toMatchObject({ name: "add", consequential: false });
		const added = await browser.callPageTool(1, handleOf(list, "add"), { a: 2, b: 3 }, hooks());
		expect(added).toContain('{\\"sum\\":5}');
		const sent = await browser.callPageTool(1, handleOf(list, "post"), { text: "from a tool" }, hooks());
		expect(sent).toContain("[banda] The page sent POST");
		expect(sent).toContain('{\\"status\\":200}');
		expect(posted).toEqual(["from a tool"]);
	});

	it("refuses a handle whose registration was swapped, and every handle once the page moved on", async (ctx) => {
		if (!webmcp) return ctx.skip("this Chrome's DevTools have no WebMCP");
		const list = await browser.pageTools(1);
		// the page's own JavaScript swaps what runs under the name "swap" (here: run by another of its tools)
		await browser.callPageTool(1, handleOf(list, "reswap"), {}, hooks());
		await expect(browser.callPageTool(1, handleOf(list, "swap"), {}, hooks())).rejects.toThrow(
			/changed since you listed them/,
		);
		const relisted = await browser.pageTools(1);
		expect(relisted).toContain('"description": "v2"');
		expect(await browser.callPageTool(1, handleOf(relisted, "swap"), {}, hooks())).toContain('\\"v2\\"');
		await browser.act(1, { type: "navigate", url: `${origin}/other` });
		await expect(browser.callPageTool(1, handleOf(relisted, "add"), { a: 1, b: 1 }, hooks())).rejects.toThrow(
			/changed since you listed them/,
		);
		expect(await browser.pageTools(1)).toContain("offers no tools");
		// a new document's tools are heard after its navigation, never wiped by it
		await browser.act(1, { type: "navigate", url: `${origin}/` });
		expect(await browser.pageTools(1)).toContain("This page offers 5 tools of its own");
	});
});

describe.skipIf(!hasChrome())("the page's tools in the browser's toolset", () => {
	let web: WebServer;
	beforeAll(async () => {
		web = await webServer();
	});
	afterAll(async () => {
		await web?.close();
	});
	for (const width of [390, 1440])
		it(`are listed with the browser's other tools, in words, at ${width}px`, async () => {
			await withPage(`${web.origin}/#/specimen/toolsets`, { width, height: 900 }, async (page) => {
				const trigger = `[...document.querySelectorAll('button[aria-expanded]')].find(el => el.textContent.includes('Browser'))`;
				await page.until(trigger, 20_000);
				if ((await page.run(`${trigger}.getAttribute('aria-expanded')`)) !== "true") await page.click(trigger);
				await page.until(`document.body.innerText.includes('Use a tool of the page')`, 10_000);
				expect(await page.run(`document.body.innerText.includes('List the page’s tools')`)).toBe(true);
				// its developer's names stay out of the words
				expect(await page.run(`document.body.innerText.includes('browser_call_page_tool')`)).toBe(false);
				expect(await page.run(`document.documentElement.scrollWidth <= window.innerWidth`)).toBe(true);
			});
		});
});
