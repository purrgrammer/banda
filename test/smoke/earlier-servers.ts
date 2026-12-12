/**
 * Manual walkthrough of servers not carried over, on a copy of the home 0.1.0-alpha.8 made (Charts by its address, with
 * an account on for Sancho; Almanac a command the agent wrote) and three more rows: at an address the add form
 * refuses, under a name banda now ships (Slack, signed in as Charts was), and Maps at Charts' address. A fake MCP server stands in for Charts'
 * address. Connections with the rows, each naming its host; the Add again link opened by a reload, its form filled in,
 * saying what Check server does, while the daemon sends nothing anywhere; Check server replacing the earlier sign-in,
 * a reload before the key, and the review starting with Sancho chosen; a link naming another agent on Charts, now in
 * use, choosing nothing; Maps then at an address Charts has, and its Add again link saying so as a stale one says it
 * is gone; Forget taking Almanac; Slack as banda ships it connected from its tile, whose dialog says what that removes
 * beside its button, with a sign-in that then fails (the page's request for it is answered 502 here, and no tab is
 * opened: the real one would leave this computer), which leaves Slack added with no account; and a server of the
 * owner's under a name banda came to ship (Drive): its row, Add again's form filled in, the dialog of Google Drive's
 * tile saying what connecting removes, read with its button, and Forget, all by keyboard; then Google Drive connected.
 * At 1280 light and 390 dark; screenshots go to BANDA_SHOTS (a folder under /tmp unless said). Build the app first:
 * `npm run build:web`.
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
const SLACK_SAYS = "Slack now comes with banda. Connecting it removes the earlier Slack and signs you out of it.";
const SAYS = "Check server signs you out of the earlier Charts.";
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
/** Whether a key the owner presses: down, then up. */
const press = (page: Page, key: string, code: string, virtual: number) =>
	(async () => {
		for (const type of ["keyDown", "keyUp"])
			await page.input("Input.dispatchKeyEvent", {
				type,
				key,
				code,
				windowsVirtualKeyCode: virtual,
				// Enter's character, which activates a focused button as a real key does
				...(type === "keyDown" && key === "Enter" ? { text: "\r" } : {}),
			});
	})();
/** Tab until `expression` has the focus, as a person with a keyboard gets there; then Enter. */
async function byKeyboard(page: Page, expression: string): Promise<void> {
	for (let n = 0; n < 300 && !(await page.run(`document.activeElement === (${expression})`)); n++)
		await press(page, "Tab", "Tab", 9);
	check(await page.run(`document.activeElement === (${expression})`), `Tab never reaches ${expression}`);
	await press(page, "Enter", "Enter", 13);
}
function check(ok: unknown, what: string): void {
	if (!ok) throw new Error(what);
}

