/**
 * The main chat (DESIGN.md "The app"): each agent's one chat, the same whatever is written to it and after a restart;
 * every other chat, older ones included, is a side chat. Which chat is an agent's main chat is the daemon's to say
 * (DESIGN.md "Clients"): a row says so, an app at API 2 names the agent alone, and a released app's threads keep
 * naming it below.
 */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentMainThread, isAgentMain, MAIN_THREAD, mainAgentOf, OWNER } from "../src/core/gateway.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { type AgentView, API, type ChatRow, type CompanionView, type Posted } from "../src/server/api.ts";
import { agentMainOf } from "../web/src/lib/chats.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome, until } from "./helpers.ts";

async function daemonAt(home: string) {
	const web = join(home, "web");
	await mkdir(web, { recursive: true });
	await writeFile(join(web, "index.html"), "<!doctype html><title>banda</title>");
	const daemon = await startDaemon({
		home,
		port: 0,
		models: echoModels().models,
		log: () => {},
		box: hostBox(home),
		web,
	});
	const token = (await readDaemonFile(home))!.token!;
	const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			...init,
			headers: { authorization: `Bearer ${token}`, ...init.headers },
		});
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	const post = async (to: { thread: string } | { chat: number }, text: string) => {
		const posted = await api<Posted>("/messages", {
			method: "POST",
			body: JSON.stringify({ id: randomUUID(), text, ...to }),
		});
		if (!("chat" in posted) || posted.chat === undefined) throw new Error(`refused: ${JSON.stringify(posted)}`);
		return posted.chat;
	};
	/** A message as a client at API `speaks` (none: the v0.1.0 app) sends it, and the daemon's answer. */
	const send = async (body: Record<string, unknown>, speaks?: number) =>
		fetch(`http://127.0.0.1:${daemon.port}/api/messages`, {
			method: "POST",
			headers: { authorization: `Bearer ${token}`, ...(speaks === undefined ? {} : { "x-banda-api": String(speaks) }) },
			body: JSON.stringify({ id: randomUUID(), text: "hello", ...body }),
		});
	const chatOf = async (body: Record<string, unknown>, speaks?: number) => {
		const answer = await send(body, speaks);
		if (!answer.ok) throw new Error(`${answer.status} ${await answer.text()}`);
		return ((await answer.json()) as { chat: number }).chat;
	};
	/** A second agent, `reader`, accepted as the owner accepts one. */
	const reader = async () => {
		const dir = join(home, "workspace", "agents");
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, "reader.md"), "---\ndescription: Reads carefully\ntools: [read]\n---\nRead carefully.\n");
		const change = await until(async () => {
			const found = (await api<AgentView[]>("/agents")).find((agent) => agent.name === "reader");
			return found?.change !== undefined && "sha" in found.change ? found.change : undefined;
		});
		await api("/agents/reader/accept", { method: "POST", body: JSON.stringify({ sha: change.sha }) });
	};
	return { daemon, api, post, send, chatOf, reader };
}

