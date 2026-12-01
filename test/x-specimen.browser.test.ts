import { mkdir, writeFile } from "node:fs/promises";
import { createServer as createHttpServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { hasChrome, withPage } from "./smoke/chrome.ts";

let server: ViteDevServer;
let listener: Server;
let url: string;

beforeAll(async () => {
	if (!hasChrome()) return;
	listener = createHttpServer((req, res) => server.middlewares(req, res));
	server = await createServer({
		configFile: fileURLToPath(new URL("../web/vite.config.ts", import.meta.url)),
		server: { middlewareMode: true, hmr: { server: listener }, open: false },
		plugins: [
			{
				name: "x-specimen:no-daemon",
				configResolved(config) {
					delete config.server.proxy;
				},
				configureServer(server) {
					server.middlewares.use("/icon.svg", (_req, res) => {
						res.writeHead(204);
						res.end();
					});
				},
			},
		],
	});
	await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
	const address = listener.address();
	if (!address || typeof address === "string") throw new Error("No specimen port");
	url = `http://127.0.0.1:${address.port}/#/specimen`;
});

afterAll(async () => {
	await server?.close();
	if (listener)
		await new Promise<void>((resolve, reject) => listener.close((error) => (error ? reject(error) : resolve())));
});

/**
 * X's cards and drafts in the specimen, at a phone's width and a desktop's: what each says, its links in a post's
 * words, and nothing wider than its frame; and the connect dialog's own-app step, which must fit a phone.
 */
for (const width of [390, 1440])
	it.skipIf(!hasChrome())(
		`X's cards, drafts and own-app sign-in fit ${width}px`,
		async () => {
			await withPage(url, { width, height: 900 }, async (page) => {
				const section = `document.getElementById('x')`;
				await page.until(section);
				await page.run(`${section}.scrollIntoView({block:'center'})`);
				await page.until(`${section}.innerText.includes("Mentions on X")`);
				const text = (words: string) => page.run(`${section}.innerText.includes(${JSON.stringify(words)})`);
				for (const words of [
					"@ana_builds",
					"Replying to @ana_builds",
					"2 images or videos",
					"Mentions on X",
					"No posts match yet",
					"Builds tools for small teams",
					"Open in X",
					"+1 more",
				])
					expect(await text(words), words).toBe(true);
				// a post's @handles are links to their profiles; the image is X's own, its words kept
				expect(await page.run(`${section}.querySelector('a[href="https://x.com/banda_rocks"]') !== null`)).toBe(true);
				expect(await page.run(`${section}.querySelector('[data-post-image]')?.getAttribute('alt') ?? ""`)).toContain(
					"speech bubble",
				);
				expect(
					await page.run(
						`[...${section}.querySelectorAll('[data-scheme]')].every((frame) => frame.scrollWidth <= frame.clientWidth)`,
					),
				).toBe(true);
				expect(await page.run(`document.documentElement.scrollWidth <= innerWidth`)).toBe(true);
				const shots = process.env.BANDA_X_SPECIMEN_SHOTS;
				if (shots !== undefined) {
					await mkdir(shots, { recursive: true });
					await page.run(`${section}.scrollIntoView({block:'start'})`);
					await new Promise((resolve) => setTimeout(resolve, 300));
					await page.shoot(`${shots}/x-${width}.png`);
				}

				// the own-app sign-in: its steps, the callback, the client id, and Sign in held until one is given
				const connect = `document.getElementById('connect')`;
				await page.run(`${connect}.scrollIntoView({block:'center'})`);
				await page.until(`[...document.querySelectorAll('button')].some((b) => b.innerText === "X: your own app")`);
				await page.run(
					`[...document.querySelectorAll('button')].find((b) => b.innerText === "X: your own app").click()`,
				);
				await page.until(`document.querySelector('[data-own-app]') !== null`);
				const dialog = `document.querySelector('[data-connect-step]')`;
				for (const words of [
					"console.x.com",
					"Native app",
					"http://127.0.0.1:7787/oauth/callback",
					"Client ID",
					"spend cap",
				])
					expect(await page.run(`${dialog}.innerText.includes(${JSON.stringify(words)})`), words).toBe(true);
				expect(
					await page.run(
						`[...${dialog}.querySelectorAll('button')].find((b) => /sign in$/i.test(b.innerText.trim()))?.disabled === true`,
					),
				).toBe(true);
				expect(await page.run(`${dialog}.scrollWidth <= ${dialog}.clientWidth + 1`)).toBe(true);
				expect(await page.run(`${dialog}.getBoundingClientRect().right <= innerWidth`)).toBe(true);
				if (shots !== undefined) await page.shoot(`${shots}/x-connect-${width}.png`);
			});
		},
		120_000,
	);
