/**
 * A manual run of the lead's greeting (AGENTS.md "Never touch a live banda"): a daemon on a throwaway home, on
 * pi-ai's faux provider, the host box and the built app (`npm run build:web` first), through first run as the owner
 * meets it, and screenshots of what it shows at desktop and phone width, light and dark, into the home. `GREETING`
 * picks the scene: `answer` (the lead answers; the chat opens on its message), `slow` (the lead takes its time, with
 * Cancel), `fail` (the provider refuses the key), `nomodel` (the model is not there), `silent` (a run with no word),
 * `net` (no network), `oauth` (an expired sign-in: a made-up sign-in credential in the home, the faux provider in
 * the place of the one it names, so no request leaves this computer), `retry` (refused, then Try again, then the chat) and
 * `skip` (refused, then in without a greeting, then the chat). No key, no real provider: `node test/smoke/greeting.ts`.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { FileCredentialStore } from "../../src/core/provider-credentials.ts";
import { startDaemon } from "../../src/daemon.ts";
import { readDaemonFile, webLink } from "../../src/home.ts";
import { WEB } from "../../src/server/http.ts";
import { hostBox } from "../fixtures/host-box.ts";
import { hasChrome, type Page, withPage } from "./chrome.ts";

const MODES = ["answer", "slow", "fail", "nomodel", "silent", "net", "oauth", "retry", "skip"] as const;
type Mode = (typeof MODES)[number];
const mode = (process.env.GREETING ?? "answer") as Mode;
if (!MODES.includes(mode)) throw new Error(`GREETING is one of ${MODES.join(", ")}`);
const root = join(process.env.BANDA_GREETING_HOME ?? "/tmp/banda-greeting-home", mode);
await rm(root, { recursive: true, force: true });
await mkdir(root, { recursive: true });
// a refused sign-in: the faux provider under the name of a provider with a sign-in, and a made-up credential
const provider = mode === "oauth" ? "anthropic" : "faux";

const HELLO =
	"Hi, I'm Sancho, the first of your band. I can read the web, write, plan and keep track of things for you, and wake up on a schedule to check on something. What shall we start with?";

/** A daemon on a fresh home under `root`: the scene from its start. */
async function open(name: string) {
	const home = join(root, name);
	await mkdir(home, { recursive: true });
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider, modelId: "faux-1" } }));
	if (mode === "oauth")
		await new FileCredentialStore(home).modify("anthropic", async () => ({
			type: "oauth",
			access: "made-up",
			refresh: "made-up",
			expires: Date.now() + 3_600_000,
		}));
	// the oauth scene: pi-ai's providers with the home's credentials (so the account reads as signed in), the faux
	// provider put in the real one's place, so no request ever leaves this computer
	const faux = fauxProvider({ provider });
	const models = mode === "oauth" ? builtinModels({ credentials: new FileCredentialStore(home) }) : createModels();
	// the real provider's way of signing in stays, so its account reads as signed in; its requests go to the faux
	const auth = models.getProvider(provider)?.auth;
	models.setProvider(auth === undefined ? faux.provider : { ...faux.provider, auth });
	let inputs = 0;
	faux.setResponses(
		Array.from({ length: 100 }, () => async (request: { messages: readonly { role: string }[] }) => {
			if (request.messages.at(-1)?.role === "toolResult") return fauxAssistantMessage("done");
			inputs++;
			const refused = () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "401 invalid x-api-key" });
			if (mode === "fail") return refused();
			if (mode === "oauth")
				return fauxAssistantMessage("", { stopReason: "error", errorMessage: "OAuth refresh failed: invalid_grant" });
			if ((mode === "retry" || mode === "skip") && inputs === 1) return refused();
			if (mode === "nomodel")
				return fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: '404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}',
				});
			if (mode === "net") return fauxAssistantMessage("", { stopReason: "error", errorMessage: "fetch failed" });
			if (mode === "silent") return fauxAssistantMessage("(thinking to myself)");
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
	return { daemon, link };
}
// retry and skip change the home: each page starts over on a fresh one; the rest share one
const fresh = mode === "retry" || mode === "skip";
let running = fresh ? undefined : await open("home");

/** What each scene's screen says once it is there. */
const SHOWS: Record<Mode, string> = {
	answer: HELLO.slice(0, 40),
	slow: "is greeting you",
	fail: "couldn't greet you",
	nomodel: "couldn't greet you",
	silent: "couldn't greet you",
	net: "couldn't greet you",
	oauth: "couldn't greet you",
	retry: "couldn't greet you",
	skip: "couldn't greet you",
};

const button = (words: string) =>
	`[...document.querySelectorAll('button, a, [role=button]')].find((each) => (each.textContent ?? '').includes(${JSON.stringify(words)}))`;

/** On the phone the band opens first: the lead's row opens the chat. */
async function openChat(page: Page, width: number) {
	if (width < 768) {
		await page.click(button("Sancho"));
	}
	await page.until("document.querySelector('textarea, [contenteditable]')");
}

if (hasChrome()) {
	for (const [scheme, width] of [
		["light", 1440],
		["dark", 1440],
		["light", 390],
		["dark", 390],
	] as const) {
		const shot = join(root, `${mode}-${width}-${scheme}.png`);
		if (fresh) running = await open(`${width}-${scheme}`);
		const link = running!.link;
		await withPage(link, { width, height: width === 1440 ? 900 : 844 }, async (page) => {
			await page.until("document.body.innerText.trim().length > 0");
			await page.run(`localStorage.setItem("banda.theme", ${JSON.stringify(scheme)})`);
			await page.reload();
			await page.until(`document.body.innerText.includes(${JSON.stringify(SHOWS[mode])})`, 60_000);
			if (mode === "answer") await openChat(page, width);
			if (mode === "retry") {
				// the second try answers: the chat opens on the lead's message, nothing of the failure in it
				await page.click(button("Try again"));
				await page.until('!document.body.innerText.includes("couldn\'t greet you")', 60_000);
				await openChat(page, width);
				await page.until(`document.body.innerText.includes(${JSON.stringify(HELLO.slice(0, 40))})`, 60_000);
			}
			if (mode === "skip") {
				await page.click(button("Go in without a greeting"));
				await page.until('!document.body.innerText.includes("couldn\'t greet you")', 60_000);
				await openChat(page, width);
			}
			await new Promise((resolve) => setTimeout(resolve, 800));
			await page.shoot(shot);
			const errors = page.errors();
			if (errors.length > 0) console.log(`errors (${scheme}, ${width}): ${JSON.stringify(errors)}`);
		}).catch((error: Error) => console.error(`screenshot ${scheme} ${width}: ${error.message}`));
		console.log(`shot:  ${shot}`);
		if (fresh) await running!.daemon.close();
	}
}

if (!fresh) await running!.daemon.close();
process.exit(0);
