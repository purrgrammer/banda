/**
 * Manual walkthrough of the owner's web search setting, on throwaway homes with a fake Brave on loopback: Settings
 * with DuckDuckGo alone and a provider to connect, the connect dialog taking a key (a wrong one, then the right one),
 * Brave Search chosen, a chat whose agent searches (to the fake, never the network), its activity, Brave rejecting the
 * key (still the engine, said in Settings and on its page, the owner turning to DuckDuckGo, a new key), a CDN's 403
 * that blames no key, a key and a config.json banda cannot read (searches fail, go nowhere else, and Settings says
 * so), and the setting after the key is gone. Screenshots at desktop and phone width go to BANDA_SHOTS (a folder under /tmp unless said).
 * Build the app first: `npm run build:web`.
 */
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Context, createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { startDaemon } from "../../src/daemon.ts";
import { readDaemonFile } from "../../src/home.ts";
import { startFakeBrave } from "../fixtures/brave.ts";
import { hostBox } from "../fixtures/host-box.ts";
import { type Page, withPage } from "./chrome.ts";

const KEY = "BSA-fake-key-0123456789abcdef";
const shots = process.env.BANDA_SHOTS ?? (await mkdtemp(join(tmpdir(), "banda-web-search-shots-")));
await mkdir(shots, { recursive: true });

const textOf = (content: unknown): string =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content.map((part) => (typeof part.text === "string" ? part.text : "")).join("\n")
			: "";
async function fill(page: Page, selector: string, value: string, tag = "HTMLInputElement") {
	await page.until(selector, 30_000);
	await page.run(
		`(() => { const el=${selector}; Object.getOwnPropertyDescriptor(${tag}.prototype,'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true})); })()`,
	);
}
/** A real press, as a pointer makes it: Radix's tabs and select answer to nothing less. */
async function click(page: Page, selector: string) {
	await page.until(selector, 30_000);
	await page.click(selector);
}
const button = (words: string, within = "document") =>
	`[...${within}.querySelectorAll('button')].find(el => el.textContent.trim() === ${JSON.stringify(words)})`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 600));

