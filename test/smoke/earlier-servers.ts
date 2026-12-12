/**
 * Manual walkthrough of servers not carried over, on a copy of the home 0.1.0-alpha.8 made (Charts by its address, with
 * an account on for Sancho; Almanac a command the agent wrote) and three more rows: at an address the add form
 * refuses, under a name banda now ships (Slack, signed in as Charts was), and Maps at Charts' address. A fake MCP server stands in for Charts'
 * address. Connections with the rows, each naming its host; the Add again link opened by a reload, its form filled in,
 * saying what Check server does, while the daemon sends nothing anywhere; Check server replacing the earlier sign-in,
 * a reload before the key, and the review starting with Sancho chosen; a link naming another agent on Charts, now in
 * use, choosing nothing; Maps then at an address Charts has, and its Add again link saying so as a stale one says it
 * is gone; Forget taking Almanac; Slack as banda ships it added, which ends the earlier Slack and its sign-in. At 1440 light and 390 dark; screenshots go to BANDA_SHOTS (a folder under /tmp unless said). Build
 * the app first: `npm run build:web`.
 */
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { Accepted } from "../../src/core/agents.ts";
import { ADDRESS_REFUSED, Connected } from "../../src/core/connections.ts";
import { context, openStore } from "../../src/core/store.ts";
import { startDaemon } from "../../src/daemon.ts";
import { readDaemonFile } from "../../src/home.ts";
import type { CapabilitiesView } from "../../src/server/api.ts";
import { hostBox } from "../fixtures/host-box.ts";
import { startFakeMcp } from "../fixtures/mcp-server.ts";
import { echoModels } from "../fixtures/models.ts";
import { type Page, withPage } from "./chrome.ts";

const CHARTS = "https://charts.example";
const ADDRESS = `${CHARTS}/mcp`;
const KEY = "charts-key";
const SAYS = "Check server removes your earlier sign-in to Charts.";
const shots = process.env.BANDA_SHOTS ?? (await mkdtemp(join(tmpdir(), "banda-earlier-servers-shots-")));
await mkdir(shots, { recursive: true });
const settle = () => new Promise((resolve) => setTimeout(resolve, 600));
const button = (words: string, within = "document") =>
	`[...${within}.querySelectorAll('button')].find(el => el.getClientRects().length > 0 && el.textContent.trim() === ${JSON.stringify(words)})`;
const row = (name: string) => `document.querySelector('[data-earlier="${name}"]')`;
/** Whether the switch labelled with agent `name` is on ("true" or "false"); null when no switch has that label. */
const switched = (name: string) =>
	`(() => { const label = [...document.querySelectorAll('label')].find(el => el.textContent.trim() === ${JSON.stringify(name)}); return document.getElementById(label?.htmlFor ?? '')?.getAttribute('aria-checked') ?? null; })()`;
const on = (name: string) => `${switched(name)} === "true"`;
const off = (name: string) => `${switched(name)} === "false"`;
function check(ok: unknown, what: string): void {
	if (!ok) throw new Error(what);
}

