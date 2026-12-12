/**
 * A real daemon whose lead's routine, run now, hands the fake coding agent work that asks the owner: the session starts
 * in the run's own conversation. On pi-ai's faux provider and the fake ACP agent, in a temp home.
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentTools } from "@earendil-works/pi-ai";
import { startDaemon } from "../../src/daemon.ts";
import { readDaemonFile } from "../../src/home.ts";
import { API, type ChatRow, type HarnessesView } from "../../src/server/api.ts";
import { tempHome, until } from "../helpers.ts";
import { hostBox } from "./host-box.ts";

const FAKE = join(import.meta.dirname, "fake-acp-agent.ts");

/** The lead: woken by its routine it hands the fake coding agent `prompt`; anything else it answers in a word. */
function models(prompt: string) {
	const faux = fauxProvider();
	const made = createModels();
	made.setProvider(faux.provider);
	const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
		fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
	faux.setResponses(
		Array.from({ length: 1000 }, () => (request) => {
			const last = [...request.messages].reverse().find((message) => message.role !== "system");
			const work = getCurrentTools(request.messages).some((tool) => tool.name === "harness__fake")
				? call("harness__fake", { prompt, project: "app" })
				: call("tool_search", { query: "fake coding agent", limit: 3 });
			if (last?.role === "toolResult") return last.toolName === "tool_search" ? work : fauxAssistantMessage("done");
			const said = JSON.stringify(last?.content ?? "");
			if (said.includes("harness-result")) return fauxAssistantMessage("done");
			return /your routine/i.test(said) ? work : call("message_user", { text: "Hello." });
		}),
	);
	return made;
}

/** The daemon, the owner's calls to it, and `ask`: the routine "Daily digest" run now, resolved once its session asks. */
export async function routineSession(prompt: string) {
	const home = await tempHome();
	const folder = await mkdtemp(join(tmpdir(), "banda-test-code-"));
	// a project is a git repository in the code folder
	execFileSync("git", ["init", "-q", join(folder, "app")]);
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const kept = process.env.BANDA_HARNESSES;
	process.env.BANDA_HARNESSES = JSON.stringify({ fake: `${process.execPath} ${FAKE}` });
	const daemon = await startDaemon({ home, port: 0, models: models(prompt), log: () => {}, box: hostBox(home) });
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
	return {
		port: daemon.port,
		token,
		owner,
		close: async () => {
			await daemon.close();
			if (kept === undefined) delete process.env.BANDA_HARNESSES;
			else process.env.BANDA_HARNESSES = kept;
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
			const session = await until(async () =>
				(await owner<HarnessesView>("/harnesses")).sessions.find((one) => (one.asks?.length ?? 0) > 0),
			);
			const chat = (await owner<ChatRow[]>("/chats")).find((row) => row.agent === "sancho" && row.main);
			if (chat === undefined) throw new Error("the lead has no chat");
			return { session, chat, routine: id };
		},
	};
}
