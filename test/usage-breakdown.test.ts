/** `usageBreakdown`: what `read_usage` answers, over a window and by model, chat, routine, day and outcome. */
import { randomUUID } from "node:crypto";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import {
	type ConversationId,
	createRegistry,
	type Harness,
	type TaskId,
	type Tx,
	UsageDoc,
} from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import { AgentChats, LEAD } from "../src/core/agents.ts";
import { agentMainThread, OWNER } from "../src/core/gateway.ts";
import { Groups } from "../src/core/groups.ts";
import { RoutineRuns, Routines } from "../src/core/routines.ts";
import { type Outcome, type RunStat, RunStats } from "../src/core/run-stats.ts";
import { hostZone } from "../src/core/schedule.ts";
import { context, openStore } from "../src/core/store.ts";
import { SystemUsage } from "../src/core/system-usage.ts";
import { READ_USAGE } from "../src/core/toolsets.ts";
import { defineCore, Routes, type TurnResult } from "../src/core/turn.ts";
import { BANDA, NO_ROUTINE, USAGE_DAYS, usageBreakdown, usageExtension } from "../src/core/usage.ts";
import { blobStore, FakeGateway, tempHome } from "./helpers.ts";

const DAY = 86_400_000;
const D1 = Date.UTC(2026, 10, 1, 12);
const D2 = D1 + DAY;
const D3 = D2 + DAY;

const usage = (input: number, cacheRead: number, cost: number) => ({
	input,
	output: 5,
	cacheRead,
	cacheWrite: 0,
	totalTokens: input + cacheRead + 5,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
});

type Request = readonly [at: number, model: string, cost: number];

/** A run's stats as its Turn wrote them: `requests` requests begun at `at`, spending `cost`, ending as `outcome`. */
const ran = (
	agent: string,
	chat: number,
	at: number,
	outcome: Outcome,
	requests: number,
	cost: number,
	routine?: string,
): RunStat => ({
	agent,
	chat,
	...(routine === undefined ? {} : { routine }),
	model: "openai/gpt",
	outcome,
	startedAt: at,
	endedAt: at + 1000,
	durationMs: 1000,
	requests,
	promptFirst: 10,
	promptLast: 40,
	coldStart: true,
	toolCalls: requests - 1,
	toolResultBytes: 100 * (requests - 1),
	usage: { input: 10, output: 5, cacheRead: 30, cacheWrite: 0, estimatedUsd: cost },
});

/**
 * A band of two: the lead with its main chat (1 a day, on two models), a side chat, a seat in a group and two runs of
 * routine `rtea`, one ended; `mara` with her main chat and her seat in the same group. Each conversation's ledger is
 * the sum of its entries, plus one compaction in the lead's main chat that no entry records. The runs that ended wrote
 * their stats: two in the lead's main chat (said, then silent), the ended routine run (failed), mara's one (asked).
 */
