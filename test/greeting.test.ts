/**
 * The lead's greeting (DESIGN.md "The app"): asked for once a provider is connected, one turn into the lead's chat with
 * the owner's words, nobody's input; first run ends when the lead has answered once. What the model does decides:
 * answered when it spoke to the owner, failed with the turn's words when it did not or could not, and the credential
 * stays whatever happened. One commit: asked twice, or by two tabs at once, one turn; a home whose lead already
 * talked with the owner never greets. And the greeting never waits for the agents' computer: the prompt reads no
 * memory from a computer that is not up, so a first run greets while the computer is still being built.
 */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { type ConversationId, createRegistry, type TaskId } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import type { BoxSetup } from "../src/box/box.ts";
import { LEAD } from "../src/core/agent-id.ts";
import { Accepted, agentPath, LEAD_TEXT, shaOf } from "../src/core/agents.ts";
import { Companion } from "../src/core/companion.ts";
import { OWNER } from "../src/core/gateway.ts";
import { GREETING, GREETING_TEXT, Greeting, greetingOf } from "../src/core/greeting.ts";
import { HARNESS_ENDED } from "../src/core/harness.ts";
import { MODEL_REMEDY, MODEL_WORDS } from "../src/core/model-words.ts";
import { FileCredentialStore } from "../src/core/provider-credentials.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineCore, type TurnResult } from "../src/core/turn.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { GreetingView } from "../src/server/api.ts";
import type { AreaRequest, Deps } from "../src/server/routes/area.ts";
import { greetingArea } from "../src/server/routes/greeting.ts";
import { items } from "../src/server/transcript.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { blobStore, echoModels, FAUX_MODEL, FakeGateway, tempHome, until } from "./helpers.ts";

/**
 * A core on `models`, with the greeting's area over it, as the daemon has them; `fault` is the area's point, `turnFault`
 * the turn's own (`run:end`).
 */
async function setup(
	models = echoModels().models,
	fault?: (point: string) => void,
	turnFault?: (point: string) => void,
) {
	const gateway = new FakeGateway();
	const core = defineCore({
		blobs: blobStore(),
		gateway: () => gateway,
		model: () => FAUX_MODEL,
		retryDelay: () => 5,
		...(turnFault === undefined ? {} : { fault: turnFault }),
	});
	const registry = createRegistry();
	registry.install(core.extension);
	const home = await tempHome();
	const harness = await openStore(home, { models, registry });
	harness.resume();
	const area = greetingArea({ ...(fault === undefined ? {} : { fault }) }).start?.({
		harness,
		core,
		registry,
		config: { model: FAUX_MODEL },
		changed() {},
	} as unknown as Deps);
	const route = area?.route;
	if (route === undefined) throw new Error("the greeting area has no route");
	const call = async (method: "GET" | "POST", path: string): Promise<GreetingView> => {
		const reply = await route({
			method,
			path,
			url: new URL(`http://localhost/api${path}`),
			api: 2,
			json: async () => ({}),
			signal: new AbortController().signal,
		} satisfies AreaRequest);
		if (reply === undefined || !("body" in reply)) throw new Error(`no answer for ${method} ${path}`);
		return reply.body as GreetingView;
	};
	const greetingTurns = () => harness.snapshot(Greeting, context);
	/** The lead's chat's greeting entries, oldest first. */
	const greetings = async () => {
		const chat = await core.directChat(harness, LEAD);
		if (chat === undefined) return [];
		const page = await harness.commit(
			(tx) => tx.scanEntries({ conversationId: chat as ConversationId, order: "ascending" }, 100),
			context,
		);
		return page.items.filter((entry) => entry.kind === GREETING);
	};
	const settled = async () => {
		const doc = await harness.snapshot(Greeting, context);
		if (doc?.turn === undefined) throw new Error("no greeting turn");
		return harness.waitForTask(doc.turn as TaskId<TurnResult>, context);
	};
	return { core, gateway, harness, call, greetings, settled, greetingTurns, home };
}