async function home() {
	const made = await tempHome();
	await writeFile(join(made, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	return made;
}

describe("the main chat", () => {
	it("is the lead's main thread: one chat, the same after a restart", async () => {
		const at = await home();
		let main: number;
		let side: number;
		{
			const { daemon, api, post } = await daemonAt(at);
			try {
				// a chat from before the main one was ever written to is a side chat
				side = await post({ thread: randomUUID() }, "an older topic");
				main = await post({ thread: MAIN_THREAD }, "hello");
				expect(await post({ thread: MAIN_THREAD }, "again")).toBe(main);
				expect(await post({ chat: main }, "by its id")).toBe(main);
				const rows = await until(async () => {
					const listed = await api<ChatRow[]>("/chats");
					return listed.length >= 2 ? listed : undefined;
				});
				expect(agentMainOf(rows, "sancho")?.chat).toBe(main);
				expect(main).not.toBe(side);
			} finally {
				await daemon.close();
			}
		}
		const { daemon, api, post } = await daemonAt(at);
		try {
			expect(agentMainOf(await api<ChatRow[]>("/chats"), "sancho")?.chat).toBe(main);
			expect(await post({ thread: MAIN_THREAD }, "after the restart")).toBe(main);
		} finally {
			await daemon.close();
		}
	}, 60_000);

	it("is named by the web's owner and an agent's main thread alone", () => {
		expect(mainAgentOf({ gateway: "web", peer: OWNER, thread: MAIN_THREAD })).toBe("sancho");
		expect(isAgentMain({ gateway: "cli", peer: OWNER, thread: MAIN_THREAD })).toBe(false);
		expect(isAgentMain({ gateway: "web", peer: "someone", thread: MAIN_THREAD })).toBe(false);
		expect(isAgentMain({ gateway: "web", peer: OWNER, thread: "#1" })).toBe(false);
		expect(isAgentMain({ gateway: "web", peer: OWNER })).toBe(false);
		expect(agentMainThread("sancho")).toBe(MAIN_THREAD);
		expect(agentMainThread("travel-planner")).toBe("agent:travel-planner");
		expect(mainAgentOf({ gateway: "web", peer: OWNER, thread: "agent:travel-planner" })).toBe("travel-planner");
		expect(isAgentMain({ gateway: "web", peer: OWNER, thread: "agent:travel-planner" })).toBe(true);
		expect(mainAgentOf({ gateway: "web", peer: OWNER, thread: "agent:Bad" })).toBeUndefined();
	});

	it("is found by the app as the row the daemon marks, never by its thread", () => {
		const row = (chat: number, agent: string, thread: string, main?: true) =>
			({ chat, agent, origin: { gateway: "web", peer: OWNER, thread }, ...(main ? { main } : {}) }) as ChatRow;
		// whatever the thread is called: a renamed lead's, or a main chat named however a later daemon names it
		const rows = [row(1, "lead", "anything", true), row(2, "reader", "agent:reader"), row(3, "reader", "x", true)];
		expect(agentMainOf(rows, "lead")?.chat).toBe(1);
		expect(agentMainOf(rows, "reader")?.chat).toBe(3);
		expect(agentMainOf(rows, "nobody")).toBeUndefined();
	});

	it("gives every accepted agent one stable main chat and refuses a confused route", async () => {
		const at = await home();
		let readerMain: number;
		{
			const { daemon, api, post, reader } = await daemonAt(at);
			try {
				await reader();
				readerMain = await post({ thread: agentMainThread("reader") }, "hello reader");
				expect(await post({ thread: agentMainThread("reader") }, "again")).toBe(readerMain);
				expect(await post({ thread: MAIN_THREAD }, "hello banda")).not.toBe(readerMain);
				const row = (await api<ChatRow[]>("/chats")).find(({ chat }) => chat === readerMain);
				expect(row).toMatchObject({ agent: "reader", main: true, origin: { thread: "agent:reader" } });
				await expect(
					api("/messages", {
						method: "POST",
						body: JSON.stringify({
							id: randomUUID(),
							thread: agentMainThread("reader"),
							agent: "writer",
							text: "wrong agent",
						}),
					}),
				).rejects.toThrow(/400 .*reader's main chat, not writer's/);
			} finally {
				await daemon.close();
			}
		}
		const { daemon, post } = await daemonAt(at);
		try {
			expect(await post({ thread: agentMainThread("reader") }, "after restart")).toBe(readerMain);
		} finally {
			await daemon.close();
		}
	}, 60_000);

	it("below API 2, is named by the thread a released app wrote, and an agent alone names no chat", async () => {
		const { daemon, send, chatOf, reader } = await daemonAt(await home());
		try {
			await reader();
			for (const speaks of [undefined, 1]) {
				const lead = await chatOf({ thread: "main" }, speaks);
				expect(await chatOf({ thread: "main", agent: "sancho" }, speaks)).toBe(lead);
				const theirs = await chatOf({ thread: "agent:reader" }, speaks);
				expect(await chatOf({ thread: "agent:reader", agent: "reader" }, speaks)).toBe(theirs);
				expect(theirs).not.toBe(lead);
				const side = await chatOf({ thread: randomUUID(), agent: "reader" }, speaks);
				expect([lead, theirs]).not.toContain(side);
				const alone = await send({ agent: "reader" }, speaks);
				expect(alone.status).toBe(400);
				expect(await alone.json()).toEqual({ error: "thread must be a UUID, or an agent's main one" });
				expect((await send({ thread: "agent:Reader" }, speaks)).status).toBe(400);
			}
		} finally {
			await daemon.close();
		}
	}, 60_000);

	it("from API 2, is started and continued by the agent alone, the lead's by the id the daemon gives it", async () => {
		expect(API).toBeGreaterThanOrEqual(2);
		const { daemon, api, send, chatOf, reader } = await daemonAt(await home());
		try {
			await reader();
			const lead = (await api<CompanionView>("/companion")).id;
			expect(lead).toBe("sancho");
			const leads = await chatOf({ agent: lead }, API);
			expect(await chatOf({ agent: lead }, API)).toBe(leads);
			// the same chat a released app reaches by its thread
			expect(await chatOf({ thread: "main" })).toBe(leads);
			const readers = await chatOf({ agent: "reader" }, API);
			expect(await chatOf({ agent: "reader" }, API)).toBe(readers);
			expect(await chatOf({ thread: "agent:reader" })).toBe(readers);
			expect(readers).not.toBe(leads);
			const side = await chatOf({ thread: randomUUID(), agent: "reader" }, API);
			expect(await chatOf({ chat: readers }, API)).toBe(readers);
			// the main chats are marked, and only they
			const rows = await until(async () => {
				const listed = await api<ChatRow[]>("/chats");
				return listed.length === 3 ? listed : undefined;
			});
			expect(Object.fromEntries(rows.map((row) => [row.chat, row.main === true]))).toEqual({
				[leads]: true,
				[readers]: true,
				[side]: false,
			});
			for (const wrong of [{}, { agent: "Not An Id" }, { agent: 7 }]) {
				const answer = await send(wrong, API);
				expect(answer.status).toBe(400);
				expect(await answer.json()).toEqual({
					error: "agent is the id of the agent whose main chat this is, or chat names a chat",
				});
			}
			expect(await (await send({ agent: "nobody" }, API)).json()).toEqual({
				refused: "there is no agent named nobody",
			});
		} finally {
			await daemon.close();
		}
	}, 60_000);
});