for (const [width, scheme] of [
	[1280, "light"],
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
	const driveCredentials = join(home, "auth", "connections", "drive");
	for (const dir of [slackCredentials, driveCredentials]) {
		await mkdir(join(dir, "ana"), { recursive: true, mode: 0o700 });
		await writeFile(join(dir, "ana", "credentials.json"), JSON.stringify({ key: "old", revision: "alpha8" }), {
			mode: 0o600,
		});
	}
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
		// a server of the owner's, added under the name Drive before banda shipped one, signed in and on for Sancho
		connected.versions++;
		connected.servers.drive = {
			service: "Drive",
			url: "https://drive.example/mcp",
			auth: "key",
			version: connected.versions,
			at: 1_700_000_000_000,
		};
		connected.accounts.drive = { ana: { id: "ana", at: 1_700_000_000_000 } };
		connected.on.sancho = { ...connected.on.sancho, drive: ["ana"] };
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
			check(slack.includes(SLACK_SAYS) && !slack.includes("Add again"), `slack row: ${slack}`);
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
			await page.run("location.hash = '#/connections?add=true&again=slack'");
			await page.until(`document.body.innerText.includes(${JSON.stringify(SLACK_SAYS)})`, 30_000);
			await shoot(page, "again-slack");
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
					JSON.stringify(["drive", "maps", "slack", "sneaky"]),
				"Almanac's row stayed after Forget",
			);

			// 7. Slack as banda ships it, connected from its tile: the dialog says what that removes, beside its button; the
			// sign-in after the add fails, and Slack is left added, with no account, the earlier one gone
			const tile = (name: string) =>
				`[...document.querySelectorAll('li')].find(el => [...el.querySelectorAll('span')].some(span => span.textContent === ${JSON.stringify(name)}))`;
			const dialog = "document.querySelector('[data-connect-step]')";
			await page.run(
				`(() => { const real = window.fetch; window.open = () => null; window.fetch = (input, init) => String(input instanceof Request ? input.url : input).endsWith('/signin') ? Promise.resolve(new Response(JSON.stringify({ error: 'Slack could not be reached.' }), { status: 502, headers: { 'content-type': 'application/json' } })) : real(input, init); })()`,
			);
			await page.click(button("Connect", tile("Slack")));
			await page.until(`${dialog}?.querySelector('[data-connect-removes]')`, 30_000);
			const says = await page.run<string>(`${dialog}.querySelector('[data-connect-removes]').innerText`);
			check(says === SLACK_SAYS, `the dialog says: ${says}`);
			await shoot(page, "dialog");
			await page.click(button("Sign in", dialog));
			await page.until("document.querySelector('[data-connect-step=failed]')", 30_000);
			const left = await capabilities();
			check(!left.earlier?.some((each) => each.name === "slack"), "the earlier Slack stayed");
			const slackNow = left.connections.find((each) => each.name === "slack");
			check(
				slackNow?.accepted !== undefined && (slackNow.accounts ?? []).length === 0,
				`Slack after the failed sign-in: ${JSON.stringify(slackNow?.accounts)}`,
			);
			check(!existsSync(slackCredentials), "the earlier Slack credentials stayed");
			check(!refused.some((url) => url.includes("slack.example")), `sent to the earlier Slack: ${refused.join(", ")}`);
			check(
				!(await page.run(`!!${dialog}.querySelector('[data-connect-removes]')`)),
				"the sentence stays once it is added",
			);
			await shoot(page, "sign-in-failed");
			await page.click(button("Not now", dialog));
			await page.until(`!${dialog} && !${row("slack")}`, 30_000);
			const shown = await page.run<string>(`${tile("Slack")}.innerText`);
			check(shown.includes("Connect") && !shown.includes("ana"), `Slack's tile: ${shown}`);

			// 8. Drive, a server of the owner's under a name banda came to ship: no longer in use, its row says why, to add
			// again under a name of its own or forget; Google Drive's tile and dialog say what connecting removes, the
			// sentence read with the button that adds; all by keyboard
			const OWN_SAYS =
				"Google Drive now comes with banda. Connecting it removes the Drive you added and signs you out of it.";
			const OWN_ROW =
				"No longer in use. You added this server at drive.example, and banda’s own Google Drive now has its name. Add it again under a new name to use it, or forget it.";
			const drive = tile("Google Drive");
			await page.until(`${row("drive")} && ${drive}?.querySelector('[data-ends]')`, 30_000);
			const ownRow = await page.run<string>(`${row("drive")}.innerText`);
			check(
				ownRow.includes(OWN_ROW) && ownRow.includes("Add again") && ownRow.includes("Forget"),
				`Drive's row: ${ownRow}`,
			);
			const onTile = await page.run<string>(`${drive}.querySelector('[data-ends]').innerText`);
			check(onTile === OWN_SAYS, `Drive's tile says: ${onTile}`);
			await page.run(`${row("drive")}.scrollIntoView({ block: "center" })`);
			await shoot(page, "own-row");
			await byKeyboard(page, button("Add again", row("drive")));
			await page.until(`document.querySelector('input[type=url]')?.value === "https://drive.example/mcp"`, 30_000);
			const ownForm = await page.run<string>("document.body.innerText");
			check(
				ownForm.includes("Check server signs you out of the Drive you added."),
				`Drive's form: ${ownForm.slice(0, 600)}`,
			);
			check(!refused.some((url) => url.includes("drive.example")), "sent to Drive before the owner confirmed");
			await shoot(page, "own-again");
			await page.run("location.hash = '#/connections'");
			await page.until(`${row("drive")} && ${button("Connect", drive)}`, 30_000);
			await byKeyboard(page, button("Connect", drive));
			await page.until(`${dialog}?.querySelector('[data-connect-removes]')`, 30_000);
			const inDialog = await page.run<string>(`${dialog}.querySelector('[data-connect-removes]').innerText`);
			check(inDialog === OWN_SAYS, `Drive's dialog says: ${inDialog}`);
			check(
				await page.run(
					`${button("Sign in", dialog)}.getAttribute('aria-describedby') === ${dialog}.querySelector('[data-connect-removes]').id`,
				),
				"the dialog's Sign in is not described by what it removes",
			);
			await shoot(page, "own-dialog");
			await press(page, "Escape", "Escape", 27);
			await page.until(`!${dialog}`, 30_000);
			await byKeyboard(page, button("Forget", row("drive")));
			await page.until("document.querySelector('[role=alertdialog]')", 30_000);
			await byKeyboard(page, button("Forget", "document.querySelector('[role=alertdialog]')"));
			await page.until(`!${row("drive")}`, 30_000);
			check(!existsSync(driveCredentials), "the forgotten server's credentials stayed");
			check(!(await capabilities()).earlier?.some((each) => each.name === "drive"), "Drive's row stayed");
			await page.until(`${drive} && !${drive}.querySelector('[data-ends]')`, 30_000);
			await page.until(`${button("Connect", tile("Google Drive"))}`, 30_000);
			await page.click(button("Connect", tile("Google Drive")));
			await page.until(dialog, 30_000);
			check(
				!(await page.run(`!!${dialog}.querySelector('[data-connect-removes]')`)),
				"Drive's dialog names an earlier one",
			);
			await page.click(button("Sign in", dialog));
			await page.until("document.querySelector('[data-connect-step=failed]')", 30_000);
			await page.click(button("Not now", dialog));
			await page.until(`!${dialog}`, 30_000);
			const drives = (await capabilities()).connections.filter((each) => each.name === "drive");
			check(
				drives.length === 1 &&
					drives[0]?.accepted?.connection?.service === "Google Drive" &&
					(drives[0]?.accounts ?? []).length === 0,
				`Drive after Remove then Connect: ${JSON.stringify(drives)}`,
			);
			await page.run(`${tile("Google Drive")}.scrollIntoView({ block: "center" })`);
			await shoot(page, "removed-then-connected");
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
