/**
 * A coding session that waits on the owner is reached from the row that says so: a routine's run starts a session in
 * the run's own conversation, the session asks, the agent's row says it waits, and opening the row shows the session's
 * card with its ask, whose answer takes the count back down with no reload. The real web app in Chrome against a real
 * daemon, on pi-ai's faux provider and the fake ACP agent. `BANDA_HARNESS_SHOTS=<dir>` saves screenshots.
 */
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentTools } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { API, type ChatRow, type HarnessesView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const SHOTS = process.env.BANDA_HARNESS_SHOTS;
const FAKE = join(import.meta.dirname, "fixtures/fake-acp-agent.ts");
const COMMAND = "npm run routine";

/** The lead: woken by its routine it hands the fake coding agent work that asks; anything else it answers in a word. */
function models() {
	const faux = fauxProvider();
	const made = createModels();
	made.setProvider(faux.provider);
	const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
		fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
	faux.setResponses(
		Array.from({ length: 1000 }, () => (request) => {
			const last = [...request.messages].reverse().find((message) => message.role !== "system");
			const work = getCurrentTools(request.messages).some((tool) => tool.name === "harness__fake")
				? call("harness__fake", { prompt: `ask ${COMMAND}`, project: "app" })
				: call("tool_search", { query: "fake coding agent", limit: 3 });
			if (last?.role === "toolResult") return last.toolName === "tool_search" ? work : fauxAssistantMessage("done");
			const said = JSON.stringify(last?.content ?? "");
			if (said.includes("harness-result")) return fauxAssistantMessage("done");
			return /your routine/i.test(said) ? work : call("message_user", { text: "Hello." });
		}),
	);
	return made;
}

/** A daemon whose lead's routine was run now and whose coding session asks, and the app served against it. */
async function scene() {
	const home = await tempHome();
	const folder = await mkdtemp(join(tmpdir(), "banda-test-code-"));
	// a project is a git repository in the code folder
	execFileSync("git", ["init", "-q", join(folder, "app")]);
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const kept = { harnesses: process.env.BANDA_HARNESSES, port: process.env.BANDA_PORT };
	process.env.BANDA_HARNESSES = JSON.stringify({ fake: `${process.execPath} ${FAKE}` });
	const daemon = await startDaemon({ home, port: 0, models: models(), log: () => {}, box: hostBox(home) });
	process.env.BANDA_PORT = String(daemon.port);
	const web = await webServer();
	const token = (await readDaemonFile(home))?.token ?? "";
	const owner = async <T>(path: string, body?: object): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-banda-api": String(API) },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
		return response.json() as Promise<T>;
	};
	const restore = (name: "BANDA_HARNESSES" | "BANDA_PORT", value: string | undefined) => {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	};
	return {
		web,
		token,
		owner,
		close: async () => {
			await web.close();
			await daemon.close();
			restore("BANDA_HARNESSES", kept.harnesses);
			restore("BANDA_PORT", kept.port);
			await rm(folder, { recursive: true, force: true });
		},
		/** The lead has a chat, may use the fake coding agent, and its routine runs now; resolves once its session asks. */
		ask: async () => {
			await owner("/messages", { id: crypto.randomUUID(), text: "hello", agent: "sancho" });
			await until(async () => (await owner<ChatRow[]>("/chats")).some((row) => row.agent === "sancho" && row.main));
			await owner("/harnesses/fake/connect", { folder, agent: "sancho" });
			const { id } = await owner<{ id: string }>("/routines", {
				agent: "sancho",
				description: "Daily digest",
				when: "cron 0 9 * * *",
				ask: "Run the digest.",
			});
			await owner(`/routines/${id}/run`, { key: crypto.randomUUID() });
			let session: HarnessesView["sessions"][number] | undefined;
			await until(async () => {
				session = (await owner<HarnessesView>("/harnesses")).sessions.find((one) => (one.asks?.length ?? 0) > 0);
				return session !== undefined;
			});
			const chat = (await owner<ChatRow[]>("/chats")).find((row) => row.agent === "sancho" && row.main);
			return { session, chat };
		},
	};
}

const visible = (selector: string, test: string) =>
	`[...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.getClientRects().length > 0 && (${test}))`;
const row = (name: string) =>
	visible("button[aria-label]", `el.getAttribute("aria-label").startsWith(${JSON.stringify(name)})`);
const button = (label: string) => visible("button", `el.textContent.trim() === ${JSON.stringify(label)}`);

for (const [width, height, scheme] of [
	[1440, 900, "light"],
	[390, 844, "dark"],
] as const)
	it.skipIf(!hasChrome())(
		`a routine's run's coding session that asks is answered from the row that says it waits, at ${width}px`,
		async () => {
			const { web, token, owner, ask, close } = await scene();
			try {
				const { session, chat } = await ask();
				// the session started in the run's own conversation, and is shown in the lead's chat
				expect(session?.chat).not.toBe(chat?.chat);
				expect(session?.shownIn).toBe(chat?.chat);
				if (SHOTS !== undefined) await mkdir(SHOTS, { recursive: true });
				await withPage(`${web.origin}/#token=${token}`, { width, height }, async (page) => {
					const shoot = async (name: string) => {
						if (SHOTS === undefined) return;
						// the ask's buttons rest a moment after they appear: shot once they are live
						await new Promise((resolve) => setTimeout(resolve, 800));
						await page.shoot(join(SHOTS, `routine-ask-${width}-${scheme}-${name}.png`));
					};
					await page.until("document.body.innerText.trim().length > 0", 90_000);
					await page.run(`localStorage.setItem("banda.theme", ${JSON.stringify(scheme)})`);
					await page.reload();
					// in Settings (a window), or on the band (a phone): the session's card is not on screen
					await page.until(row("Sancho"), 90_000);
					if (width >= 768) await page.run(`location.hash = "#/settings"`);
					await page.until(
						`(${row("Sancho")})?.getAttribute("aria-label").includes("waiting on you: 1 coding session")`,
					);
					// beside what is unread, on a phone whose chat was not opened yet
					await page.until(`document.title.startsWith("(1 waiting")`);
					expect(await page.run(`document.body.innerText.includes("Run a command")`)).toBe(false);
					await shoot("1-row");
					// the row opens the chat that shows the session: its card, and its ask
					await page.click(row("Sancho"));
					await page.until(button("Run a command"));
					expect(await page.run("location.hash")).toBe("#/a/sancho");
					await page.click(button("Run a command"));
					await page.until(`document.body.innerText.includes(${JSON.stringify(COMMAND)})`);
					await page.until(`(${button("Run")})?.disabled === false`);
					await shoot("2-chat");
					// answered, the row and the title stop saying it waits, with no reload
					await page.click(button("Run"));
					await page.until(`!document.title.includes("waiting")`);
					await until(async () => (await owner<ChatRow[]>("/chats")).every((one) => one.asks === 0));
					expect(await page.run(`Boolean(${button("Run")})`)).toBe(false);
					if (width >= 768)
						expect(await page.run(`(${row("Sancho")}).getAttribute("aria-label").includes("waiting on you")`)).toBe(
							false,
						);
					await shoot("3-answered");
					expect(page.errors()).toEqual([]);
				});
			} finally {
				await close();
			}
		},
		240_000,
	);
