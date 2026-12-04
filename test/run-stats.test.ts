/**
 * `RunStats`: a run's stats, written once in the commit that ends its Turn, through the real core on the faux provider:
 * a run that called tools and spoke, one that stayed silent, one that asked, one that failed, one restarted in the
 * middle, and a routine's run, which `read_usage` then sums by outcome.
 */
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@earendil-works/pi-ai";
import {
	type ConversationId,
	createRegistry,
	defineExtension,
	defineTool,
	type Harness,
	type SetTimer,
	type TaskId,
	type Tx,
	UsageDoc,
} from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { Accepted, LEAD, shaOf } from "../src/core/agents.ts";
import { OWNER } from "../src/core/gateway.ts";
import { RoutineRuns, Routines, routinePath } from "../src/core/routines.ts";
import { type RunStat, RunStats } from "../src/core/run-stats.ts";
import { openWaits } from "../src/core/status.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineCore, type TurnResult } from "../src/core/turn.ts";
import { usageBreakdown } from "../src/core/usage.ts";
import { blobStore, FakeGateway, tempHome, until } from "./helpers.ts";

type Mode = "tools" | "silent" | "ask" | "fail" | "hang" | "work";
type Faux = { messages: readonly { role: string; toolName?: string; content?: unknown }[] };

const textOf = (content: unknown): string =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content.map((part) => (part?.type === "text" ? part.text : "")).join("")
			: "";

const COUNT = "count";
/** Where the owner speaks to the lead: its one chat, where its routines wake too. */
const OWNER_ORIGIN = { gateway: "fake", peer: OWNER, thread: `agent:${LEAD}` };
const COUNTED = "x".repeat(1000);

function setup() {
	const gateway = new FakeGateway();
	const faux = fauxProvider({ provider: "faux", models: [{ id: "one" }] });
	const models = createModels();
	models.setProvider(faux.provider);
	const state: { mode: Mode; hold: Promise<void>; held: () => void; hangs: number; after: "late" | "call" } = {
		mode: "tools",
		hold: Promise.resolve(),
		held: () => {},
		hangs: 0,
		after: "late",
	};
	const held = async (signal: AbortSignal | undefined) => {
		// held until released, or until the daemon dies under it
		state.held();
		await Promise.race([
			state.hold,
			new Promise<void>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true })),
		]);
	};
	faux.setResponses(
		Array.from({ length: 50 }, () => async (ctx: Faux, options?: { signal?: AbortSignal }) => {
			const last = ctx.messages.at(-1);
			if (state.mode === "work") {
				// the owner's `work` is a run at work: it counts, its second request is held, then it ends in notes
				// (`after: late`) or counts again (`call`); a routine's wake meanwhile tells the owner at once
				const owners = /work/.test(textOf(ctx.messages.find((message) => message.role === "user")?.content));
				if (last?.role !== "toolResult")
					return owners
						? fauxAssistantMessage([fauxToolCall(COUNT, {})], { stopReason: "toolUse" })
						: fauxAssistantMessage([fauxToolCall("message_user", { text: "Tea time." })], { stopReason: "toolUse" });
				if (last.toolName !== COUNT || !owners || state.hangs++ > 0) return fauxAssistantMessage("done");
				await held(options?.signal);
				return state.after === "call"
					? fauxAssistantMessage([fauxToolCall(COUNT, {})], { stopReason: "toolUse" })
					: fauxAssistantMessage("late");
			}
			if (last?.role === "toolResult") {
				if (last.toolName === COUNT && state.mode === "tools")
					return fauxAssistantMessage([fauxToolCall("message_user", { text: "Counted." })], { stopReason: "toolUse" });
				return fauxAssistantMessage("done");
			}
			switch (state.mode) {
				case "tools":
					return fauxAssistantMessage([fauxToolCall(COUNT, {})], { stopReason: "toolUse" });
				case "silent":
					return fauxAssistantMessage("nothing to say");
				case "ask":
					return fauxAssistantMessage([fauxToolCall("ask_user", { question: "Which?" })], { stopReason: "toolUse" });
				case "fail":
					return fauxAssistantMessage("", { stopReason: "error", errorMessage: "overloaded" });
				case "hang": {
					await held(options?.signal);
					return fauxAssistantMessage("late");
				}
			}
		}) as never,
	);
	const clock = { now: new Date(2026, 10, 2, 9, 0).getTime() };
	const core = defineCore({
		blobs: blobStore(),
		gateway: () => gateway,
		model: () => ({ provider: "faux", modelId: "one" }),
		retryDelay: () => 5,
		now: () => clock.now,
		agentOrigin: (agent) => ({ gateway: "fake", peer: OWNER, thread: `agent:${agent}` }),
	});
	const setTimer: SetTimer = (callback, delay, { background }) => {
		const timer = setTimeout(callback, Math.max(0, Math.min(delay, 5)));
		if (background) timer.unref();
		return () => clearTimeout(timer);
	};
	const open = async (home: string) => {
		const registry = createRegistry();
		registry.install(core.extension);
		registry.install(
			defineExtension({
				name: "test.count",
				tools: [
					defineTool({
						name: COUNT,
						description: "count",
						parameters: Type.Object({}),
						replay: "safe",
						execute: async () => ({ output: [{ type: "text", text: COUNTED }] }),
					}),
				],
			}),
		);
		const harness = await openStore(home, {
			models,
			registry,
			now: () => clock.now,
			setTimer,
			settings: { retry: { maxRetries: 0 } },
		});
		harness.resume();
		return harness;
	};
	let n = 0;
	const say = async (harness: Harness, text: string) => {
		const got = await core.receive(harness, { id: `m${++n}`, origin: OWNER_ORIGIN, text });
		if (!("turn" in got)) throw new Error(JSON.stringify(got));
		return { turn: got.turn as TaskId<TurnResult>, chat: got.chat };
	};
	return { gateway, core, open, state, clock, say };
}

