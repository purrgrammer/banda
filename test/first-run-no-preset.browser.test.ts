/**
 * First run with a provider banda has no preset for, its key from outside banda (here pi-ai's faux provider, with one
 * model), on the real page: the tap on the first screen opens the model step, with its only model picked already,
 * rather than the daemon's "Pick the model … starts on first" and nothing to pick it with; Save starts it there, and
 * the lead's greeting opens the band on its chat.
 */
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const HELLO = "Here I am, thinking with the one model you have.";
const text = "document.body.innerText";
const dialog = `document.querySelector("[role=dialog]")`;
const button = (within: string, label: string) =>
	`[...${within}.querySelectorAll("button")].find((b) => b.innerText.trim().startsWith(${JSON.stringify(label)}))`;

it.skipIf(!hasChrome())(
	"opens the model step for a provider without a preset, its only model picked, and starts the band on it",
	async () => {
		const home = await tempHome();
		const models = createModels();
		const faux = fauxProvider({ models: [{ id: "solo", name: "Solo" }] });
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
		const daemon = await startDaemon({ home, port: 0, models, log: () => {}, box: hostBox(home) });
		const token = (await readDaemonFile(home))?.token ?? "";
		const port = process.env.BANDA_PORT;
		process.env.BANDA_PORT = String(daemon.port);
		const web = await webServer();
		try {
			await withPage(`${web.origin}/#token=${token}`, { width: 1280, height: 860 }, async (page) => {
				const tap = button("document", "faux");
				await page.until(`Boolean(${tap})`, 90_000);
				expect(await page.run(`${tap}.innerText`)).toContain("pick its model");
				await page.click(tap);
				await page.until(`Boolean(${dialog}?.querySelector("input[type=radio]"))`, 20_000);
				expect(await page.run(`${text}.includes("starts on first")`)).toBe(false);
				expect(await page.run(`${dialog}.querySelector("input[type=radio]").checked`)).toBe(true);
				await page.click(button(dialog, "Save"));
				await page.until(`${text}.includes(${JSON.stringify(HELLO)})`, 60_000);
				expect(await page.run(`${text}.includes("Pick a model first")`)).toBe(false);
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
