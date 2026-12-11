/**
 * Manual walkthrough of servers not carried over, on a copy of the home 0.1.0-alpha.8 made (Charts by its address,
 * Almanac a command the agent wrote) with a fake MCP server standing in for Charts' address: Connections with both
 * rows; Add again opening the form filled in while the daemon sends nothing anywhere; Check server adding it under its
 * name, so its row goes; Forget taking Almanac. At 1440 light and 390 dark; screenshots go to BANDA_SHOTS (a folder
 * under /tmp unless said). Build the app first: `npm run build:web`.
 */
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDaemon } from "../../src/daemon.ts";
import { readDaemonFile } from "../../src/home.ts";
import type { CapabilitiesView } from "../../src/server/api.ts";
import { hostBox } from "../fixtures/host-box.ts";
import { startFakeMcp } from "../fixtures/mcp-server.ts";
import { echoModels } from "../fixtures/models.ts";
import { type Page, withPage } from "./chrome.ts";

const ADDRESS = "https://charts.example/mcp";
const shots = process.env.BANDA_SHOTS ?? (await mkdtemp(join(tmpdir(), "banda-earlier-servers-shots-")));
await mkdir(shots, { recursive: true });
const settle = () => new Promise((resolve) => setTimeout(resolve, 600));
const button = (words: string, within = "document") =>
	`[...${within}.querySelectorAll('button')].find(el => el.getClientRects().length > 0 && el.textContent.trim() === ${JSON.stringify(words)})`;
const row = (name: string) => `document.querySelector('[data-earlier="${name}"]')`;
function check(ok: unknown, what: string): void {
	if (!ok) throw new Error(what);
}

for (const [width, scheme] of [
	[1440, "light"],
	[390, "dark"],
] as const) {
	const fake = await startFakeMcp({ auth: "none" });
	// what the daemon sends to Charts' address goes to the fake; anything else (GitHub, which the home added) is refused
	// here, never sent to the network
	const sent: string[] = [];
	const routed: typeof fetch = (input, init) => {
		const url = input instanceof Request ? input.url : String(input);
		if (!url.startsWith("https://charts.example/")) return Promise.reject(new TypeError("no network in a walkthrough"));
		sent.push(url);
		return fetch(url.replace("https://charts.example", fake.origin), init);
	};
	const home = await mkdtemp(join(tmpdir(), "banda-earlier-servers-"));
	await cp(join(import.meta.dirname, "../fixtures/homes/0.1.0-alpha.8"), home, { recursive: true });
	const daemon = await startDaemon({
		home,
		port: 0,
		models: echoModels().models,
		box: hostBox(home),
		web: join(import.meta.dirname, "../../web/dist"),
		fetch: routed,
		log: () => {},
	});
	const base = `http://127.0.0.1:${daemon.port}`;
	const token = (await readDaemonFile(home))?.token ?? "";
	const capabilities = async () =>
		(await (
			await fetch(`${base}/api/capabilities`, { headers: { authorization: `Bearer ${token}` } })
		).json()) as CapabilitiesView;
	const shoot = async (page: Page, name: string) => {
		await settle();
		check(!(await page.run("document.documentElement.scrollWidth > innerWidth")), `${name}: overflow`);
		await page.shoot(join(shots, `${name}-${width}-${scheme}.png`));
	};
	try {
		await withPage(`${base}/#token=${token}`, { width, height: width < 768 ? 844 : 1000 }, async (page) => {
			await page.run(`localStorage.setItem("banda.theme", ${JSON.stringify(scheme)})`);
			await page.run("location.hash = '#/connections'; location.reload()");
			// 1. Connections: both rows, each saying what it was
			await page.until(`${row("charts")} && ${row("almanac")}`, 30_000);
			const charts = await page.run<string>(`${row("charts")}.innerText`);
			check(charts.includes(`An earlier version had this server at ${ADDRESS}`), `charts row: ${charts}`);
			const almanac = await page.run<string>(`${row("almanac")}.innerText`);
			check(almanac.includes("banda no longer runs a server an agent wrote"), `almanac row: ${almanac}`);
			check(!almanac.includes("Add again"), "the agent's own server offers Add again");
			await shoot(page, "connections");

			// 2. Add again: the form, filled in; nothing sent anywhere, nothing added
			await page.click(button("Add again", row("charts")));
			await page.until(`document.querySelector('input[type=url]')?.value === ${JSON.stringify(ADDRESS)}`, 30_000);
			check(
				await page.run("[...document.querySelectorAll('input')].some(el => el.value === 'Charts')"),
				"the name is not filled in",
			);
			await settle();
			check(sent.length === 0, `sent before the owner confirmed: ${sent.join(", ")}`);
			check(
				!(await capabilities()).connections.some((each) => each.name === "charts"),
				"added before the owner confirmed",
			);
			await shoot(page, "add-again");

			// 3. Check server: added under its name, and the row goes
			await page.click(button("Check server"));
			await page.until(
				"!document.querySelector('input[type=url]') && /Connect Charts|Review Charts/.test(document.body.innerText)",
				30_000,
			);
			check(
				sent.some((url) => url.startsWith(ADDRESS)),
				"Check server sent nothing",
			);
			const after = await capabilities();
			check(
				after.connections.some((each) => each.name === "charts"),
				"charts was not added under its name",
			);
			check(!after.earlier?.some((each) => each.name === "charts"), "charts' row stayed");
			await shoot(page, "added-again");

			// 4. Forget Almanac, confirmed
			await page.run("location.hash = '#/connections'");
			await page.until(`${row("almanac")} && !${row("charts")}`, 30_000);
			await page.click(button("Forget", row("almanac")));
			await page.until("document.querySelector('[role=alertdialog]')", 30_000);
			await shoot(page, "forget-confirm");
			await page.click(button("Forget", "document.querySelector('[role=alertdialog]')"));
			await page.until(`!${row("almanac")}`, 30_000);
			check((await capabilities()).earlier === undefined, "a row stayed after Forget");
			check(page.errors().length === 0, `page errors: ${page.errors().join("\n")}`);
		});
	} finally {
		await daemon.close();
		await fake.close();
		await rm(home, { recursive: true, force: true });
	}
}
console.log(shots);
process.exit(0);