describe("the lead's greeting", () => {
	it("greets once asked: the owner's words to the lead, nobody's input, and the lead's message is the chat's first", async () => {
		const s = await setup();
		try {
			expect(await s.call("GET", "/greeting")).toEqual({ state: "none" });
			expect(await s.call("POST", "/greeting")).toEqual({ state: "running" });
			await s.settled();
			await until(async () => (await s.call("GET", "/greeting")).state === "answered");
			// the chat holds the greeting's input, with the owner's exact words, and the lead's answer went to them
			const [entry, ...more] = await s.greetings();
			expect(more).toEqual([]);
			expect(entry?.model?.[0]).toMatchObject({ role: "user", content: GREETING_TEXT });
			expect(s.gateway.sent.map(({ to, out }) => [to.peer, out.text])).toEqual([[OWNER, `re: ${GREETING_TEXT}`]]);
		} finally {
			await s.harness.close(context);
		}
	});

	it("fails with the turn's words when the model does, and says so until asked again", async () => {
		const faux = fauxProvider();
		const models = createModels();
		models.setProvider(faux.provider);
		let calls = 0;
		faux.setResponses(
			Array.from({ length: 20 }, () => (request: { messages: readonly { role: string }[] }) => {
				calls++;
				if (calls === 1)
					return fauxAssistantMessage("", { stopReason: "error", errorMessage: "401 invalid x-api-key" });
				if (request.messages.at(-1)?.role === "toolResult") return fauxAssistantMessage("done");
				return fauxAssistantMessage([fauxToolCall("message_user", { text: "hello" })], { stopReason: "toolUse" });
			}),
		);
		const s = await setup(models);
		try {
			await s.call("POST", "/greeting");
			// the Turn keeps what every release kept: one sentence, told to the input's sender
			expect((await s.settled()).state.outcome).toEqual({
				status: "completed",
				result: { failed: `${MODEL_WORDS.key} ${MODEL_REMEDY.key}` },
			});
			const failed = await until(async () => {
				const state = await s.call("GET", "/greeting");
				return state.state === "failed" ? state : undefined;
			});
			// what failed and its fix come from the store, never that sentence: banda's words for the provider's refusal, never what the provider said; its fix a field of its own, for the screen's own way
			expect(failed).toEqual({
				state: "failed",
				why: MODEL_WORDS.key,
				fix: "key",
				provider: FAUX_MODEL.provider,
			});
			// the owner's move: asked again, a second try, in the same chat
			expect(await s.call("POST", "/greeting")).toEqual({ state: "running" });
			await s.settled();
			await until(async () => (await s.call("GET", "/greeting")).state === "answered");
			expect((await s.greetings()).map((entry) => entry.data)).toEqual([{ tries: 1 }, { tries: 2 }]);
			// how the greeting ended is the screen's to say: no "The run failed" went to the owner, unlike any other run
			expect(s.gateway.sent.map(({ out }) => out.text)).toEqual(["hello"]);
		} finally {
			await s.harness.close(context);
		}
	});

	it("says how its own run failed, never a later run's, and breaks off when the store keeps no word of it", async () => {
		const faux = fauxProvider();
		const models = createModels();
		models.setProvider(faux.provider);
		const said = ["401 invalid x-api-key", "OAuth refresh failed: invalid_grant"];
		faux.setResponses(
			said.map((errorMessage) => () => fauxAssistantMessage("", { stopReason: "error", errorMessage })),
		);
		const s = await setup(models);
		const failed = async () =>
			until(async () => {
				const state = await s.call("GET", "/greeting");
				return state.state === "failed" ? state : undefined;
			});
		try {
			await s.call("POST", "/greeting");
			await s.settled();
			// a later run in the lead's chat fails another way: the greeting still says its own
			const chat = (await s.core.directChat(s.harness, LEAD))!;
			const woke = await s.harness.commit(
				(tx) =>
					s.core.followUp(tx, chat, {
						key: "harness:1",
						text: "Session 1 ended.",
						entry: { kind: HARNESS_ENDED, data: { task: 1, harness: "codex", state: "done", at: 1 } },
					}),
				context,
			);
			expect(await s.harness.waitForTask(woke as TaskId<TurnResult>, context)).toMatchObject({
				state: { outcome: { result: { failed: `${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}` } } },
			});
			expect(await failed()).toMatchObject({ why: MODEL_WORDS.key, fix: "key" });
		} finally {
			await s.harness.close(context);
		}
		// the store loses the greeting's submission: its Turn's sentence is never read for it
		const db = new DatabaseSync(join(s.home, "durable.db"));
		expect(
			db.prepare("UPDATE submissions SET request_id = 'gone' WHERE request_id LIKE '%greeting:1'").run().changes,
		).toBe(1);
		db.close();
		const again = await openStore(s.home, { models, registry: createRegistry() });
		try {
			expect(await greetingOf(again)).toEqual({
				state: "failed",
				why: "its turn broke off before it answered",
				provider: FAUX_MODEL.provider,
			});
		} finally {
			await again.close(context);
		}
	});

	it("fails in its own words when the turn's task broke: what broke is the log's, never the screen's", async () => {
		const s = await setup(undefined, undefined, (point) => {
			if (point === "run:end") throw new Error("TypeError at turn.ts:1278 sk-greeting-secret");
		});
		try {
			await s.call("POST", "/greeting");
			const failed = await until(async () => {
				const state = await s.call("GET", "/greeting");
				return state.state === "failed" ? state : undefined;
			});
			expect(failed).toMatchObject({ state: "failed", why: "its turn broke off before it answered" });
			expect(JSON.stringify(failed)).not.toMatch(/TypeError|sk-greeting-secret/);
		} finally {
			await s.harness.close(context);
		}
	});

	it("fails when the lead ends its turn without a word to the owner", async () => {
		const faux = fauxProvider();
		const models = createModels();
		models.setProvider(faux.provider);
		faux.setResponses(Array.from({ length: 20 }, () => () => fauxAssistantMessage("(thinking to myself)")));
		const s = await setup(models);
		try {
			await s.call("POST", "/greeting");
			await s.settled();
			const failed = await until(async () => {
				const state = await s.call("GET", "/greeting");
				return state.state === "failed" ? state : undefined;
			});
			expect(failed.state === "failed" && failed.why).toBe("it ended its turn without saying anything");
			expect(s.gateway.sent).toEqual([]);
		} finally {
			await s.harness.close(context);
		}
	});

	it("is one turn however often it is asked: again while it runs, again once answered, and by two at once", async () => {
		const s = await setup();
		try {
			const [a, b] = await Promise.all([s.call("POST", "/greeting"), s.call("POST", "/greeting")]);
			expect([a, b]).toEqual([{ state: "running" }, { state: "running" }]);
			expect(await s.call("POST", "/greeting")).toEqual({ state: "running" });
			const first = (await s.greetingTurns())?.turn;
			await s.settled();
			await until(async () => (await s.call("GET", "/greeting")).state === "answered");
			expect(await s.call("POST", "/greeting")).toEqual({ state: "answered" });
			expect((await s.greetingTurns())?.turn).toBe(first);
			expect((await s.greetings()).length).toBe(1);
			expect(s.gateway.sent.length).toBe(1);
		} finally {
			await s.harness.close(context);
		}
	});

	it("never greets a lead that already talked with the owner: the chat's entries say so", async () => {
		const s = await setup();
		try {
			const got = await s.core.receive(s.harness, {
				id: "m1",
				origin: { gateway: "web", peer: OWNER, thread: "main" },
				text: "hi",
			});
			if (!("turn" in got)) throw new Error(JSON.stringify(got));
			await s.harness.waitForTask(got.turn as TaskId<TurnResult>, context);
			expect(await s.call("GET", "/greeting")).toEqual({ state: "answered" });
			expect(await s.call("POST", "/greeting")).toEqual({ state: "answered" });
			expect(await s.greetings()).toEqual([]);
			expect(await s.harness.snapshot(Greeting, context)).toEqual({ tries: 0 });
		} finally {
			await s.harness.close(context);
		}
	});

	it("never greets a home that has any chat: one by the CLI, or with another agent", async () => {
		for (const origin of [
			{ gateway: "cli", peer: OWNER, thread: "terminal" },
			{ gateway: "web", peer: OWNER, thread: "agent:reader" },
		]) {
			const s = await setup();
			try {
				await s.harness.commit(async (tx) => {
					const text = "---\nname: Reader\ndescription: Reads for the owner.\n---\nYou read.\n";
					(await tx.doc(Accepted)).files[agentPath("reader")] = { text, sha: shaOf(text), at: 1 };
				}, context);
				const got = await s.core.receive(s.harness, {
					id: "m1",
					origin,
					text: "hi",
					...(origin.thread === "agent:reader" ? { agent: "reader" } : {}),
				});
				if (!("turn" in got)) throw new Error(JSON.stringify(got));
				await s.harness.waitForTask(got.turn as TaskId<TurnResult>, context);
				expect(await s.call("GET", "/greeting")).toEqual({ state: "answered" });
				expect(await s.call("POST", "/greeting")).toEqual({ state: "answered" });
				expect(await s.greetings()).toEqual([]);
			} finally {
				await s.harness.close(context);
			}
		}
	});

	it("a lead that cannot greet (archived) skips the greeting: the owner goes in", async () => {
		const s = await setup();
		try {
			await s.harness.commit(async (tx) => {
				const text = LEAD_TEXT.replace("---\n", "---\nstate: archived\n");
				(await tx.doc(Accepted)).files[agentPath(LEAD)] = { text, sha: shaOf(text), at: 1 };
			}, context);
			expect(await s.call("POST", "/greeting")).toEqual({ state: "skipped" });
			expect(await s.call("GET", "/greeting")).toEqual({ state: "skipped" });
			expect(await s.greetings()).toEqual([]);
		} finally {
			await s.harness.close(context);
		}
	});

	it("reads its answer from the chat's start, through the greeting's run alone, however long the chat grows", async () => {
		const s = await setup();
		try {
			await s.call("POST", "/greeting");
			await s.settled();
			await until(async () => (await s.call("GET", "/greeting")).state === "answered");
			// the owner talks on; a second greeting entry of another try never comes, and the state never re-reads history
			for (const n of [1, 2, 3]) {
				const got = await s.core.receive(s.harness, {
					id: `m${n}`,
					origin: { gateway: "web", peer: OWNER, thread: "main" },
					text: `again ${n}`,
				});
				if (!("turn" in got)) throw new Error(JSON.stringify(got));
				await s.harness.waitForTask(got.turn as TaskId<TurnResult>, context);
			}
			expect(await s.call("GET", "/greeting")).toEqual({ state: "answered" });
			expect((await s.greetings()).length).toBe(1);
		} finally {
			await s.harness.close(context);
		}
	});

	it("stays answered whatever the provider does later: forgetting it never greets again", async () => {
		const s = await setup();
		try {
			await s.call("POST", "/greeting");
			await s.settled();
			await until(async () => (await s.call("GET", "/greeting")).state === "answered");
			await s.harness.commit(async (tx) => {
				delete (await tx.doc(Companion)).provider;
			}, context);
			expect(await s.call("GET", "/greeting")).toEqual({ state: "answered" });
			expect(await s.call("POST", "/greeting")).toEqual({ state: "answered" });
			expect((await s.greetings()).length).toBe(1);
		} finally {
			await s.harness.close(context);
		}
	});

	it("hides only the greeting's own failure: a later run that fails, woken by an input nobody draws, shows it", async () => {
		const faux = fauxProvider();
		const models = createModels();
		models.setProvider(faux.provider);
		let inputs = 0;
		faux.setResponses(
			Array.from({ length: 20 }, () => (request: { messages: readonly { role: string }[] }) => {
				if (request.messages.at(-1)?.role === "toolResult") return fauxAssistantMessage("done");
				inputs++;
				// the greeting answers; the harness's end, after it, is refused
				if (inputs === 1)
					return fauxAssistantMessage([fauxToolCall("message_user", { text: "hello" })], { stopReason: "toolUse" });
				return fauxAssistantMessage("", { stopReason: "error", errorMessage: "401 invalid x-api-key" });
			}),
		);
		const s = await setup(models);
		try {
			await s.call("POST", "/greeting");
			await s.settled();
			await until(async () => (await s.call("GET", "/greeting")).state === "answered");
			const chat = (await s.core.directChat(s.harness, LEAD))!;
			// a coding session's end wakes the lead: an input of a kind the chat draws as nothing
			const woke = await s.harness.commit(
				(tx) =>
					s.core.followUp(tx, chat, {
						key: "harness:1",
						text: "Session 1 ended.",
						entry: { kind: HARNESS_ENDED, data: { task: 1, harness: "codex", state: "done", at: 1 } },
					}),
				context,
			);
			await s.harness.waitForTask(woke as TaskId<TurnResult>, context);
			const page = await items(s.harness, chat, {});
			const errored = page?.items.filter((item) => item.role === "assistant" && item.error !== undefined) ?? [];
			expect(errored.length).toBe(1);
			// in banda's words, the provider's "401" the store's and the log's
			expect(errored[0]?.role === "assistant" && errored[0].error).toBe(`${MODEL_WORDS.key} ${MODEL_REMEDY.key}`);
		} finally {
			await s.harness.close(context);
		}
	});

	it("is skipped at the owner's word, stopping one under way, and never asked for again", async () => {
		// a model that never answers: the greeting runs until stopped
		const { models } = echoModels(undefined, undefined, () => new Promise(() => {}));
		const s = await setup(models);
		try {
			await s.call("POST", "/greeting");
			expect(await s.call("POST", "/greeting/skip")).toEqual({ state: "skipped" });
			expect(await s.call("POST", "/greeting")).toEqual({ state: "skipped" });
			const doc = await s.harness.snapshot(Greeting, context);
			await until(async () => {
				const task = await s.harness.getTask(doc!.turn as TaskId, context);
				return task?.state.status === "terminal";
			});
			expect(await s.call("GET", "/greeting")).toEqual({ state: "skipped" });
		} finally {
			await s.harness.close(context);
		}
	});

	it("passes its fault point inside the commit that greets", async () => {
		const points: string[] = [];
		const s = await setup(undefined, (point) => points.push(point));
		try {
			await s.call("POST", "/greeting");
			expect(points).toEqual(["greeting"]);
			await s.call("POST", "/greeting");
			expect(points).toEqual(["greeting"]);
		} finally {
			await s.harness.close(context);
		}
	});
});