async function band(harness: Harness) {
	return harness.commit(async (tx) => {
		const agents = await tx.doc(AgentChats);
		const routes = await tx.doc(Routes);
		const groups = await tx.doc(Groups);
		const runs = await tx.doc(RoutineRuns);
		const chat = async (agent: string | undefined, requests: readonly Request[]) => {
			const { id } = await tx.createConversation({ ownership: { kind: "ownerless" } });
			if (agent !== undefined) agents.chats[Number(id)] = agent;
			const ledger = (await tx.doc(UsageDoc, id)).models;
			for (const [at, model, cost] of requests) {
				const [provider = "", modelId = ""] = model.split("/");
				const spent = usage(10, 30, cost);
				await tx.appendEntry(id, {
					kind: "test.reply",
					model: [{ ...fauxAssistantMessage("ok"), provider, model: modelId, timestamp: at, usage: spent }],
				});
				const sum = ledger[model];
				if (sum === undefined) ledger[model] = structuredClone(spent);
				else {
					sum.input += spent.input;
					sum.output += spent.output;
					sum.cacheRead += spent.cacheRead;
					sum.cost.total += spent.cost.total;
				}
			}
			return Number(id);
		};
		const main = await chat(LEAD, [
			[D1, "anthropic/claude", 1],
			[D2, "anthropic@work/claude", 2],
			[D3, "openai/gpt", 4],
		]);
		routes.chats[main] = { origin: { gateway: "web", peer: OWNER, thread: agentMainThread(LEAD) }, agent: LEAD };
		const ledger = (await tx.doc(UsageDoc, main as ConversationId)).models["openai/gpt"];
		if (ledger !== undefined) ledger.cost.total += 100;
		const side = await chat(LEAD, [[D2, "openai/gpt", 8]]);
		routes.chats[side] = { origin: { gateway: "web", peer: OWNER, thread: "t1" }, agent: LEAD };
		const maras = await chat("mara", [[D2, "openai/gpt", 16]]);
		routes.chats[maras] = { origin: { gateway: "web", peer: OWNER, thread: agentMainThread("mara") }, agent: "mara" };
		const seat = await chat(LEAD, [[D3, "openai/gpt", 32]]);
		const maraSeat = await chat("mara", [[D3, "openai/gpt", 64]]);
		const room = await chat(undefined, []);
		groups.groups[room] = {
			name: "Trip",
			at: D1,
			members: [LEAD, "mara"],
			executions: { [LEAD]: { chat: seat }, mara: { chat: maraSeat } },
		};
		groups.byExecution[seat] = { room, agent: LEAD };
		groups.byExecution[maraSeat] = { room, agent: "mara" };
		(await tx.doc(Routines)).routines.rtea = { path: "routines/tea.md" };
		// a run leaves its agent's chats when its turn ends; the one still going is in both
		const ended = await chat(undefined, [[D1, "openai/gpt", 128]]);
		const going = await chat(LEAD, [
			[D3, "openai/gpt", 256],
			[D3 + 1, "openai/gpt", 256],
		]);
		for (const [run, due] of [
			[ended, D1],
			[going, D3],
		] as const)
			runs.runs[run] = { agent: LEAD, routine: "rtea", chat: main, wake: { routine: "rtea", due, description: "Tea" } };
		(await tx.doc(SystemUsage)).systems["inference.face"] = {
			"openai/gpt": { requests: 1, unreported: 0, usage: usage(10, 0, 1024) },
		};
		(await tx.doc(RunStats, main as ConversationId)).runs = {
			11: ran(LEAD, main, D1, "said", 2, 1),
			12: ran(LEAD, main, D2, "silent", 1, 2),
		};
		(await tx.doc(RunStats, ended as ConversationId)).runs = { 13: ran(LEAD, main, D1, "failed", 1, 128, "rtea") };
		(await tx.doc(RunStats, maras as ConversationId)).runs = { 14: ran("mara", maras, D2, "asked", 1, 16) };
		return { main, side, maras, room };
	}, context);
}

async function withBand<T>(run: (harness: Harness, ids: Awaited<ReturnType<typeof band>>) => Promise<T>): Promise<T> {
	const harness = await openStore(await tempHome(), { models: createModels(), registry: createRegistry() });
	try {
		return await run(harness, await band(harness));
	} finally {
		await harness.close(context);
	}
}

const costs = (report: { rows: readonly { id: string; estimatedUsd: number }[] }) =>
	report.rows.map(({ id, estimatedUsd }) => [id, estimatedUsd]);

it("all-time by model is the ledgers: one agent's alone, or the band's with banda's own requests", () =>
	withBand(async (harness) => {
		const lead = await usageBreakdown(harness, context, { agent: LEAD });
		expect(lead.by).toBe("model");
		expect(lead.since).toBeUndefined();
		// the compaction's 100 is in the ledger; two accounts of one provider are one model
		expect(costs(lead)).toEqual([
			["openai/gpt", 4 + 100 + 8 + 32 + 128 + 512],
			["anthropic/claude", 3],
		]);
		// ledgers know no requests: none on the total or a row, and the runs that recorded their stats said apart
		expect(lead.total).toEqual({
			input: 80,
			output: 40,
			cacheRead: 240,
			cacheWrite: 0,
			estimatedUsd: 787,
			cacheReadRate: 0.75,
		});
		expect(lead.rows[0]?.requests).toBeUndefined();
		expect(lead.recorded).toEqual({ runs: 3, requests: 4 });
		expect((await usageBreakdown(harness, context, { agent: "mara" })).total.estimatedUsd).toBe(80);
		const all = await usageBreakdown(harness, context);
		expect(all.total.estimatedUsd).toBe(787 + 80 + 1024);
		expect(costs(all)[0]).toEqual(["openai/gpt", 784 + 80 + 1024]);
	}));

