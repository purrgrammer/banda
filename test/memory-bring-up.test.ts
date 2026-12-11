/**
 * Memory while the computer comes up (the review of #228's case): a daemon restarted on a home with a memory fact,
 * the box's bring-up held, an owner message and a routine's run sent meanwhile, and a fresh home whose workspace
 * already holds a fact. Each request carries the fact, as on main: a read waits for a workspace that exists. Only a
 * workspace that was never made is read as empty at once, which is what lets a first run's greeting go out before
 * the computer is built (test/greeting.test.ts).
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	type Context as ModelContext,
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import type { BoxSetup } from "../src/box/box.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { ControlView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until } from "./helpers.ts";

const FACT = "- The owner wants every answer in Spanish MEMFACT";
const textOf = (content: unknown) =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content.map((part: { text?: string }) => part.text ?? "").join("")
			: "";
function toolsOf(ctx: ModelContext): string[] {
	const tools = new Set<string>();
	for (const message of ctx.messages) {
		if (message.role !== "system") continue;
		for (const tool of message.toolsAdded ?? []) tools.add(tool.name);
		for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name);
	}
	return [...tools];
}

/** What each input's request carried: the fact, the "could not be read" line, and how many system messages. */
type Seen = { text: string; at: number; fact: boolean; couldNot: boolean; systems: number };

async function open(home: string, seen: Seen[], gate?: Promise<void>) {
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const web = join(home, "web");
	await mkdir(web, { recursive: true });
	await writeFile(join(web, "index.html"), "<!doctype html><title>banda</title>");
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	const respond = (ctx: ModelContext) => {
		const last = ctx.messages.filter((m) => m.role !== "system").at(-1);
		const text = textOf(last?.content);
		const all = JSON.stringify(ctx.messages);
		if (last?.role === "user")
			seen.push({
				text: text.slice(0, 40),
				at: Date.now(),
				fact: all.includes("MEMFACT"),
				couldNot: all.includes("Memory could not be read"),
				systems: ctx.messages.filter((m) => m.role === "system").length,
			});
		if (last?.role === "toolResult" && last.toolName !== "tool_search") return fauxAssistantMessage("done");
		if (text === "digest" || (last?.role === "toolResult" && last.toolName === "tool_search")) {
			if (!toolsOf(ctx).includes("schedule"))
				return fauxAssistantMessage([fauxToolCall("tool_search", { query: "schedule", limit: 1 })], {
					stopReason: "toolUse",
				});
			return fauxAssistantMessage(
				[fauxToolCall("schedule", { name: "daily-digest", description: "Daily digest", every: "1d", ask: "DIGEST" })],
				{ stopReason: "toolUse" },
			);
		}
		return fauxAssistantMessage([fauxToolCall("message_user", { text: "ok" })], { stopReason: "toolUse" });
	};
	faux.setResponses(Array.from({ length: 200 }, () => respond as never));
	const box = hostBox(home);
	const held: BoxSetup =
		gate === undefined
			? box
			: {
					...box,
					ensure: async (building, shutdown) => {
						await gate;
						return box.ensure(building, shutdown);
					},
				};
	const daemon = await startDaemon({ home, port: 0, models, log: () => {}, box: held, web });
	const token = (await readDaemonFile(home))!.token!;
	const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			...init,
			headers: { authorization: `Bearer ${token}`, ...init.headers },
		});
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	const say = (text: string) =>
		api<{ chat: number }>("/messages", {
			method: "POST",
			body: JSON.stringify({ id: randomUUID(), thread: "agent:sancho", text }),
		});
	return { daemon, api, say };
}

/** A bring-up held for `ms` after the daemon's start; when it was released. */
const held = (ms: number) => {
	const releasedAt = { at: 0 };
	const gate = new Promise<void>((resolve) =>
		setTimeout(() => {
			releasedAt.at = Date.now();
			resolve();
		}, ms),
	);
	return { gate, releasedAt };
};
const HELD_MS = 1500;

describe("memory while the computer comes up", () => {
	it("a restart with the box held: an owner message and a routine's run carry the fact, with no extra prompt change", async () => {
		const home = await tempHome();
		await mkdir(join(home, "workspace", "memory", "agents"), { recursive: true });
		await writeFile(join(home, "workspace", "memory", "agents", "sancho.md"), `${FACT}\n`);
		const seen: Seen[] = [];
		let d = await open(home, seen);
		try {
			await until(async () => existsSync(join(home, "workspace", "agents", "sancho.md")));
			await d.say("hello one");
			await until(() => seen.some((r) => r.text === "hello one"));
			await d.say("digest");
			const routine = await until(async () =>
				(await d.api<ControlView>("/control")).routines.find((each) => each.name === "daily-digest"),
			);
			const sha = routine.change !== undefined && "sha" in routine.change ? routine.change.sha : null;
			await d.api(`/routines/${routine.id}/accept`, { method: "POST", body: JSON.stringify({ sha }) });
			await d.api(`/routines/${routine.id}/run`, { method: "POST", body: JSON.stringify({ key: "run-1" }) });
			await until(() => seen.some((r) => r.text.includes("routine")));
			// the run ends before the restart: a run still going would refuse the next
			await until(async () =>
				(await d.api<{ chats: { state: string }[] }>("/status")).chats.every((chat) => chat.state === "idle"),
			);
			await d.daemon.close();
			// the restart, the box held a while: both requests go out once it is up, with the fact
			seen.length = 0;
			const { gate, releasedAt } = held(HELD_MS);
			d = await open(home, seen, gate);
			await d.say("hello after restart");
			await d.api(`/routines/${routine.id}/run`, { method: "POST", body: JSON.stringify({ key: "run-2" }) });
			await until(() => seen.length >= 2);
			const message = seen.find((r) => r.text === "hello after restart");
			const run = seen.find((r) => r.text.includes("routine"));
			expect(message).toMatchObject({ fact: true, couldNot: false, systems: 1 });
			expect(run).toMatchObject({ fact: true, couldNot: false, systems: 1 });
			// the requests waited for the workspace, which exists: none went out before the box was up
			expect(releasedAt.at).toBeGreaterThan(0);
			for (const request of [message, run]) expect(request!.at).toBeGreaterThanOrEqual(releasedAt.at);
			await d.say("hello once up");
			const after = await until(() => seen.find((r) => r.text === "hello once up"));
			// nothing of the prompt changed between the two messages: no system entry was added
			expect(after).toMatchObject({ fact: true, couldNot: false, systems: 1 });
		} finally {
			await d.daemon.close();
		}
	});

	it("a fresh home whose workspace holds a fact: the first message waits for the box and carries it", async () => {
		const home = await tempHome();
		await mkdir(join(home, "workspace", "memory", "agents"), { recursive: true });
		await writeFile(join(home, "workspace", "memory", "agents", "sancho.md"), `${FACT}\n`);
		const seen: Seen[] = [];
		const { gate, releasedAt } = held(HELD_MS);
		const d = await open(home, seen, gate);
		try {
			await d.say("first ever");
			const first = await until(() => seen.find((r) => r.text === "first ever"));
			expect(first).toMatchObject({ fact: true, couldNot: false, systems: 1 });
			expect(first.at).toBeGreaterThanOrEqual(releasedAt.at);
			expect(releasedAt.at).toBeGreaterThan(0);
		} finally {
			await d.daemon.close();
		}
	});
});
