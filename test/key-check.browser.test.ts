/**
 * A provider's key checked as it is saved, on the real page against a daemon whose providers are faked behind pi-ai's
 * own adapters (the daemon's `fetch`, never the network). In Add a provider: a key Anthropic refuses is said where it
 * was typed and not saved; while a key is checked the page says so; one banda could not ask about is saved, said so,
 * with Check, which asks again. In Settings, an account added with a key says the same under its row.
 *
 * `BANDA_KEYCHECK_SHOTS=<folder>` keeps screenshots of each, at 1280 light and 390 dark.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxProvider } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

const SHOTS = process.env.BANDA_KEYCHECK_SHOTS;
const GOOD = "sk-ant-good-key-0123456789";
const BAD = "sk-ant-bad-key-9876543210";
const GROQ = "gsk-first-key-0123456789";
const GROQ_WORK = "gsk-work-key-0123456789";

/** Anthropic's answer, streamed as its API streams one. */
function answered(): Response {
	const events: [string, unknown][] = [
		[
			"message_start",
			{
				type: "message_start",
				message: {
					id: "m",
					type: "message",
					role: "assistant",
					model: "m",
					content: [],
					stop_reason: null,
					usage: { input_tokens: 10, output_tokens: 1 },
				},
			},
		],
		["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
		["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK" } }],
		["content_block_stop", { type: "content_block_stop", index: 0 }],
		["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } }],
		["message_stop", { type: "message_stop" }],
	];
	const body = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
	return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}
const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * Anthropic, which knows `GOOD` alone, and Groq, which takes any key and refuses every request (no credit): both out
 * of reach while `offline`, and held while `hold` is set.
 */