it("a window counts only the requests in it, from the entries, with how many they were", () =>
	withBand(async (harness) => {
		const day2 = await usageBreakdown(harness, context, { agent: LEAD, since: D2, until: D3 });
		expect(day2).toMatchObject({ by: "model", since: D2, until: D3 });
		expect(day2.rows).toEqual([
			{
				id: "openai/gpt",
				input: 10,
				output: 5,
				cacheRead: 30,
				cacheWrite: 0,
				estimatedUsd: 8,
				cacheReadRate: 0.75,
				requests: 1,
			},
			{
				id: "anthropic/claude",
				input: 10,
				output: 5,
				cacheRead: 30,
				cacheWrite: 0,
				estimatedUsd: 2,
				cacheReadRate: 0.75,
				requests: 1,
			},
		]);
		expect(day2.total).toMatchObject({ estimatedUsd: 10, requests: 2 });
		// `until` is not counted, `since` is; what has no entry (the compaction, banda's own) has no date
		const from3 = await usageBreakdown(harness, context, { since: D3 });
		expect(from3.total).toMatchObject({ estimatedUsd: 4 + 32 + 64 + 512, requests: 5 });
		const before2 = await usageBreakdown(harness, context, { agent: LEAD, until: D2 });
		expect(before2.total).toMatchObject({ estimatedUsd: 1 + 128, requests: 2 });
		expect((await usageBreakdown(harness, context, { agent: LEAD, since: D3 + DAY })).total).toEqual({
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			estimatedUsd: 0,
			cacheReadRate: null,
			requests: 0,
		});
	}));

it("by chat names the main chat and a group, numbers the rest, and counts a run under the chat it speaks in", () =>
	withBand(async (harness, { main, side, maras, room }) => {
		const lead = await usageBreakdown(harness, context, { agent: LEAD, by: "chat" });
		expect(lead.rows.map(({ id, name, agent, estimatedUsd }) => ({ id, name, agent, estimatedUsd }))).toEqual([
			{ id: `chat ${main}`, name: "main chat", agent: undefined, estimatedUsd: 7 + 100 + 128 + 512 },
			{ id: `group ${room}`, name: "Trip", agent: undefined, estimatedUsd: 32 },
			{ id: `chat ${side}`, name: undefined, agent: undefined, estimatedUsd: 8 },
		]);
		// a member sees its own work in the group, not the others'
		const mara = await usageBreakdown(harness, context, { agent: "mara", by: "chat" });
		expect(costs(mara)).toEqual([
			[`group ${room}`, 64],
			[`chat ${maras}`, 16],
		]);
		const all = await usageBreakdown(harness, context, { by: "chat" });
		expect(all.rows.map(({ id, agent, estimatedUsd }) => [id, agent, estimatedUsd])).toEqual([
			[BANDA, undefined, 1024],
			[`chat ${main}`, LEAD, 747],
			[`group ${room}`, undefined, 96],
			[`chat ${maras}`, "mara", 16],
			[`chat ${side}`, LEAD, 8],
		]);
		// a home where some chats' runs recorded their stats and others' never did: no row and no total says a count
		// it does not know whole, least of all a zero; what was recorded is said apart, as partial
		for (const line of [all.total, ...all.rows]) expect(line).not.toHaveProperty("requests");
		expect(all.recorded).toEqual({ runs: 4, requests: 5 });
		const windowed = await usageBreakdown(harness, context, { by: "chat", since: D3 });
		expect(windowed.rows.map(({ id, estimatedUsd, requests }) => [id, estimatedUsd, requests])).toEqual([
			[`chat ${main}`, 516, 3],
			[`group ${room}`, 96, 2],
		]);
	}));