/**
 * A daemon on a faux model and the host box; `gate` holds the box's bring-up until released; with `failFirst`, the
 * first input is answered with a refused key, the rest with a message.
 */
/** A daemon on faux; `failing` makes every request fail with the provider's words `said`, and keeps its log. */
async function daemon(gate?: Promise<void>, failFirst = false, failing?: { said: string; log: string[] }) {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: FAUX_MODEL }));
	const web = join(home, "web");
	await mkdir(web, { recursive: true });
	await writeFile(join(web, "index.html"), "<!doctype html><title>banda</title>");
	/** The inputs the model was asked to answer: one per turn, whatever its tools add. */
	const inputs: string[] = [];
	/** Each input's request as the provider got it: its messages, and the tools it offered. */
	const requests: Request[] = [];
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	faux.setResponses(
		Array.from({ length: 50 }, () => (request: { messages: readonly { role: string; content: unknown }[] }) => {
			const last = [...request.messages].reverse().find((message) => message.role !== "system");
			if (last?.role !== "user") return fauxAssistantMessage("done");
			inputs.push(typeof last.content === "string" ? last.content : JSON.stringify(last.content));
			requests.push({ messages: request.messages, tools: toolsOf(request.messages) });
			if (failing !== undefined) return fauxAssistantMessage("", { stopReason: "error", errorMessage: failing.said });
			if (failFirst && inputs.length === 1)
				return fauxAssistantMessage("", { stopReason: "error", errorMessage: "401 invalid x-api-key" });
			return fauxAssistantMessage([fauxToolCall("message_user", { text: `re: ${last.content}` })], {
				stopReason: "toolUse",
			});
		}),
	);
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
	const started = await startDaemon({ home, port: 0, models, log: (line) => failing?.log.push(line), box: held, web });
	const token = (await readDaemonFile(home))!.token!;
	const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${started.port}/api${path}`, {
			...init,
			headers: { authorization: `Bearer ${token}`, ...init.headers },
		});
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	return { home, api, inputs, requests, close: () => started.close() };
}

type Request = { readonly messages: readonly { role: string; content: unknown }[]; readonly tools: readonly string[] };

/** The tools a request offers: each system message's additions and removals, replayed in order. */
function toolsOf(messages: readonly { role: string }[]): string[] {
	const tools = new Set<string>();
	for (const message of messages) {
		if (message.role !== "system") continue;
		for (const tool of (message as { toolsAdded?: { name: string }[] }).toolsAdded ?? []) tools.add(tool.name);
		for (const tool of (message as { toolsRemoved?: { name: string }[] }).toolsRemoved ?? []) tools.delete(tool.name);
	}
	return [...tools];
}

/**
 * The owner's rule for the greeting (DESIGN.md "The app"): the greeting's request and the owner's next turn in that
 * chat share their prefix: the same system prompt, byte for byte, the same tools, and the next request only adds
 * messages after the first's; the greeting's input is the owner's words alone.
 */
function expectSharedPrefix(greeting: Request, next: Request) {
	const system = (request: Request) => JSON.stringify(request.messages.filter((m) => m.role === "system"));
	expect(system(next)).toBe(system(greeting));
	expect(next.tools).toEqual(greeting.tools);
	expect(greeting.tools.length).toBeGreaterThan(5);
	expect(JSON.stringify(next.messages.slice(0, greeting.messages.length))).toBe(JSON.stringify(greeting.messages));
	expect(next.messages.length).toBeGreaterThan(greeting.messages.length);
	const input = [...greeting.messages].reverse().find((m) => m.role === "user");
	expect(input?.content).toBe(GREETING_TEXT);
}

describe("the greeting through the daemon", () => {
	for (const held of [false, true]) {
		it(`shares its prefix with the owner's next turn: same prompt, same tools, the input the owner's words${held ? ", the computer held" : ""}`, async () => {
			let release = () => {};
			const gate = held
				? new Promise<void>((resolve) => {
						release = resolve;
					})
				: undefined;
			const d = await daemon(gate);
			try {
				await d.api<GreetingView>("/greeting", { method: "POST" });
				await until(() => d.requests.length >= 1);
				release();
				await until(async () => (await d.api<GreetingView>("/greeting")).state === "answered");
				await d.api("/messages", {
					method: "POST",
					body: JSON.stringify({ id: randomUUID(), thread: "main", text: "hi there" }),
				});
				await until(() => d.requests.length >= 2);
				expectSharedPrefix(d.requests[0]!, d.requests[1]!);
			} finally {
				release();
				await d.close();
			}
		});
	}

	it("greets before the agents' computer is up: a workspace never made holds no memory to wait for", async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const d = await daemon(gate);
		try {
			expect(await d.api<GreetingView>("/greeting", { method: "POST" })).toEqual({ state: "running" });
			// the model was asked while the computer's bring-up is still held
			await until(() => d.inputs.length > 0);
			await until(async () => (await d.api<GreetingView>("/greeting")).state === "answered");
		} finally {
			release();
			await d.close();
		}
	});

	it("keeps the credential whatever the greeting did, and the chat opens on the lead's message", async () => {
		const d = await daemon();
		const store = new FileCredentialStore(d.home);
		await store.modify("anthropic", async () => ({ type: "api_key", key: "sk-ant-not-a-real-key" }));
		try {
			await d.api<GreetingView>("/greeting", { method: "POST" });
			await until(async () => (await d.api<GreetingView>("/greeting")).state === "answered");
			expect(await store.list()).toEqual([{ providerId: "anthropic", type: "api_key" }]);
			const rows = await d.api<{ chat: number; main?: true; excerpt?: string; by?: string }[]>("/chats");
			const main = rows.find((row) => row.main);
			expect(main).toMatchObject({ excerpt: `re: ${GREETING_TEXT}`, by: "agent" });
			// the greeting's input is nobody's words: the chat shows the lead's message and nothing before it
			const page = await d.api<{ items: { role: string }[] }>(`/chats/${main!.chat}/items`);
			expect(page.items[0]?.role).toBe("assistant");
			expect(page.items.some((item) => item.role === "user")).toBe(false);
		} finally {
			await d.close();
		}
	});

	it("a turn the model fails says so in banda's words, and what the provider said is the log's, scrubbed", async () => {
		const key = "sk-ant-not-a-real-key";
		const said = `No more faux responses queued (x-api-key ${key})`;
		const log: string[] = [];
		const d = await daemon(undefined, false, { said, log });
		await new FileCredentialStore(d.home).modify("anthropic", async () => ({ type: "api_key", key }));
		try {
			// the greeting, the first minute's turn
			await d.api<GreetingView>("/greeting", { method: "POST" });
			const failed = await until(async () => {
				const state = await d.api<GreetingView>("/greeting");
				return state.state === "failed" ? state : undefined;
			});
			expect(failed).toMatchObject({ state: "failed", why: MODEL_WORDS.failed });
			// any later turn: its answer's error, as the chat draws it, is the same words
			await d.api<GreetingView>("/greeting/skip", { method: "POST" });
			const posted = await d.api<{ chat: number }>("/messages", {
				method: "POST",
				body: JSON.stringify({ id: randomUUID(), thread: `agent:${LEAD}`, text: "hi" }),
			});
			const items = await until(async () => {
				const page = await d.api<{ items: { role: string; text?: string; error?: unknown }[] }>(
					`/chats/${posted.chat}/items`,
				);
				return page.items.some((item) => item.role === "assistant" && item.error !== undefined)
					? page.items
					: undefined;
			});
			expect(items.find((item) => item.role === "assistant" && item.error !== undefined)?.error).toBe(
				MODEL_WORDS.failed,
			);
			expect(JSON.stringify({ failed, items })).not.toContain("No more faux");
			// the log has what the provider said, its credential hidden
			const lines = await until(async () => {
				const found = log.filter((line) => line.includes("No more faux responses queued"));
				return found.length >= 2 ? found : undefined;
			});
			expect(lines.join("\n")).toContain("[a credential, hidden]");
			expect(log.join("\n")).not.toContain(key);
		} finally {
			await d.close();
		}
	});

	it("a greeting's failure is the first-run screen's: the chat draws nothing of it, after a retry or a skip", async () => {
		type Items = { items: { role: string; error?: string }[] };
		const retried = await daemon(undefined, true);
		try {
			await retried.api<GreetingView>("/greeting", { method: "POST" });
			await until(async () => (await retried.api<GreetingView>("/greeting")).state === "failed");
			await retried.api<GreetingView>("/greeting", { method: "POST" });
			await until(async () => (await retried.api<GreetingView>("/greeting")).state === "answered");
			const chat = (await retried.api<{ chat: number; main?: true }[]>("/chats")).find((row) => row.main)!.chat;
			const page = await retried.api<Items>(`/chats/${chat}/items`);
			// the failed try's errored answer draws nothing: the chat opens on the lead's message, and its run after it
			expect(page.items[0]?.role).toBe("assistant");
			// (a tool item's `error` is a boolean of its own; an answer's is the words it failed with)
			expect(page.items.filter((item) => item.role === "assistant" && item.error !== undefined)).toEqual([]);
		} finally {
			await retried.close();
		}
		const skipped = await daemon(undefined, true);
		try {
			await skipped.api<GreetingView>("/greeting", { method: "POST" });
			await until(async () => (await skipped.api<GreetingView>("/greeting")).state === "failed");
			expect(await skipped.api<GreetingView>("/greeting/skip", { method: "POST" })).toEqual({ state: "skipped" });
			const chat = (await skipped.api<{ chat: number; main?: true }[]>("/chats")).find((row) => row.main)!.chat;
			expect((await skipped.api<Items>(`/chats/${chat}/items`)).items).toEqual([]);
		} finally {
			await skipped.close();
		}
	});

	it("answers each state over HTTP, and a key the owner posts twice starts one greeting", async () => {
		const d = await daemon();
		try {
			expect(await d.api<GreetingView>("/greeting")).toEqual({ state: "none" });
			const [a, b] = await Promise.all([
				d.api<GreetingView>("/greeting", { method: "POST" }),
				d.api<GreetingView>("/greeting", { method: "POST" }),
			]);
			expect([a, b]).toEqual([{ state: "running" }, { state: "running" }]);
			await until(async () => (await d.api<GreetingView>("/greeting")).state === "answered");
			expect(d.inputs).toEqual([GREETING_TEXT]);
		} finally {
			await d.close();
		}
	});
});