function fakes() {
	const state: { offline: boolean; hold?: Promise<void> | undefined } = { offline: false };
	const fetcher: typeof fetch = async (input, init) => {
		const url = String(input instanceof Request ? input.url : input);
		await state.hold;
		if (state.offline)
			throw Object.assign(new TypeError("fetch failed"), {
				cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
			});
		if (url.startsWith("https://api.anthropic.com/"))
			return new Headers(init?.headers).get("x-api-key") === GOOD
				? answered()
				: json(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
		if (url.startsWith("https://api.groq.com/"))
			return json(400, { error: { message: "Your account has no credit left.", type: "billing_error" } });
		throw new TypeError(`not a fake of ${url}`);
	};
	return { fetcher, state };
}

const text = "document.body.innerText";
const has = (words: string) => `${text}.includes(${JSON.stringify(words)})`;
const button = (name: string) =>
	`[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === ${JSON.stringify(name)} || b.textContent.trim() === ${JSON.stringify(name)})`;

/** Press `key` (Enter, Escape, Tab) on what has the focus. */
async function press(page: Page, key: "Enter" | "Escape" | "Tab") {
	const enter = { windowsVirtualKeyCode: { Enter: 13, Escape: 27, Tab: 9 }[key] };
	await page.input("Input.dispatchKeyEvent", {
		type: "keyDown",
		key,
		code: key,
		...enter,
		...(key === "Enter" ? { text: "\r" } : {}),
	});
	await page.input("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, ...enter });
}

/** Type `value` into the field `field` finds, as a person pastes it. */
async function paste(page: Page, field: string, value: string) {
	await page.click(field);
	await page.run(`(${field}).select()`);
	await page.input("Input.insertText", { text: value });
}

async function flow(width: number, dark: boolean) {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const fake = fakes();
	const daemon = await startDaemon({
		home,
		port: 0,
		models: (credentials) => {
			const models = builtinModels({ credentials });
			models.setProvider(fauxProvider().provider);
			return models;
		},
		log: () => {},
		box: hostBox(home),
		fetch: fake.fetcher,
	});
	const token = (await readDaemonFile(home))?.token ?? "";
	const api = async <T>(path: string, body?: object): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
			headers: { authorization: `Bearer ${token}` },
		});
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	type Rows = { id: string; accounts: { id: string; connected: boolean }[] }[];
	const connected = async (backend: string) =>
		(await api<Rows>("/providers")).find((row) => row.id === backend)?.accounts.filter((each) => each.connected) ?? [];
	const port = process.env.BANDA_PORT;
	process.env.BANDA_PORT = String(daemon.port);
	const web = await webServer();
	const shot = async (page: Page, name: string) => {
		if (SHOTS !== undefined) await page.shoot(join(SHOTS, `after-${width}-${dark ? "dark" : "light"}-${name}.png`));
	};
	try {
		await api("/greeting", {});
		await until(async () => ((await api<{ state: string }>("/greeting")).state === "failed" ? true : undefined));
		await api("/greeting/skip", {});
		// Groq, connected before: its key taken, its request refused
		expect(await api("/providers/groq", { type: "api_key", key: GROQ })).toEqual({ checked: "declined" });
		await withPage(`${web.origin}/#token=${token}`, { width, height: 900 }, async (page) => {
			if (dark)
				await page.input("Emulation.setEmulatedMedia", {
					features: [{ name: "prefers-color-scheme", value: "dark" }],
				});
			await page.until("document.body.innerText.trim().length > 0", 90_000);
			await page.run("location.hash = '#/settings'");
			await page.click(
				`[...document.querySelectorAll("[role=tab]")].find((tab) => tab.textContent.trim().startsWith("Model"))`,
			);
			await page.click(button("Add a provider"));
			await page.click(
				`[...document.querySelectorAll("[cmdk-item]")].find((item) => item.textContent.startsWith("Anthropic"))`,
			);
			const field = `document.querySelector('input[placeholder="Paste it"]')`;
			const connect = `[...document.querySelectorAll("[role=dialog] form button[type=submit]")].find((b) => b.textContent.trim() === "Connect")`;

			// refused: said where it was typed, and nothing saved
			await paste(page, field, BAD);
			await page.click(connect);
			const refused = "Anthropic refused this key. Copy it whole, or make a new one.";
			await page.until(
				`[...document.querySelectorAll("[role=alert]")].some((each) => each.textContent === ${JSON.stringify(refused)})`,
				20_000,
			);
			expect(await connected("anthropic")).toEqual([]);
			await shot(page, "1-refused");

			// while it is checked, then out of reach: saved, said so, with Check
			let release!: () => void;
			fake.state.hold = new Promise<void>((resolve) => {
				release = resolve;
			});
			fake.state.offline = true;
			await paste(page, field, GOOD);
			// Connect from the keyboard: Tab from the key reaches it, Enter presses it
			for (let tabs = 0; tabs < 5 && !(await page.run(`document.activeElement === ${connect}`)); tabs++)
				await press(page, "Tab");
			expect(await page.run(`document.activeElement === ${connect}`)).toBe(true);
			await press(page, "Enter");
			await page.until(has("Checking the key with Anthropic…"), 20_000);
			expect(await page.run(`(${connect}).disabled`)).toBe(true);
			await shot(page, "2-checking");
			release();
			fake.state.hold = undefined;
			await page.until(has("Saved without checking: banda couldn't reach Anthropic."), 20_000);
			expect(await connected("anthropic")).toHaveLength(1);
			await shot(page, "3-unreachable");

			// Check, from the keyboard, once the network is back
			fake.state.offline = false;
			await page.run(`(${button("Check the key with Anthropic")}).focus()`);
			await press(page, "Enter");
			await page.until(has("Saved. Anthropic answered."), 20_000);
			expect(await page.run(`Boolean(${button("Check the key with Anthropic")})`)).toBe(false);
			await shot(page, "4-answered");
			await press(page, "Escape");
			await page.until(`!document.querySelector("[role=dialog]")`, 10_000);

			// Settings: another Groq account, added with a key while Groq is out of reach, then checked
			fake.state.offline = true;
			// the menu from the keyboard, as a person using one opens it
			await page.run(`(${button("More for Groq")}).focus()`);
			await press(page, "Enter");
			const item = `[...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent.includes("Add account"))`;
			await page.until(`document.activeElement === ${item}`, 10_000);
			await press(page, "Enter");
			await paste(page, `document.querySelector('input[aria-label="Name of the new Groq account"]')`, "Work");
			await paste(page, `document.querySelector('input[aria-label="Key of the new Groq account"]')`, GROQ_WORK);
			await page.click(button("Add"));
			await page.until(has("Saved without checking: banda couldn't reach Groq."), 20_000);
			await page.run(`(${button("Check the key with Groq")}).scrollIntoView({ block: "center" })`);
			await shot(page, "5-settings-unreachable");
			fake.state.offline = false;
			await page.click(button("Check the key with Groq"));
			await page.until(has("Saved. Groq took the key but refused the request."), 20_000);
			await shot(page, "6-settings-declined");
			expect(await connected("groq")).toHaveLength(2);
			expect(page.errors()).toEqual([]);
		});
	} finally {
		if (port === undefined) delete process.env.BANDA_PORT;
		else process.env.BANDA_PORT = port;
		await web.close();
		await daemon.close();
	}
}

it.skipIf(!hasChrome())(
	"checks a key as it is saved: refused and not saved, checking, saved unchecked with Check, and in Settings",
	async () => {
		await flow(1280, false);
		if (SHOTS !== undefined) await flow(390, true);
	},
	300_000,
);