for (const width of [1440, 390]) {
	const fake = await startFakeBrave({ key: KEY });
	const home = await mkdtemp(join(tmpdir(), "banda-web-search-manual-"));
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	const respond = (ctx: Context) => {
		const last = ctx.messages.filter((message) => message.role !== "system").at(-1);
		if (last?.role === "toolResult") {
			if (last.toolName === "message_user") return fauxAssistantMessage("Done.");
			const said = textOf(last.content);
			const first = /\n1\. (.*)\n {3}(\S+)/.exec(said);
			return fauxAssistantMessage(
				[
					fauxToolCall("message_user", {
						text: first === null ? said.slice(0, 200) : `The first one is [${first[1]}](${first[2]}).`,
					}),
				],
				{ stopReason: "toolUse" },
			);
		}
		// what the owner asked for, so a second ask is a new search rather than one the gate answers from what it read
		const asked = /night trains to \w+/.exec(textOf(last?.content))?.[0] ?? "night trains to Lisbon";
		return fauxAssistantMessage([fauxToolCall("web_search", { query: asked, count: 3 })], {
			stopReason: "toolUse",
		});
	};
	faux.setResponses(Array.from({ length: 100 }, () => respond as never));
	const daemon = await startDaemon({
		home,
		port: 0,
		models,
		box: hostBox(home),
		web: join(import.meta.dirname, "../../web/dist"),
		fetch: fake.fetch,
		log: () => {},
	});
	const base = `http://127.0.0.1:${daemon.port}`;
	const token = (await readDaemonFile(home))?.token ?? "";
	const api = async (path: string, method = "GET", body?: unknown) => {
		const response = await fetch(`${base}/api${path}`, {
			method,
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		if (!response.ok) throw new Error(`${path}: ${await response.text()}`);
		return response.json() as Promise<Record<string, unknown>>;
	};
	const shoot = async (page: Page, name: string) => {
		await settle();
		if (await page.run("document.documentElement.scrollWidth > innerWidth")) throw new Error(`${name}: overflow`);
		await page.shoot(join(shots, `${name}-${width}.png`));
	};
	try {
		await withPage(`${base}/#token=${token}`, { width, height: width < 768 ? 844 : 900 }, async (page) => {
			await page.until("document.body.textContent.includes('Sancho')", 30_000);
			const openSettings = async () => {
				await page.run("location.hash='#/settings'");
				await click(page, "[...document.querySelectorAll('[role=tab]')].find(el => el.textContent === 'Connections')");
				await page.until("document.body.textContent.includes('Web search')", 30_000);
				await page.run(
					"[...document.querySelectorAll('h2')].find(el => el.textContent === 'Web search').scrollIntoView({block:'center'})",
				);
			};
			// 1. Settings as a fresh home has it: DuckDuckGo, and a provider to connect
			await openSettings();
			await page.until("document.body.textContent.includes('Your searches are seen by DuckDuckGo.')", 30_000);
			await shoot(page, "1-settings-duckduckgo");
			// 2. Connect, from the line under the choice: the Connections page, then Brave Search's dialog
			await click(page, button("Connect"));
			await page.until("location.hash.startsWith('#/connections')", 30_000);
			await page.until("document.body.textContent.includes('Brave Search')", 30_000);
			await shoot(page, "2-connections");
			// its tile's own Connect: the button whose tile names it
			await click(
				page,
				"[...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Connect' && (el.parentElement?.textContent.includes('Brave Search') || el.parentElement?.parentElement?.textContent.startsWith('b') && el.parentElement.parentElement.textContent.includes('Brave Search') && !el.parentElement.parentElement.textContent.includes('Google')))",
			);
			await page.until("document.querySelector('[data-connect-step=key]')", 30_000);
			await shoot(page, "3-connect-key");
			// 3. a key Brave does not take: said on the field, nothing kept
			const field = "document.querySelector('[data-connect-step=key] input[type=password]')";
			await fill(page, field, "BSA-wrong-key-0123456789");
			await click(page, button("Connect", "document.querySelector('[data-connect-step]')"));
			await page.until("document.querySelector('[data-connect-step=key] [role=alert]')", 30_000);
			await shoot(page, "4-connect-key-refused");
			// 4. the right one
			await fill(page, field, KEY);
			await click(page, button("Connect", "document.querySelector('[data-connect-step]')"));
			await page.until("document.querySelector('[data-connect-step=keyed]')", 30_000);
			await shoot(page, "5-connect-keyed");
			await click(page, button("Done", "document.querySelector('[data-connect-step]')"));
			await shoot(page, "6-connections-connected");
			// 5. its details
			await page.run("location.hash='#/connections?connection=brave'");
			await page.until("document.querySelector('[data-search-provider=brave]')", 30_000);
			await shoot(page, "7-connection-details");
			// 6. Settings again: Brave Search is a choice now, and choosing it changes who sees the searches
			await openSettings();
			await shoot(page, "8-settings-brave-offered");
			// by keyboard: the list opens under the pointer, so a press and its release land on different things
			const key = async (name: string, code: string, virtual: number) => {
				for (const type of ["keyDown", "keyUp"])
					await page.input("Input.dispatchKeyEvent", { type, key: name, code, windowsVirtualKeyCode: virtual });
			};
			await page.run("document.querySelector('button[aria-label=\"Search with\"]').focus()");
			await key("Enter", "Enter", 13);
			await page.until("document.querySelector('[role=option]')", 30_000);
			await shoot(page, "9-settings-choosing");
			await key("ArrowDown", "ArrowDown", 40);
			await key("Enter", "Enter", 13);
			await page.until("document.body.textContent.includes('Your searches are seen by Brave Search.')", 30_000);
			await shoot(page, "10-settings-brave-chosen");
			// 7. an agent searches: to the fake Brave, with the key, and its activity names the engine
			const before = fake.requests.length;
			await page.run("location.hash='#/a/sancho'");
			const composer = "document.querySelector('textarea')";
			await fill(page, composer, "Find night trains to Lisbon", "HTMLTextAreaElement");
			await click(page, "document.querySelector('button[aria-label=\"Send\"]')");
			await page.until("document.body.textContent.includes('The first one is')", 60_000);
			const searched = fake.requests.slice(before);
			if (searched.length !== 1 || searched[0]?.headers["x-subscription-token"] !== KEY)
				throw new Error(`the search did not reach the fake Brave once with the key: ${searched.length}`);
			await shoot(page, "11-chat-answer");
			// 8. Brave rejects the key: the agent is told to tell the owner, and Brave stays the engine, said in Settings
			fake.refuse({ status: 401 });
			await fill(page, composer, "Find night trains to Porto", "HTMLTextAreaElement");
			await click(page, "document.querySelector('button[aria-label=\"Send\"]')");
			await page.until("document.body.textContent.includes('rejected its key')", 60_000);
			await shoot(page, "12-chat-key-rejected");
			await openSettings();
			await page.until("document.body.textContent.includes('Brave Search rejected the key')", 30_000);
			if (
				(await page.run("document.querySelector('button[aria-label=\"Search with\"]').textContent")) !== "Brave Search"
			)
				throw new Error("the engine changed without the owner");
			const described = await page.run(
				"(() => { const id = document.querySelector('button[aria-label=\"Search with\"]').getAttribute('aria-describedby'); return document.getElementById(id)?.textContent ?? ''; })()",
			);
			if (!String(described).includes("rejected the key")) throw new Error(`the choice is not described: ${described}`);
			await shoot(page, "13-settings-key-rejected");
			// its page says so too, where a new key is given
			await click(page, button("Give a new key"));
			await page.until("document.querySelector('[data-search-provider=brave]')", 30_000);
			await page.until(
				"document.body.textContent.includes('Brave Search rejected the key. Give it a new one.')",
				30_000,
			);
			await shoot(page, "14-connection-key-rejected");
			// the owner turns to DuckDuckGo themself
			await openSettings();
			await click(page, button("Search with DuckDuckGo"));
			await page.until("document.body.textContent.includes('Your searches are seen by DuckDuckGo.')", 30_000);
			await shoot(page, "15-settings-owner-chose-duckduckgo");
			// a new key forgets the rejection; Brave chosen again
			fake.refuse(undefined);
			await api("/capabilities/connections/brave/key", "POST", { key: KEY });
			await api("/capabilities/search", "PUT", { provider: "brave" });
			await openSettings();
			await page.until("document.body.textContent.includes('Your searches are seen by Brave Search.')", 30_000);
			const view = (await api("/capabilities")) as {
				connections: { name: string; accounts?: { account: string }[] }[];
			};
			const account = view.connections.find((each) => each.name === "brave")?.accounts?.[0]?.account ?? "";
			// 9. a 403 that is not Brave naming the key (a CDN's page): the search fails by its status, no key is blamed
			fake.refuse({ status: 403, body: { type: "text/html", text: "<html>Access denied | Cloudflare</html>" } });
			await page.run("location.hash='#/a/sancho'");
			await fill(page, composer, "Find night trains to Madrid", "HTMLTextAreaElement");
			await click(page, "document.querySelector('button[aria-label=\"Send\"]')");
			await page.until("document.body.textContent.includes('refused the search (HTTP 403)')", 60_000);
			await shoot(page, "16-chat-403");
			fake.refuse(undefined);
			await openSettings();
			await page.until("document.body.textContent.includes('Your searches are seen by Brave Search.')", 30_000);
			if (await page.run("document.body.textContent.includes('rejected the key')"))
				throw new Error("a CDN's 403 blamed the key");
			// 10. its key's file cannot be read: still the engine, searches fail and go nowhere else, Settings says why
			const credentials = join(home, "auth", "connections", "brave", account, "credentials.json");
			await chmod(credentials, 0o000);
			const asked = fake.requests.length;
			await page.run("location.hash='#/a/sancho'");
			await fill(page, composer, "Find night trains to Seville", "HTMLTextAreaElement");
			await click(page, "document.querySelector('button[aria-label=\"Send\"]')");
			await page.until("document.body.textContent.includes('banda could not read its settings')", 60_000);
			await shoot(page, "17-chat-unreadable");
			await openSettings();
			await page.until('document.body.textContent.includes("banda could not read Brave Search\'s key")', 30_000);
			await shoot(page, "18-settings-key-unreadable");
			await chmod(credentials, 0o600);
			if (fake.requests.length !== asked) throw new Error("a search went to Brave with its key unreadable");
			// 11. config.json is not JSON: no engine shown as chosen, searches fail, and the file is left as it is
			const config = await readFile(join(home, "config.json"), "utf8");
			await writeFile(join(home, "config.json"), "{ not json");
			// a hand-edited file says nothing to the app: it reads it again when Settings opens again
			await page.run("location.hash='#/a/sancho'");
			await openSettings();
			await page.until("document.body.textContent.includes('banda could not read your settings')", 30_000);
			await shoot(page, "19-settings-unreadable");
			if ((await readFile(join(home, "config.json"), "utf8")) !== "{ not json")
				throw new Error("config.json was written over");
			await writeFile(join(home, "config.json"), config);
			await page.run("location.hash='#/a/sancho'");
			await openSettings();
			await page.until("document.body.textContent.includes('Your searches are seen by Brave Search.')", 30_000);
			// 12. the key goes: Settings is back on DuckDuckGo and says why
			await api(`/capabilities/connections/brave/accounts/${encodeURIComponent(account)}/signout`, "POST", {});
			await openSettings();
			await page.until("document.body.textContent.includes('Brave Search has no key now')", 30_000);
			await shoot(page, "20-settings-lapsed");
			if (page.errors().length) throw new Error(JSON.stringify(page.errors()));
		});
		console.log(
			JSON.stringify({
				width,
				result: "passed",
				shots,
				searches: fake.requests.map((request) => request.query.q),
			}),
		);
	} finally {
		await daemon.close();
		await fake.close();
	}
}
