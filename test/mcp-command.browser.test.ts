/**
 * The owner adds a server by its command through the app, against a real throwaway daemon and the fake stdio server
 * (test/fixtures/stdio-mcp-server.ts): a configuration pasted as other MCP clients write it fills the form; a
 * variable that changes what runs is refused before anything does; the owner reads all of what will run, one word to a
 * line, before it runs, and nothing is kept or started until they say run it; a value typed for a variable reaches the
 * server, and the details say it runs on this computer and name its variables, never their values. No network, no
 * live provider.
 */
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { CapabilitiesView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

const SERVER = join(import.meta.dirname, "fixtures/stdio-mcp-server.ts");
const SECRET = "typed-secret-0123456789";
/** A secret value that came in the pasted configuration: the owner did not type it, so the review shows it. */
const PASTED = "pasted-secret-0123456789";

const button = (text: string) =>
	`[...document.querySelectorAll('button')].find(el => el.getClientRects().length && el.textContent.trim() === ${JSON.stringify(text)})`;
const labelled = (text: string) =>
	`document.getElementById([...document.querySelectorAll('label')].find(el => el.textContent.trim() === ${JSON.stringify(text)})?.htmlFor)`;
async function click(page: Page, expression: string) {
	await page.until(expression);
	await page.run(`(${expression}).scrollIntoView({block:'center'})`);
	const point = await page.run<{ x: number; y: number }>(
		`(() => {const el=${expression}; const r=el.getBoundingClientRect(); const x=r.x+r.width/2,y=r.y+r.height/2; if(!el.contains(document.elementFromPoint(x,y))) throw new Error('Control is not hit-testable'); return {x,y};})()`,
	);
	await page.input("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
	await page.input("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
}
async function fill(page: Page, label: string, value: string) {
	await page.until(labelled(label));
	await page.run(
		`(() => {const el=${labelled(label)}; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true}));})()`,
	);
}
const phase = (page: Page, value: string) => page.until(`document.querySelector('[data-mcp-phase="${value}"]')`);

for (const width of [390, 1440])
	it.skipIf(!hasChrome())(
		`owner adds a server by its command, pasted, through the app at ${width}`,
		async () => {
			const home = await tempHome();
			await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
			const models = createModels();
			const faux = fauxProvider();
			models.setProvider(faux.provider);
			faux.setResponses(
				Array.from(
					{ length: 20 },
					() => () =>
						fauxAssistantMessage([
							fauxToolCall("message_user", { parts: [{ type: "text", text: "Ready." }] } as never),
						]),
				),
			);
			const daemon = await startDaemon({ home, port: 0, models, box: hostBox(home), log: () => {} });
			const base = `http://127.0.0.1:${daemon.port}`;
			const token = (await readDaemonFile(home))!.token!;
			const view = async () =>
				(await (
					await fetch(`${base}/api/capabilities`, { headers: { authorization: `Bearer ${token}` } })
				).json()) as CapabilitiesView;
			const web = await webServer({
				server: { proxy: { "/api": { target: base, changeOrigin: true, headers: { origin: base } } } },
			});
			try {
				await withPage(`${web.origin}/#token=${token}`, { width, height: 900 }, async (page) => {
					await page.until(`document.body.textContent.includes('Sancho')`);
					await page.run(`location.hash='#/connections'`);
					await page.until(
						`${button("Add MCP server")} || [...document.querySelectorAll('button')].some(el => /^Show \\d+ more$/.test(el.textContent.trim()))`,
					);
					if (!(await page.run<boolean>(`Boolean(${button("Add MCP server")})`)))
						await click(
							page,
							`[...document.querySelectorAll('button')].find(el => /^Show \\d+ more$/.test(el.textContent.trim()))`,
						);
					await click(page, button("Add MCP server"));
					await phase(page, "setup");
					await click(page, button("Command"));
					await page.until(`document.querySelector('[data-mcp-kind="command"]')`);
					await click(
						page,
						`[...document.querySelectorAll('summary')].find(el => el.textContent === 'Paste a configuration')`,
					);
					// pasted as Claude Desktop writes it, with a placeholder for the secret
					await fill(
						page,
						"Configuration",
						JSON.stringify({
							mcpServers: {
								tides: { command: process.execPath, args: [SERVER], env: { TOKEN: "", REGION_KEY: PASTED } },
							},
						}),
					);
					await click(page, button("Fill in"));
					await page.until(`${labelled("Command")}?.value.includes('stdio-mcp-server.ts')`);
					expect(await page.run(`${labelled("Variable 1")}.value`)).toBe("TOKEN");
					expect(await page.run(`${labelled("Name")}.value`)).toBe("Tides");
					expect(await page.run(`${labelled("Value 1")}.type`)).toBe("password");
					expect(
						await page.run(`document.querySelector('[aria-label="Value 1 is secret"]').getAttribute('aria-pressed')`),
					).toBe("true");
					// a variable that changes what runs is refused at review, before anything runs
					await fill(page, "Variable 1", "NODE_OPTIONS");
					await fill(page, "Value 1", "--require /tmp/x.js");
					await click(page, button("Review"));
					await page.until(`document.querySelector('[role="alert"]')?.textContent.includes('changes what runs')`);
					await fill(page, "Variable 1", "TOKEN");
					await fill(page, "Value 1", SECRET);
					// a name given twice is refused: the review would show one value and another would run
					await click(page, button("Add variable"));
					await fill(page, "Variable 3", "REGION_KEY");
					await fill(page, "Value 3", "typed-over-the-pasted-one");
					await click(page, button("Review"));
					await page.until(
						`document.querySelector('[role="alert"]')?.textContent.includes('REGION_KEY is given twice')`,
					);
					expect(await page.run(`Boolean(document.querySelector('[data-local-review]'))`)).toBe(false);
					await click(page, `document.querySelector('[aria-label="Remove variable 3"]')`);
					await click(page, button("Review"));
					// all of what runs, before it runs: one word to a line, none cut short
					await page.until(`document.querySelector('[data-local-review]')`);
					const review = await page.run<{ text: string; words: string[] }>(
						`(() => { const el = document.querySelector('[data-local-review]'); return { text: el.textContent, words: [...el.querySelectorAll('ol li')].map(li => li.textContent) }; })()`,
					);
					expect(review.text).toContain("Runs on this computer, with your access.");
					expect(review.words).toEqual([process.execPath, SERVER]);
					expect(review.text).toContain("TOKEN");
					// the secret the owner typed stays hidden; the one that came pasted is read as it will be given
					expect(review.text).toContain("secret, hidden");
					expect(review.text).not.toContain(SECRET);
					expect(
						await page.run(`document.querySelector('[data-local-review] [data-pasted-secret]')?.textContent`),
					).toBe(PASTED);
					expect(review.text).toContain("secret, as pasted: hidden once it runs");
					// nothing is kept and nothing runs until the owner says so
					expect(existsSync(join(home, "auth", "servers"))).toBe(false);
					expect(existsSync(join(home, "run", "mcp"))).toBe(false);
					expect((await view()).connections.some((each) => each.name === "tides")).toBe(false);
					expect(await page.run("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
					await click(page, button("Run it and check"));
					await phase(page, "review");
					await page.until(`document.querySelector('[data-local-command]')`);
					const shown = await page.run<string>(`document.querySelector('[data-local-command]').textContent`);
					expect(shown).toContain("Runs on this computer, with your access.");
					expect(shown).toContain("stdio-mcp-server.ts");
					expect(shown).toContain("TOKEN");
					expect(await page.run(`document.body.innerHTML.includes(${JSON.stringify(SECRET)})`)).toBe(false);
					// once it runs, a pasted secret is a secret like any other
					expect(await page.run(`document.body.innerHTML.includes(${JSON.stringify(PASTED)})`)).toBe(false);
					const added = (await view()).connections.find((each) => each.name === "tides")!;
					expect(added).toMatchObject({
						state: "connected",
						accepted: { connection: { where: "this computer", local: { env: ["REGION_KEY", "TOKEN"] } } },
					});
					expect(JSON.stringify(await view())).not.toContain(SECRET);
					expect(JSON.stringify(await view())).not.toContain(PASTED);
					expect(await page.run("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
					expect(page.errors()).toEqual([]);
				});
			} finally {
				await web.close();
				await daemon.close();
			}
		},
		90000,
	);
