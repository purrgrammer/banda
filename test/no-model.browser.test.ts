/**
 * A chat whose model banda does not have, on the real page: the run stores no failed answer, so the chat says why from
 * what the run recorded (`LiveEvent`'s `failed`): after the owner's message, in banda's words, with Try again; the
 * same after Try again ran another run, and after a reload, when the page reads it from the store.
 */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxProvider } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { LEAD } from "../src/core/agent-id.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { GreetingView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const NOTICE = "Couldn't get a reply: banda doesn't have the model claude-x. Choose one in Settings.";
const text = `document.body.innerText`;
/** The notice is the newest thing said: after the owner's `words`, with its Try again. */
const saidAfter = (words: string) => `(() => {
	const all = ${text};
	const at = all.lastIndexOf(${JSON.stringify(NOTICE)});
	return at > all.lastIndexOf(${JSON.stringify(words)}) && all.lastIndexOf(${JSON.stringify(words)}) >= 0;
})()`;
const again = `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Try again")`;

it.skipIf(!hasChrome())(
	"says after the owner's message that the chat's model is not there, with Try again, and still after a reload",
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
				await page.until(`Boolean(document.querySelector("textarea"))`, 90_000);
				await api("/messages", { id: randomUUID(), thread: `agent:${LEAD}`, text: "Are you there, Sancho?" });
				await page.until(saidAfter("Are you there, Sancho?"), 30_000);
				expect(await page.run(`Boolean(${again})`)).toBe(true);
				// Try again sends the owner's "Try again.": another run, which ends the same way, said live
				await page.click(again);
				await page.until(saidAfter("Try again."), 30_000);
				expect(await page.run(`${text}.split(${JSON.stringify(NOTICE)}).length - 1`)).toBe(1);
				// a page opened later reads it from the store
				await page.reload();
				await page.until(saidAfter("Try again."), 30_000);
				expect(await page.run(`Boolean(${again})`)).toBe(true);
				expect(await page.run(`${text}.includes("not available")`)).toBe(false);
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