it("by routine sums a routine's runs under its name, and the rest apart", () =>
	withBand(async (harness) => {
		const lead = await usageBreakdown(harness, context, { agent: LEAD, by: "routine" });
		expect(
			lead.rows.map(({ id, name, runs, estimatedUsd, requests }) => ({ id, name, runs, estimatedUsd, requests })),
		).toEqual([
			{ id: "rtea", name: "tea", runs: 2, estimatedUsd: 640, requests: undefined },
			{ id: NO_ROUTINE, name: undefined, runs: undefined, estimatedUsd: 147, requests: undefined },
		]);
		expect(lead.recorded).toEqual({ runs: 3, requests: 4 });
		// a run due at `until` or after is not read; one whose routine is gone has its id and no name
		const first = await usageBreakdown(harness, context, { agent: LEAD, by: "routine", until: D2 });
		expect(first.rows.map(({ id, runs, requests, estimatedUsd }) => [id, runs, requests, estimatedUsd])).toEqual([
			["rtea", 1, 1, 128],
			[NO_ROUTINE, undefined, 1, 1],
		]);
		await harness.commit(async (tx) => {
			delete (await tx.doc(Routines)).routines.rtea;
		}, context);
		expect((await usageBreakdown(harness, context, { by: "routine" })).rows[1]).toEqual(
			expect.not.objectContaining({ name: expect.anything() }),
		);
		expect((await usageBreakdown(harness, context, { by: "routine" })).rows[1]?.id).toBe("rtea");
		expect(
			(await usageBreakdown(harness, context, { agent: "mara", by: "routine" })).rows.map((row) => row.id),
		).toEqual([NO_ROUTINE]);
	}));

it("by day cuts days in the zone asked, and reads the last days only unless told since when", () =>
	withBand(async (harness) => {
		const now = D3 + DAY;
		const days = await usageBreakdown(harness, context, { agent: LEAD, by: "day", now, zone: "UTC" });
		// from midnight, so the first day is whole
		expect(days.since).toBe(now - USAGE_DAYS * DAY - 12 * 3_600_000);
		expect(days.zone).toBe("UTC");
		expect(days.rows.map(({ id, estimatedUsd, requests }) => [id, estimatedUsd, requests])).toEqual([
			["2026-11-03", 4 + 32 + 512, 4],
			["2026-11-01", 1 + 128, 2],
			["2026-11-02", 2 + 8, 2],
		]);
		// noon UTC is the next day already in Kiritimati
		const far = await usageBreakdown(harness, context, { agent: "mara", by: "day", now, zone: "Pacific/Kiritimati" });
		expect(far.zone).toBe("Pacific/Kiritimati");
		expect(far.since).toBe(now - USAGE_DAYS * DAY - 2 * 3_600_000);
		expect(costs(far)).toEqual([
			["2026-11-04", 64],
			["2026-11-03", 16],
		]);
		const late = await usageBreakdown(harness, context, { by: "day", now: D3 + (USAGE_DAYS + 1) * DAY, zone: "UTC" });
		expect(late.rows).toEqual([]);
		const told = await usageBreakdown(harness, context, { by: "day", since: 0, now: D3 + 40 * DAY, zone: "UTC" });
		expect(told.rows).toHaveLength(3);
	}));

it("folds the rows past the limit into others, which with the rows is the total", () =>
	withBand(async (harness) => {
		const all = await usageBreakdown(harness, context, { by: "chat", limit: 2 });
		expect(all.rows.map((row) => row.id)).toHaveLength(2);
		expect(all.others).toMatchObject({
			rows: 3,
			estimatedUsd: 96 + 16 + 8,
			input: 40,
			cacheRead: 120,
			cacheReadRate: 0.75,
		});
		expect(all.others).not.toHaveProperty("requests");
		const sum = all.rows.reduce((cost, row) => cost + row.estimatedUsd, all.others?.estimatedUsd ?? 0);
		expect(sum).toBe(all.total.estimatedUsd);
		const windowed = await usageBreakdown(harness, context, { by: "day", since: 0, zone: "UTC", limit: 1 });
		expect(windowed.others).toMatchObject({ rows: 2, requests: 5 });
		expect((await usageBreakdown(harness, context, { by: "chat" })).others).toBeUndefined();
	}));

