/**
 * A manual run of the lead's greeting (AGENTS.md "Never touch a live banda"): a daemon on a throwaway home, on
 * pi-ai's faux provider, the host box and the built app (`npm run build:web` first), through first run as the owner
 * meets it, and screenshots of what it shows at desktop and phone width, light and dark, into the home:
 * `GREETING=answer` (the lead answers; the chat opens on its message), `GREETING=fail` (the provider refuses the
 * key) or `GREETING=slow` (the lead takes its time, with Cancel). No key, no real provider: `node test/smoke/greeting.ts`.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { startDaemon } from "../../src/daemon.ts";
import { readDaemonFile, webLink } from "../../src/home.ts";
import { WEB } from "../../src/server/http.ts";
import { hostBox } from "../fixtures/host-box.ts";
import { hasChrome, withPage } from "./chrome.ts";

const mode = process.env.GREETING ?? "answer";
if (mode !== "answer" && mode !== "fail" && mode !== "slow") throw new Error("GREETING is answer, fail or slow");
const home = join(process.env.BANDA_GREETING_HOME ?? "/tmp/banda-greeting-home", mode);
await rm(home, { recursive: true, force: true });
await mkdir(home, { recursive: true });
await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));

const HELLO =
	"Hi, I'm Sancho, the first of your band. I can read the web, write, plan and keep track of things for you, and wake up on a schedule to check on something. What shall we start with?";

const faux = fauxProvider();
const models = createModels();
models.setProvider(faux.provider);
faux.setResponses(
	Array.from({ length: 100 }, () => async (request: { messages: readonly { role: string }[] }) => {
		if (request.messages.at(-1)?.role === "toolResult") return fauxAssistantMessage("done");
		if (mode === "fail")
			return fauxAssistantMessage("", { stopReason: "error", errorMessage: "401 invalid x-api-key" });
		if (mode === "slow") await new Promise((resolve) => setTimeout(resolve, 120_000));
		return fauxAssistantMessage([fauxToolCall("message_user", { text: HELLO })], { stopReason: "toolUse" });
	}),
);

const daemon = await startDaemon({ home, port: 0, models, box: hostBox(home), web: WEB, log: () => {} });
const file = await readDaemonFile(home);
if (file?.token === undefined) throw new Error("the daemon wrote no token");
const link = webLink(daemon.port, file.token);
console.log(`home:  ${home}`);
console.log(`app:   ${link}`);

/** What each mode's screen says once it is there. */
const SHOWS: Record<typeof mode, string> = {
	answer: HELLO.slice(0, 40),
	fail: "couldn't say hello",
	slow: "is saying hello",
};

if (hasChrome()) {
	for (const [scheme, width] of [
		["light", 1440],
		["dark", 1440],
		["light", 390],
		["dark", 390],
	] as const) {
		const shot = join(home, `${mode}-${width}-${scheme}.png`);
		await withPage(link, { width, height: width === 1440 ? 900 : 844 }, async (page) => {
			await page.until("document.body.innerText.trim().length > 0");
			await page.run(`localStorage.setItem("banda.theme", ${JSON.stringify(scheme)})`);
			await page.reload();
			await page.until(`document.body.innerText.includes(${JSON.stringify(SHOWS[mode])})`, 60_000);
			// on the phone the band opens first: the lead's row, with the greeting as its excerpt, opens the chat
			if (mode === "answer" && width < 768) {
				await page.click(
					"[...document.querySelectorAll('button, a, [role=button]')].find((each) => /Sancho/.test(each.textContent ?? ''))",
				);
				await page.until("document.querySelector('textarea, [contenteditable]')");
			}
			await new Promise((resolve) => setTimeout(resolve, 800));
			await page.shoot(shot);
			const errors = page.errors();
			if (errors.length > 0) console.log(`errors (${scheme}, ${width}): ${JSON.stringify(errors)}`);
		}).catch((error: Error) => console.error(`screenshot ${scheme} ${width}: ${error.message}`));
		console.log(`shot:  ${shot}`);
	}
}

await daemon.close();
process.exit(0);