for (const [width, scheme] of [
	[1440, "light"],
	[390, "dark"],
] as const) {
	const fake = await startFakeMcp({ auth: "key", key: KEY });
	// what the daemon sends to Charts' address goes to the fake; anything else (GitHub, which the home added) is refused
	// here, never sent to the network
	const sent: string[] = [];
	const refused: string[] = [];
	const routed: typeof fetch = (input, init) => {
		const url = input instanceof Request ? input.url : String(input);
		if (!url.startsWith(`${CHARTS}/`)) {
			refused.push(url);
			return Promise.reject(new TypeError("no network in a walkthrough"));
		}
		sent.push(url);
		return fetch(url.replace(CHARTS, fake.origin), init);
	};
	const home = await mkdtemp(join(tmpdir(), "banda-earlier-servers-"));
	await cp(join(import.meta.dirname, "../fixtures/homes/0.1.0-alpha.8"), home, { recursive: true });
	// Charts' credentials as alpha.8 kept them, and one more server, at an address whose host is not what it starts with
	const credentials = join(home, "auth", "connections", "charts");
	await mkdir(join(credentials, "ana"), { recursive: true, mode: 0o700 });
	await writeFile(
		join(credentials, "ana", "credentials.json"),
		JSON.stringify({ url: ADDRESS, key: "old", revision: "alpha8" }),
		{ mode: 0o600 },
	);
	const slackCredentials = join(home, "auth", "connections", "slack");
	await mkdir(join(slackCredentials, "ana"), { recursive: true, mode: 0o700 });
	await writeFile(
		join(slackCredentials, "ana", "credentials.json"),
		JSON.stringify({ key: "old", revision: "alpha8" }),
		{
			mode: 0o600,
		},
	);
	const raw = await openStore(home, { models: createModels(), registry: createRegistry() });
	await raw.commit(async (tx) => {
		const files = (await tx.doc(Accepted)).files;
		const as = (text: string) => ({ ...files["connections/charts.md"]!, text });
		files["connections/sneaky.md"] = as(
			"---\nservice: Sneaky\nurl: https://charts.example.com:443@evil.example/mcp\n---\n",
		);
		files["connections/slack.md"] = as("---\nservice: Slack\nurl: https://slack.example/mcp\n---\n");
		files["connections/maps.md"] = as(`---\nservice: Maps\nurl: ${ADDRESS}\n---\n`);
		// Slack signed in as Charts was: an account on for Sancho
		const connected = await tx.doc(Connected);
		connected.accounts.slack = { ana: { id: "ana", at: 1_700_000_000_000 } };
		connected.on.sancho = { ...connected.on.sancho, slack: ["ana"] };
	}, context);
	await raw.close(context);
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
			// 1. Connections: the rows, each saying what it was and naming the host its address reaches
			await page.until(`${row("charts")} && ${row("almanac")} && ${row("sneaky")}`, 30_000);
			const charts = await page.run<string>(`${row("charts")}.innerText`);
			check(charts.includes("An earlier version had this server at charts.example."), `charts row: ${charts}`);
			check(!charts.includes("https://"), `charts row shows the address as written: ${charts}`);
			const sneaky = await page.run<string>(`${row("sneaky")}.innerText`);
			check(sneaky.includes(`at evil.example. ${ADDRESS_REFUSED}`), `sneaky row: ${sneaky}`);
			check(!sneaky.includes("charts.example") && !sneaky.includes("Add again"), `sneaky row: ${sneaky}`);
			const slack = await page.run<string>(`${row("slack")}.innerText`);
			check(
				slack.includes("Slack now comes with banda. Connecting it removes this server and its sign-in.") &&
					!slack.includes("Add again"),
				`slack row: ${slack}`,
			);
			const almanac = await page.run<string>(`${row("almanac")}.innerText`);
			check(almanac.includes("banda no longer runs a server an agent wrote"), `almanac row: ${almanac}`);
			check(!almanac.includes("Add again"), "the agent's own server offers Add again");
			await page.run(`${row("slack")}.scrollIntoView({ block: "center" })`);
			await shoot(page, "connections");

			// 2. Add again's link, opened by a reload: the form filled in, saying what Check server does; nothing sent
			await page.run("location.hash = '#/connections?add=true&again=charts'; location.reload()");
			await page.until(`document.querySelector('input[type=url]')?.value === ${JSON.stringify(ADDRESS)}`, 30_000);
			check(
				await page.run("[...document.querySelectorAll('input')].some(el => el.value === 'Charts')"),
				"the name is not filled in",
			);
			const form = await page.run<string>("document.body.innerText");
			check(!form.includes("Reach it by"), "the Address/Command toggle is shown");
			check(form.includes(SAYS), `the form does not say what Check server does: ${form.slice(0, 600)}`);
			await settle();
			check(sent.length === 0, `sent before the owner confirmed: ${sent.join(", ")}`);
			check(
				!(await capabilities()).connections.some((each) => each.name === "charts"),
				"added before the owner confirmed",
			);
			await shoot(page, "add-again");

			// 3. Check server: added under its name, the earlier sign-in gone with its credentials
			await page.click(button("Check server"));
			await page.until("document.querySelector('input[type=password]')", 30_000);
			check(
				sent.some((url) => url.startsWith(ADDRESS)),
				"Check server sent nothing",
			);
			const added = await capabilities();
			check(!added.earlier?.some((each) => each.name === "charts"), "charts' row stayed");
			check(
				(added.connections.find((each) => each.name === "charts")?.accounts ?? []).length === 0,
				"the earlier account stayed",
			);
			check(!existsSync(join(credentials, "ana")), "the earlier credentials stayed");

			// 4. A reload before the key, then the key given again: the review starts with Sancho chosen, as the earlier
			// sign-in was
			check((await page.run<string>("location.hash")).includes("agents=sancho"), "the route does not keep the agents");
			await page.run("location.reload()");
			await page.until("document.querySelector('input[type=password]')", 30_000);
			await page.run(
				`(() => { const el = document.querySelector('input[type=password]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(KEY)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`,
			);
			await page.click(button("Connect"));
			await page.until(`${button("Save access")} && ${on("Sancho")}`, 30_000);
			check(await page.run(off("marea")), "an agent the earlier sign-in was not on for is chosen, or is not shown");
			await page.run(`${button("Save access")}.scrollIntoView({ block: "center" })`);
			await shoot(page, "review");
			await page.click(button("Save access"));
			await page.until("document.querySelector('[data-mcp-phase=done]')", 30_000);
			const accounts = (await capabilities()).connections.find((each) => each.name === "charts")?.accounts ?? [];
			check(
				accounts.length === 1 && JSON.stringify(accounts[0]?.agents) === JSON.stringify(["sancho"]),
				`accounts after the review: ${JSON.stringify(accounts)}`,
			);

			// 4b. A link naming agents on Charts, now in use: the review shows what is on, and chooses no one else
			await page.run(
				"location.hash = '#/connections?connection=charts&add=true&agents=marea,ghost'; location.reload()",
			);
			await page.until(`${button("Save access")} && ${on("Sancho")}`, 30_000);
			await settle();
			check(await page.run(off("marea")), "a link's agents are chosen on a connection in use");
			await page.run(`${button("Save access")}.scrollIntoView({ block: "center" })`);
			await shoot(page, "link-agents");
			await page.click(button("Save access"));
			await page.until("document.querySelector('[data-mcp-phase=done]')", 30_000);
			const kept = (await capabilities()).connections.find((each) => each.name === "charts")?.accounts ?? [];
			check(
				kept.length === 1 && JSON.stringify(kept[0]?.agents) === JSON.stringify(["sancho"]),
				`accounts after a link's review: ${JSON.stringify(kept)}`,
			);

			// 5. Maps, at the address Charts now has, says so, on its row and at its Add again link; a stale Add again
			// link says the row is gone
			await page.run("location.hash = '#/connections'");
			await page.until(row("maps"), 30_000);
			const maps = await page.run<string>(`${row("maps")}.innerText`);
			check(
				maps.includes("That address is already connected as Charts.") && !maps.includes("Add again"),
				`maps row: ${maps}`,
			);
			await page.run(`${row("maps")}.scrollIntoView({ block: "center" })`);
			await shoot(page, "already-connected");
			await page.run("location.hash = '#/connections?add=true&again=maps'");
			await page.until("document.body.innerText.includes('That address is already connected as Charts.')", 30_000);
			check(
				!(await page.run("document.body.innerText.includes('no longer listed')")),
				"a row still listed is said to be gone",
			);
			await shoot(page, "refused-link");
			await page.run("location.hash = '#/connections?add=true&again=charts'");
			await page.until("document.body.innerText.includes('That earlier server is no longer listed.')", 30_000);
			await shoot(page, "stale-link");

			// 6. Forget Almanac, confirmed
			await page.run("location.hash = '#/connections'");
			await page.until(`${row("almanac")} && !${row("charts")}`, 30_000);
			await page.click(button("Forget", row("almanac")));
			await page.until("document.querySelector('[role=alertdialog]')", 30_000);
			await page.click(button("Forget", "document.querySelector('[role=alertdialog]')"));
			await page.until(`!${row("almanac")}`, 30_000);
			check(
				JSON.stringify((await capabilities()).earlier?.map((each) => each.name)) ===
					JSON.stringify(["maps", "slack", "sneaky"]),
				"Almanac's row stayed after Forget",
			);

			// 7. Slack as banda ships it, added as its tile's Connect adds it (the sign-in itself would leave this
			// computer): the earlier Slack goes with its account and credentials, and Slack waits for a sign-in of its own
			const response = await fetch(`${base}/api/capabilities/connections/slack/add`, {
				method: "POST",
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
				body: "{}",
			});
			check(response.ok, `adding Slack: ${response.status}`);
			await page.run("location.reload()");
			await page.until(`${row("maps")} && !${row("slack")}`, 30_000);
			const after = await capabilities();
			check(
				(after.connections.find((each) => each.name === "slack")?.accounts ?? []).length === 0,
				"the earlier Slack account is Slack's now",
			);
			check(!existsSync(slackCredentials), "the earlier Slack credentials stayed");
			const tile = `[...document.querySelectorAll('li')].find(el => [...el.querySelectorAll('span')].some(name => name.textContent === 'Slack'))`;
			const shown = await page.run<string>(`${tile}.innerText`);
			check(shown.includes("Connect") && !shown.includes("ana"), `Slack's tile: ${shown}`);
			check(!refused.some((url) => url.includes("slack.example")), `sent to the earlier Slack: ${refused.join(", ")}`);
			await page.run(`${tile}.scrollIntoView({ block: "center" })`);
			await shoot(page, "slack-added");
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