it("by outcome sums the runs that recorded their stats by how each ended, each agent's own, begun in the window", () =>
	withBand(async (harness) => {
		const lead = await usageBreakdown(harness, context, { agent: LEAD, by: "outcome" });
		expect(lead.by).toBe("outcome");
		expect(lead.rows.map(({ id, runs, requests, estimatedUsd }) => [id, runs, requests, estimatedUsd])).toEqual([
			["failed", 1, 1, 128],
			["silent", 1, 1, 2],
			["said", 1, 2, 1],
		]);
		// the runs' own numbers, not the ledgers': no compaction, no run still going
		expect(lead.total).toEqual({
			input: 30,
			output: 15,
			cacheRead: 90,
			cacheWrite: 0,
			estimatedUsd: 131,
			cacheReadRate: 0.75,
			requests: 4,
		});
		expect(costs(await usageBreakdown(harness, context, { agent: "mara", by: "outcome" }))).toEqual([["asked", 16]]);
		const band = await usageBreakdown(harness, context, { by: "outcome" });
		expect(costs(band)).toEqual([
			["failed", 128],
			["asked", 16],
			["silent", 2],
			["said", 1],
		]);
		// a window keeps the runs begun in it
		const second = await usageBreakdown(harness, context, { by: "outcome", since: D2, until: D3 });
		expect(second).toMatchObject({ since: D2, until: D3, total: { requests: 2 } });
		expect(costs(second)).toEqual([
			["asked", 16],
			["silent", 2],
		]);
		expect(second.recorded).toEqual({ runs: 2, requests: 2 });
		expect((await usageBreakdown(harness, context, { by: "outcome", since: D3 })).rows).toEqual([]);
		expect(lead.recorded).toEqual({ runs: 3, requests: 4 });
		// a windowed read by anything else counts its requests from the entries, whole: nothing is said apart
		expect(await usageBreakdown(harness, context, { by: "chat", since: D2 })).not.toHaveProperty("recorded");
	}));

it("by outcome on a home whose runs recorded no stats says so, rather than that nothing was spent", async () => {
	const harness = await openStore(await tempHome(), { models: createModels(), registry: createRegistry() });
	try {
		await harness.commit(async (tx) => {
			const { id } = await tx.createConversation({ ownership: { kind: "ownerless" } });
			(await tx.doc(AgentChats)).chats[Number(id)] = LEAD;
			(await tx.doc(UsageDoc, id)).models["openai/gpt"] = usage(10, 30, 1046);
		}, context);
		const outcomes = await usageBreakdown(harness, context, { by: "outcome" });
		expect(outcomes).toMatchObject({
			rows: [],
			total: { estimatedUsd: 0, requests: 0 },
			recorded: { runs: 0, requests: 0 },
		});
		const models = await usageBreakdown(harness, context);
		expect(models.total.estimatedUsd).toBe(1046);
		expect(models.total).not.toHaveProperty("requests");
		expect(models.recorded).toEqual({ runs: 0, requests: 0 });
		expect(usageExtension.tools?.find((one) => one.name === READ_USAGE)?.description).toMatch(
			/none\s+has recorded yet/,
		);
	} finally {
		await harness.close(context);
	}
});

