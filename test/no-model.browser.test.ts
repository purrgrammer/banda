/**
 * A chat whose run had no model banda has, on the real page: the run stores no failed answer, so the chat says why from
 * how the owner's message settled (`LiveEvent`'s `failed`): after the message, in banda's words, with Try again; the
 * same after a reload, when the page reads it from the store; and gone, with no reload, once Try again got an answer.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { GreetingView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const NOTICE = "Couldn't get a reply: this agent's model wasn't available. Choose one in Settings.";
const ASKED = "Are you there, Sancho?";
const HELLO = "Here I am, with a model again.";
const text = `document.body.innerText`;
/** The notice is the newest thing said: after the owner's `words`, with its Try again. */
const saidAfter = (words: string) => `(() => {
	const all = ${text};
	const at = all.lastIndexOf(${JSON.stringify(NOTICE)});
	return at > all.lastIndexOf(${JSON.stringify(words)}) && all.lastIndexOf(${JSON.stringify(words)}) >= 0;
})()`;
const again = `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Try again")`;

it.skipIf(!hasChrome())(
	"says after the owner's message that its run had no model, with Try again, after a reload too, and no longer once answered",
	async () => {
		const home = await tempHome();
		await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "claude-x" } }));
		const models = createModels();
		models.setProvider(fauxProvider().provider);
		const daemon = await startDaemon({ home, port: 0, models, log: () => {}, box: hostBox(home) });
		const token = (await readDaemonFile(home))?.token ?? "";
		const api = async <T>(path: string, body?: object): Promise<T> => {
			const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
				...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
				headers: { authorization: `Bearer ${token}` },
			});
			if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
			return (await response.json()) as T;
		};
		const port = process.env.BANDA_PORT;
		process.env.BANDA_PORT = String(daemon.port);
		const web = await webServer();
		try {
			// past first run: the greeting fails as the chat will, and the owner goes in without one
			await api("/greeting", {});
			await until(async () => ((await api<GreetingView>("/greeting")).state === "failed" ? true : undefined));
			await api("/greeting/skip", {});
			await withPage(`${web.origin}/#token=${token}`, { width: 1440, height: 900 }, async (page) => {
				// the owner's own message, from the page's composer, into the chat the page shows
				await page.until(`Boolean(document.querySelector("textarea"))`, 90_000);
				expect(await page.run(`${text}.includes(${JSON.stringify(NOTICE)})`)).toBe(false);
				await page.run(`document.querySelector("textarea").focus()`);
				await page.input("Input.insertText", { text: ASKED });
				await page.input("Input.dispatchKeyEvent", {
					type: "keyDown",
					key: "Enter",
					code: "Enter",
					windowsVirtualKeyCode: 13,
				});
				await page.until(saidAfter(ASKED), 30_000);
				expect(await page.run(`Boolean(${again})`)).toBe(true);
				expect(await page.run(`${text}.includes("claude-x")`)).toBe(false);
				// a page opened later reads it from the store
				await page.reload();
				await page.until(saidAfter(ASKED), 30_000);
				expect(await page.run(`Boolean(${again})`)).toBe(true);
				// the model is there again: Try again sends the owner's "Try again.", the run answers, and the notice goes
				// as the run starts, with no reload
				const faux = fauxProvider({ models: [{ id: "claude-x" }] });
				faux.setResponses(
					Array.from(
						{ length: 10 },
						() => (request: { messages: readonly { role: string }[] }) =>
							request.messages.at(-1)?.role === "toolResult"
								? fauxAssistantMessage("done")
								: fauxAssistantMessage([fauxToolCall("message_user", { text: HELLO })], { stopReason: "toolUse" }),
					),
				);
				models.setProvider(faux.provider);
				await page.click(again);
				await page.until(`${text}.includes(${JSON.stringify(HELLO)})`, 30_000);
				await page.until(`!${text}.includes(${JSON.stringify(NOTICE)})`, 10_000);
				expect(page.errors()).toEqual([]);
			});
		} finally {
			if (port === undefined) delete process.env.BANDA_PORT;
			else process.env.BANDA_PORT = port;
			await web.close();
			await daemon.close();
		}
	},
	150_000,
);