const statsOf = async (harness: Harness, chat: number) =>
	(await harness.snapshot(RunStats, chat as ConversationId, context))?.runs ?? {};

/** The chat's entries' model messages, oldest first. */
async function messagesOf(harness: Harness, chat: number) {
	return harness.commit(async (tx) => {
		const found: NonNullable<Awaited<ReturnType<Tx["scanEntries"]>>["items"][number]["model"]>[number][] = [];
		let cursor: Parameters<Tx["scanEntries"]>[2];
		do {
			const page = await tx.scanEntries({ conversationId: chat as ConversationId, order: "ascending" }, 100, cursor);
			for (const entry of page.items) found.push(...(entry.model ?? []));
			cursor = page.next;
		} while (cursor !== undefined);
		return found;
	}, context);
}

describe("a run's stats, written once when it ends", () => {
	it("a run that called a tool and spoke: its requests, tool calls and bytes, its growth, and `said`", async () => {
		const s = setup();
		const harness = await s.open(await tempHome());
		try {
			const { turn, chat } = await s.say(harness, "count");
			await harness.waitForTask(turn, context);
			const runs = await statsOf(harness, chat);
			expect(Object.keys(runs)).toEqual([String(turn)]);
			const run = runs[turn] as RunStat;
			const messages = await messagesOf(harness, chat);
			const results = messages.filter((message) => message.role === "toolResult");
			const bytes = results.reduce(
				(sum, message) =>
					sum +
					message.content.reduce((n, part) => n + (part.type === "text" ? Buffer.byteLength(part.text, "utf8") : 0), 0),
				0,
			);
			expect(bytes).toBeGreaterThanOrEqual(1000);
			expect(run).toMatchObject({
				agent: LEAD,
				chat,
				model: "faux/one",
				outcome: "said",
				requests: 3,
				toolCalls: 2,
				toolResultBytes: bytes,
				coldStart: true,
				startedAt: s.clock.now,
				endedAt: s.clock.now,
				durationMs: 0,
			});
			expect(run.routine).toBeUndefined();
			// the first and the last request's prompt (the faux provider's token estimate says nothing of growth)
			expect(run.promptFirst).toBeGreaterThan(0);
			expect(run.promptLast).toBeGreaterThan(0);
			// what the run spent is what its chat's ledger holds
			const ledger = (await harness.snapshot(UsageDoc, chat as ConversationId, context))?.models["faux/one"];
			expect(run.usage).toEqual({
				input: ledger?.input,
				output: ledger?.output,
				cacheRead: ledger?.cacheRead,
				cacheWrite: ledger?.cacheWrite,
				estimatedUsd: ledger?.cost.total,
			});
			// pi-ai times each response it streamed
			expect(run.requestMs).toBeGreaterThanOrEqual(0);
			// no text of any message
			expect(JSON.stringify(run)).not.toMatch(/Counted|count|xxx/);
		} finally {
			await harness.close(context);
		}
	});

	it("a run whose words were its notes alone is `silent`; one that asked is `asked`; one that failed, `failed`", async () => {
		const s = setup();
		const harness = await s.open(await tempHome());
		try {
			s.state.mode = "silent";
			const quiet = await s.say(harness, "think");
			await harness.waitForTask(quiet.turn, context);
			expect((await statsOf(harness, quiet.chat))[quiet.turn]).toMatchObject({
				outcome: "silent",
				requests: 1,
				toolCalls: 0,
				toolResultBytes: 0,
			});
			// the nudge the silent run earned is a run of its own: it ends before the next test step
			await until(
				async () =>
					(await openWaits(harness)).length === 0 && Object.keys(await statsOf(harness, quiet.chat)).length >= 2,
			);

			s.state.mode = "ask";
			const asking = await s.say(harness, "pick");
			const [wait] = await until(async () => {
				const waits = await openWaits(harness);
				return waits.length > 0 ? waits : undefined;
			});
			await until(() => s.gateway.sent.find((sent) => sent.out.ask?.key === wait?.key));
			s.state.mode = "silent";
			expect(await s.core.receive(harness, { id: "a1", origin: OWNER_ORIGIN, text: "blue" })).toEqual({
				answered: expect.any(Number),
				chat: asking.chat,
			});
			await harness.waitForTask(asking.turn, context);
			expect((await statsOf(harness, asking.chat))[asking.turn]).toMatchObject({
				outcome: "asked",
				requests: 2,
				toolCalls: 1,
			});

			s.state.mode = "fail";
			const failing = await s.say(harness, "break");
			const { outcome } = (await harness.waitForTask(failing.turn, context)).state;
			expect(outcome).toMatchObject({ status: "completed", result: { failed: expect.stringContaining("overloaded") } });
			const failed = (await statsOf(harness, failing.chat))[failing.turn];
			expect(failed).toMatchObject({ outcome: "failed", toolCalls: 0 });
			expect(failed?.requests).toBeGreaterThanOrEqual(1);
		} finally {
			await harness.close(context);
		}
	});

	it("a run interrupted by a restart has one record when it ends, counting every request it made", async () => {
		const s = setup();
		const home = await tempHome();
		let harness = await s.open(home);
		try {
			s.state.mode = "hang";
			const first = new Promise<void>((resolve) => {
				s.state.held = resolve;
			});
			let release = () => {};
			s.state.hold = new Promise((resolve) => {
				release = resolve;
			});
			const { turn, chat } = await s.say(harness, "wait");
			await first;
			// the daemon dies with the request in flight: no stats yet
			await harness.close(context);
			expect(await statsOf(await s.open(home).then((h) => (harness = h)), chat)).toEqual({});
			s.state.mode = "silent";
			release();
			await harness.waitForTask(turn, context);
			const runs = await statsOf(harness, chat);
			expect(Object.keys(runs)).toEqual([String(turn)]);
			expect(runs[turn]).toMatchObject({ outcome: "silent" });
			// the request cut short is one of the run's, with the one that answered
			const requests = (await messagesOf(harness, chat)).filter((message) => message.role === "assistant").length;
			expect(runs[turn]?.requests).toBe(requests);
			expect(requests).toBeGreaterThanOrEqual(1);
		} finally {
			await harness.close(context);
		}
	});

	const requestsIn = async (harness: Harness, chat: number) =>
		(await messagesOf(harness, chat)).filter((message) => message.role === "assistant").length;
	/** Hold the working run's second request; resolves once it is in flight, with what lets it go. */
	const holding = (s: ReturnType<typeof setup>) => {
		let release = () => {};
		s.state.hold = new Promise((resolve) => {
			release = resolve;
		});
		const inFlight = new Promise<void>((resolve) => {
			s.state.held = resolve;
		});
		return { inFlight, release: () => release() };
	};

	it("the owner steers into a run at work: each request is one run's, the steered run's from its input on", async () => {
		const s = setup();
		s.state.mode = "work";
		s.state.after = "call";
		const harness = await s.open(await tempHome());
		try {
			const hold = holding(s);
			const first = await s.say(harness, "work");
			await hold.inFlight;
			const second = await s.say(harness, "work more");
			expect(second.chat).toBe(first.chat);
			hold.release();
			await harness.waitForTask(first.turn, context);
			await harness.waitForTask(second.turn, context);
			const runs = await statsOf(harness, first.chat);
			// both Turns end at the one answer: the first run's tally stops where the second's input landed
			expect(runs[first.turn]).toMatchObject({ requests: 2, toolCalls: 2 });
			expect(runs[second.turn]).toMatchObject({ requests: 2, toolCalls: 1 });
			expect(Object.keys(runs)).toHaveLength(2);
			expect(await requestsIn(harness, first.chat)).toBe(4);
		} finally {
			await harness.close(context);
		}
	});

	it("a routine's run that speaks into a chat at work ends nothing there: the chat's run keeps its later requests", async () => {
		const s = setup();
		s.state.mode = "work";
		const harness = await s.open(await tempHome());
		try {
			const text = "---\ndescription: Tea\ncron: 0 16 * * *\n---\nSay tea.\n";
			await harness.commit(async (tx) => {
				(await tx.doc(Accepted)).files[routinePath({ name: "tea" })] = { sha: shaOf(text), text, at: s.clock.now };
				(await tx.doc(Routines)).routines.tea = { path: "routines/tea.md", since: s.clock.now };
			}, context);
			await s.core.reconcile(harness);
			const hold = holding(s);
			const working = await s.say(harness, "work");
			await hold.inFlight;
			// the routine runs apart and speaks: its line and its words are drawn in the chat, between the chat's requests
			expect(await s.core.runRoutine(harness, "tea", "k1")).toBe("ran");
			await until(async () => {
				const runs = (await harness.snapshot(Routines, context))?.routines.tea?.runs ?? [];
				return runs.length > 0 && runs.every((run) => run.ended !== undefined) ? runs : undefined;
			});
			const [conversation, ran] = Object.entries((await harness.snapshot(RoutineRuns, context))?.runs ?? {})[0] ?? [];
			expect(ran?.line).toBeDefined();
			hold.release();
			await harness.waitForTask(working.turn, context);
			const run = (await statsOf(harness, working.chat))[working.turn];
			expect(await requestsIn(harness, working.chat)).toBe(2);
			expect(run).toMatchObject({ requests: 2, toolCalls: 1, outcome: "silent" });
			expect(Object.values(await statsOf(harness, Number(conversation)))).toMatchObject([
				{ requests: 2, outcome: "said", routine: "tea" },
			]);
		} finally {
			await harness.close(context);
		}
	});

	it("two follow-ups placed at once, one drawn as nothing, share an answer: each request is one of their runs'", async () => {
		const s = setup();
		s.state.mode = "work";
		const harness = await s.open(await tempHome());
		try {
			const hold = holding(s);
			const working = await s.say(harness, "work");
			await hold.inFlight;
			// another agent's message and a harness's end, queued behind the run at work and placed together once it ends
			const [agents, ended] = await harness.commit(async (tx) => {
				const agents = await s.core.followUp(tx, working.chat, {
					key: "agent:1",
					text: "Another agent sent you a message.",
					entry: { kind: "banda.agent-message", data: { from: "mara", text: "hi", at: 1 } },
				});
				const ended = await s.core.followUp(tx, working.chat, {
					key: "harness:1",
					text: "Your coding session ended.",
					entry: { kind: "banda.harness-ended", data: { task: 1 } },
				});
				return [agents, ended];
			}, context);
			hold.release();
			for (const turn of [working.turn, agents, ended]) await harness.waitForTask(turn as TaskId<TurnResult>, context);
			// the harness's end was placed together with the nudge the working run earned; the nudge's Turn ends last
			const turns = await harness.commit(async (tx) => {
				const page = await tx.scanTasks({ kind: "banda.turn", conversationId: working.chat as ConversationId }, 100);
				return page.items.map((task) => Number(task.id));
			}, context);
			expect(turns.length).toBeGreaterThan(3);
			const runs = await until(async () => {
				const stats = await statsOf(harness, working.chat);
				return Object.keys(stats).length === turns.length ? stats : undefined;
			});
			// the run at work kept its two requests; the agent's message got a run of its own
			expect(runs[working.turn]).toMatchObject({ requests: 2 });
			expect(runs[agents]).toMatchObject({ requests: 2 });
			// placed together with the nudge, the harness's end got no request of its own: the answer to both is the nudge's
			expect(runs[ended]).toMatchObject({ requests: 0, outcome: "silent" });
			const nudge = turns.find((turn) => ![Number(working.turn), agents, ended].includes(turn));
			expect(runs[nudge ?? -1]?.requests).toBeGreaterThanOrEqual(1);
			const counted = Object.values(runs).reduce((sum, run) => sum + run.requests, 0);
			expect(counted).toBe(await requestsIn(harness, working.chat));
		} finally {
			await harness.close(context);
		}
	});

	it("a routine's run names its routine and the chat it speaks in, and `read_usage` sums runs by outcome", async () => {
		const s = setup();
		const harness = await s.open(await tempHome());
		try {
			// the lead's chat exists first: the owner spoke in it, and that run spoke back
			const spoke = await s.say(harness, "count");
			await harness.waitForTask(spoke.turn, context);
			const text = "---\ndescription: Tea\ncron: 0 16 * * *\n---\nSay tea.\n";
			await harness.commit(async (tx) => {
				(await tx.doc(Accepted)).files[routinePath({ name: "tea" })] = { sha: shaOf(text), text, at: s.clock.now };
				(await tx.doc(Routines)).routines.tea = { path: "routines/tea.md", since: s.clock.now };
			}, context);
			await s.core.reconcile(harness);
			s.state.mode = "silent";
			s.clock.now += 60_000;
			expect(await s.core.runRoutine(harness, "tea", "k1")).toBe("ran");
			await until(async () => {
				const runs = (await harness.snapshot(Routines, context))?.routines.tea?.runs ?? [];
				return runs.length > 0 && runs.every((run) => run.ended !== undefined) ? runs : undefined;
			});
			const [conversation, ran] = Object.entries((await harness.snapshot(RoutineRuns, context))?.runs ?? {})[0] ?? [];
			expect(ran?.chat).toBe(spoke.chat);
			const stats = Object.values(await statsOf(harness, Number(conversation)));
			expect(stats).toHaveLength(1);
			expect(stats[0]).toMatchObject({ agent: LEAD, chat: spoke.chat, routine: "tea", outcome: "silent", requests: 1 });
			expect(stats[0]?.startedAt).toBe(s.clock.now);

			const outcomes = await usageBreakdown(harness, context, { agent: LEAD, by: "outcome" });
			expect(outcomes.rows.map(({ id, runs, requests }) => [id, runs, requests])).toEqual([
				["said", 1, 3],
				["silent", 1, 1],
			]);
			expect(outcomes.total.requests).toBe(4);
			expect(outcomes.total.input).toBeGreaterThan(0);
			// the routine's run began a minute later: the window cuts by when a run began
			const later = await usageBreakdown(harness, context, { agent: LEAD, by: "outcome", since: s.clock.now });
			expect(later.rows.map(({ id, runs }) => [id, runs])).toEqual([["silent", 1]]);
			expect(outcomes.recorded).toEqual({ runs: 2, requests: 4 });
			// all-time by anything else sums ledgers, which know no requests: what the runs recorded is said apart
			const chats = await usageBreakdown(harness, context, { agent: LEAD, by: "chat" });
			expect(chats.total).not.toHaveProperty("requests");
			expect(chats.rows.map(({ id, requests }) => [id, requests])).toEqual([[`chat ${spoke.chat}`, undefined]]);
			expect(chats.recorded).toEqual({ runs: 2, requests: 4 });
			// another agent sees none of these
			expect((await usageBreakdown(harness, context, { agent: "mara", by: "outcome" })).rows).toEqual([]);
		} finally {
			await harness.close(context);
		}
	});
});