it("the tool answers an agent its own, the lead the band when asked, and refuses what is not a date", () =>
	withBand(async (harness, { main, maras }) => {
		const tool = usageExtension.tools?.find((one) => one.name === READ_USAGE);
		const ask = async (chat: number, args: Record<string, unknown>) => {
			const api = {
				conversationId: chat,
				snapshot: harness.snapshot.bind(harness),
				commit: harness.commit.bind(harness),
			};
			const result = await tool?.execute(args as never, api as never, context);
			const text = result?.output?.map((part) => (part.type === "text" ? part.text : "")).join("") ?? "";
			return { error: (result as { isError?: boolean }).isError === true, text };
		};
		const own = await ask(maras, { by: "chat" });
		expect(own.error).toBe(false);
		expect(JSON.parse(own.text)).toMatchObject({ scope: "self", by: "chat", total: { estimatedUsd: 80 } });
		expect(await ask(maras, { scope: "band" })).toEqual({
			error: true,
			text: "Only the lead agent can read band-wide usage.",
		});
		const whole = JSON.parse((await ask(main, { scope: "band" })).text);
		expect(whole).toMatchObject({ scope: "band", by: "model", total: { estimatedUsd: 787 + 80 + 1024 } });
		const outcomes = JSON.parse((await ask(main, { scope: "band", by: "outcome" })).text);
		expect(outcomes).toMatchObject({ by: "outcome", total: { requests: 5 }, recorded: { runs: 4, requests: 5 } });
		expect(outcomes.rows.map((row: { id: string }) => row.id)).toEqual(["failed", "asked", "silent", "said"]);
		expect(whole.zone).toBeUndefined();
		const week = JSON.parse((await ask(main, { since: "2026-11-02", until: "2026-11-03T12:00:00Z", by: "day" })).text);
		expect(week).toMatchObject({
			since: "2026-11-02T00:00:00.000Z",
			until: "2026-11-03T12:00:00.000Z",
			zone: hostZone(),
			total: { estimatedUsd: 10, requests: 2 },
		});
		expect(await ask(main, { since: "last week" })).toEqual({ error: true, text: "`since` is not a date: last week" });
		expect((await ask(main, { since: "2026-11-03", until: "2026-11-02" })).error).toBe(true);
	}));

it("in a real turn the tool reads the requests its own chat recorded", async () => {
	const faux = fauxProvider({ provider: "faux", models: [{ id: "one" }] });
	const models = createModels();
	models.setProvider(faux.provider);
	const asked = { since: "2000-01-01", by: "chat" };
	faux.setResponses(
		Array.from({ length: 20 }, () => (ctx: { messages: readonly { role: string; toolName?: string }[] }) => {
			const last = ctx.messages.at(-1);
			if (last?.role === "user")
				return fauxAssistantMessage([fauxToolCall(READ_USAGE, asked)], { stopReason: "toolUse" });
			if (last?.role === "toolResult" && last.toolName === READ_USAGE)
				return fauxAssistantMessage([fauxToolCall("message_user", { text: "read" })], { stopReason: "toolUse" });
			return fauxAssistantMessage("done");
		}) as never,
	);
	const core = defineCore({
		blobs: blobStore(),
		gateway: () => new FakeGateway(),
		model: () => ({ provider: "faux", modelId: "one" }),
	});
	const registry = createRegistry();
	registry.install(core.extension);
	registry.install(usageExtension);
	const harness = await openStore(await tempHome(), { models, registry });
	try {
		harness.resume();
		const got = await core.receive(harness, {
			id: randomUUID(),
			origin: { gateway: "fake", peer: OWNER, thread: "a" },
			text: "what did I cost?",
		});
		if (!("turn" in got)) throw new Error(JSON.stringify(got));
		await harness.waitForTask(got.turn as TaskId<TurnResult>, context);
		const answers = await harness.commit(async (tx) => {
			const found: string[] = [];
			let cursor: Parameters<Tx["scanEntries"]>[2];
			do {
				const page = await tx.scanEntries(
					{ conversationId: got.chat as ConversationId, order: "ascending" },
					50,
					cursor,
				);
				for (const entry of page.items)
					for (const message of entry.model ?? [])
						if (message.role === "toolResult" && message.toolName === READ_USAGE)
							found.push(message.content.map((part) => (part.type === "text" ? part.text : "")).join(""));
				cursor = page.next;
			} while (cursor !== undefined);
			return found;
		}, context);
		expect(answers).toHaveLength(1);
		const answer = JSON.parse(answers[0] ?? "");
		// the request that made the call is the one recorded when the tool ran
		expect(answer).toMatchObject({
			scope: "self",
			by: "chat",
			since: "2000-01-01T00:00:00.000Z",
			total: { requests: 1 },
			rows: [{ id: `chat ${got.chat}`, requests: 1 }],
		});
		expect(answer.total.input + answer.total.output).toBeGreaterThan(0);
		// afterwards the ledger and the entries agree on what the whole turn spent
		const ledger = await usageBreakdown(harness, context, { by: "chat" });
		const entries = await usageBreakdown(harness, context, { by: "chat", since: 0 });
		expect(entries.total).toMatchObject({ ...ledger.total, requests: 3 });
	} finally {
		await harness.close(context);
	}
});
