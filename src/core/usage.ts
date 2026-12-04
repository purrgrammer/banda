/** Model usage from pi-durable's conversation ledgers and Banda's system ledger. */
import type { Context } from "@earendil-works/chord";
import { Type } from "@earendil-works/pi-ai";
import {
	type ConversationId,
	type DocumentReader,
	defineExtension,
	defineTool,
	type Session,
	UsageDoc,
} from "@earendil-works/pi-durable";
import { AgentChats, LEAD } from "./agents.ts";
import { chatRows } from "./cache-audit.ts";
import type { ConnectionCallRow } from "./connection-calls.ts";
import { mainAgentOf } from "./gateway.ts";
import { Groups } from "./groups.ts";
import { backendOf } from "./provider-accounts.ts";
import { type RoutineRun, RoutineRuns, Routines, routineOfPath } from "./routines.ts";
import { hostZone, localTime, parseAt } from "./schedule.ts";
import { SystemUsage } from "./system-usage.ts";
import { READ_USAGE } from "./toolsets.ts";
import { Routes } from "./turn.ts";

export type UsageNumbers = {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	estimatedUsd: number;
};

export type UsageTotals = UsageNumbers & { cacheReadRate: number | null };
export type UsageRow = UsageTotals & { id: string };

export type UsageReport = {
	total: UsageTotals;
	byAgent: UsageRow[];
	byProvider: UsageRow[];
	byModel: UsageRow[];
	system: UsageTotals;
};

/** What usage is broken down by: one of them a read. */
export const USAGE_BY = ["model", "chat", "routine", "day"] as const;
export type UsageBy = (typeof USAGE_BY)[number];

/** A row's numbers. `requests` only when the read counted them: over a window or by day, from each chat's entries. */
export type UsageLine = UsageTotals & { requests?: number };

/**
 * One row of a breakdown. `id` is the model (`provider/model`), the day (`2026-12-03`), the routine's id, or the chat
 * (`chat 12`, `group 7`); `name` what a chat or a routine is called, when it has a name; `agent` whose chat it is, in
 * a band-wide read; `runs` how many of a routine's runs it sums.
 */
export type UsageBreakdownRow = UsageLine & { id: string; name?: string; agent?: string; runs?: number };

export type UsageBreakdown = {
	by: UsageBy;
	/** The window read, when there is one: requests at `since` or after, and before `until`. */
	since?: number;
	until?: number;
	/** The time zone days are cut in, `by: day`. */
	zone?: string;
	total: UsageLine;
	/** Most costly first; past the limit, the rest are summed in `others`. */
	rows: UsageBreakdownRow[];
	others?: UsageLine & { rows: number };
};

export type UsageQuery = {
	/** Only this agent's conversations; without it the whole band, banda's own requests included when all-time. */
	agent?: string;
	by?: UsageBy;
	since?: number;
	until?: number;
	/** How many rows before the rest fold into `others`. */
	limit?: number;
	/** The clock and the zone days are cut in; the daemon's unless given. */
	now?: number;
	zone?: string;
};

/** The rows a breakdown gives before it folds the rest. */
export const USAGE_ROWS = 20;
/** How far back `by: day` reads when no `since` says, from midnight: a walk of every entry of every chat is not a default. */
export const USAGE_DAYS = 30;
/** The row of what no routine spent, in `by: routine`; and of banda's own requests, in `by: chat`. */
export const NO_ROUTINE = "not a routine";
export const BANDA = "banda";

const DAY = 86_400_000;

/** Midnight in `zone` on the day of `at`; when the clock skips it, `at` itself. */
const midnightBefore = (at: number, zone: string) => parseAt(`${localTime(at, zone).slice(0, 10)} 00:00`, zone) ?? at;

/** What Settings > Usage shows: the report, and every connection's calls (the read_usage tool answers the report alone). */
export type UsagePage = UsageReport & { connections: ConnectionCallRow[] };

const zero = (): UsageNumbers => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimatedUsd: 0 });

export function usageTotals(numbers: UsageNumbers): UsageTotals {
	const prompt = numbers.input + numbers.cacheRead + numbers.cacheWrite;
	return { ...numbers, cacheReadRate: prompt === 0 ? null : numbers.cacheRead / prompt };
}

function add(target: UsageNumbers, usage: UsageNumbers) {
	target.input += usage.input;
	target.output += usage.output;
	target.cacheRead += usage.cacheRead;
	target.cacheWrite += usage.cacheWrite;
	target.estimatedUsd += usage.estimatedUsd;
}

const hasUsage = (usage: UsageNumbers) =>
	usage.input + usage.output + usage.cacheRead + usage.cacheWrite + usage.estimatedUsd > 0;

function row(rows: Map<string, UsageNumbers>, id: string): UsageNumbers {
	const prior = rows.get(id);
	if (prior !== undefined) return prior;
	const initial = zero();
	rows.set(id, initial);
	return initial;
}

const sorted = (rows: Map<string, UsageNumbers>): UsageRow[] =>
	[...rows]
		.map(([id, numbers]) => ({ id, ...usageTotals(numbers) }))
		.sort((a, b) => b.estimatedUsd - a.estimatedUsd || a.id.localeCompare(b.id));

/** `provider/model` with the provider as its backend, so two accounts of one provider are one model. */
function modelOf(model: string): { provider: string; model: string } {
	const slash = model.indexOf("/");
	const provider = backendOf(slash < 0 ? model : model.slice(0, slash));
	return { provider, model: slash < 0 ? model : provider + model.slice(slash) };
}

/**
 * One thing spent: by an agent in a conversation, or by banda itself (neither). From a ledger it is a model's whole
 * sum there; from the entries, one request, with when it was made.
 */
type Spend = {
	readonly conversation?: number;
	readonly agent?: string;
	readonly model: string;
	readonly numbers: UsageNumbers;
	readonly at?: number;
};

type Reader = Pick<DocumentReader, "snapshot">;
type Runs = { readonly [run: string]: RoutineRun };

/** Every conversation an agent worked in: its chats, and each routine's run, which leaves them when its turn ends. */
async function conversations(reader: Reader, ctx: Context, agent: string | undefined, runs: Runs) {
	const all: { [chat: string]: string } = {};
	for (const [chat, run] of Object.entries(runs)) all[chat] = run.agent;
	Object.assign(all, (await reader.snapshot(AgentChats, ctx))?.chats ?? {});
	return Object.entries(all).filter(([, owner]) => agent === undefined || owner === agent);
}

/** All-time, from the ledgers: each conversation's `pi.usage`, and banda's own when no agent is asked for. */
async function ledgerSpends(reader: Reader, ctx: Context, agent: string | undefined, runs: Runs): Promise<Spend[]> {
	const spends: Spend[] = [];
	const numbers = (usage: Omit<UsageNumbers, "estimatedUsd"> & { cost: { total: number } }): UsageNumbers => ({
		input: usage.input,
		output: usage.output,
		cacheRead: usage.cacheRead,
		cacheWrite: usage.cacheWrite,
		estimatedUsd: usage.cost.total,
	});
	for (const [id, owner] of await conversations(reader, ctx, agent, runs)) {
		const doc = await reader.snapshot(UsageDoc, Number(id) as ConversationId, ctx);
		for (const [model, usage] of Object.entries(doc?.models ?? {}))
			spends.push({ conversation: Number(id), agent: owner, model, numbers: numbers(usage) });
	}
	if (agent === undefined) {
		const systems = (await reader.snapshot(SystemUsage, ctx))?.systems ?? {};
		for (const models of Object.values(systems))
			for (const [model, line] of Object.entries(models)) spends.push({ model, numbers: numbers(line.usage) });
	}
	return spends.filter((spend) => hasUsage(spend.numbers));
}

/**
 * Over a window, from the entries: each request a conversation recorded at `since` or after and before `until`, each
 * chat read newest first and no further back than `since`. What has no entry has no date, so it is left out: a
 * compaction's summary, and banda's own requests.
 */
async function entrySpends(
	store: Reader & Pick<Session, "commit">,
	ctx: Context,
	agent: string | undefined,
	runs: Runs,
	since: number,
	until: number,
): Promise<Spend[]> {
	// read lazily: the transcript imports most of core, and only a windowed read needs it
	const { itemOf } = await import("../server/transcript.ts");
	const spends: Spend[] = [];
	for (const [id, owner] of await conversations(store, ctx, agent, runs)) {
		// a run starts at its wake's due time at the earliest
		if ((runs[id]?.wake.due ?? Number.NEGATIVE_INFINITY) >= until) continue;
		for (const entry of await chatRows(store, Number(id) as ConversationId, itemOf, ctx, since)) {
			if (entry.type !== "request" || entry.usage === undefined || entry.at < since || entry.at >= until) continue;
			const { input, output, cacheRead, cacheWrite, cost } = entry.usage;
			const numbers = { input, output, cacheRead, cacheWrite, estimatedUsd: cost };
			if (hasUsage(numbers))
				spends.push({ conversation: Number(id), agent: owner, model: entry.model, numbers, at: entry.at });
		}
	}
	return spends;
}

/** The report Settings > Usage draws: all-time, by agent, provider and model, and banda's own requests apart. */
export async function readUsage(reader: Reader, ctx: Context, agent?: string): Promise<UsageReport> {
	const total = zero();
	const system = zero();
	const byAgent = new Map<string, UsageNumbers>();
	const byProvider = new Map<string, UsageNumbers>();
	const byModel = new Map<string, UsageNumbers>();
	const runs = (await reader.snapshot(RoutineRuns, ctx))?.runs ?? {};
	for (const spend of await ledgerSpends(reader, ctx, agent, runs)) {
		const { provider, model } = modelOf(spend.model);
		add(total, spend.numbers);
		add(row(byProvider, provider), spend.numbers);
		add(row(byModel, model), spend.numbers);
		add(spend.agent === undefined ? system : row(byAgent, spend.agent), spend.numbers);
	}
	return {
		total: usageTotals(total),
		byAgent: sorted(byAgent),
		byProvider: sorted(byProvider),
		byModel: sorted(byModel),
		system: usageTotals(system),
	};
}

type Named = Pick<UsageBreakdownRow, "id" | "name" | "agent"> & { readonly key: string };

/**
 * What a conversation is called as a chat's row: a group by its name, every member's work in it one row; an agent's
 * main chat `main chat`; any other chat by its number alone, as chats have no titles. A routine's run counts under the
 * chat it speaks in.
 */
async function chatNamer(reader: Reader, ctx: Context, runs: Runs, band: boolean) {
	const groups = await reader.snapshot(Groups, ctx);
	const routes = (await reader.snapshot(Routes, ctx))?.chats ?? {};
	return (spend: Spend): Named => {
		if (spend.conversation === undefined) return { key: BANDA, id: BANDA };
		const chat = runs[spend.conversation]?.chat ?? spend.conversation;
		const room = groups?.byExecution[chat]?.room;
		if (room !== undefined) {
			const name = groups?.groups[room]?.name;
			return { key: `group ${room}`, id: `group ${room}`, ...(name === undefined ? {} : { name }) };
		}
		const origin = routes[chat]?.origin;
		return {
			key: `chat ${chat}`,
			id: `chat ${chat}`,
			...(origin !== undefined && mainAgentOf(origin) !== undefined ? { name: "main chat" } : {}),
			...(band && spend.agent !== undefined ? { agent: spend.agent } : {}),
		};
	};
}

/**
 * A routine's row: its id, and the name its file gives it; once the file is gone, the id alone, as a wake's description
 * is prose.
 */
async function routineNamer(reader: Reader, ctx: Context, runs: Runs) {
	const routines = (await reader.snapshot(Routines, ctx))?.routines ?? {};
	return (spend: Spend): Named => {
		const run = spend.conversation === undefined ? undefined : runs[spend.conversation];
		if (run === undefined) return { key: "", id: NO_ROUTINE };
		const record = routines[run.routine];
		const name = record === undefined ? undefined : routineOfPath(record.path)?.name;
		return { key: `routine ${run.routine}`, id: run.routine, ...(name === undefined ? {} : { name }) };
	};
}

/**
 * Usage as one total and one breakdown (`by`), most costly row first, for the `read_usage` tool and any page that
 * shows the same. All-time it reads the ledgers; over a window (`since`, `until`) or by day it reads each chat's
 * entries back to `since`, which with no `since` is every entry of every chat, so `by: day` then reads the last
 * `USAGE_DAYS` days, from midnight in `zone` so its first day is a whole one.
 */
export async function usageBreakdown(
	store: Reader & Pick<Session, "commit">,
	ctx: Context,
	query: UsageQuery = {},
): Promise<UsageBreakdown> {
	const by = query.by ?? "model";
	const zone = query.zone ?? hostZone();
	const until = query.until;
	const since =
		query.since ??
		(by === "day" ? midnightBefore((until ?? query.now ?? Date.now()) - USAGE_DAYS * DAY, zone) : undefined);
	const windowed = since !== undefined || until !== undefined;
	const runs = (await store.snapshot(RoutineRuns, ctx))?.runs ?? {};
	const spends = windowed
		? await entrySpends(
				store,
				ctx,
				query.agent,
				runs,
				since ?? Number.NEGATIVE_INFINITY,
				until ?? Number.POSITIVE_INFINITY,
			)
		: await ledgerSpends(store, ctx, query.agent, runs);
	const named =
		by === "chat"
			? await chatNamer(store, ctx, runs, query.agent === undefined)
			: by === "routine"
				? await routineNamer(store, ctx, runs)
				: (spend: Spend): Named => {
						const id = by === "day" ? localTime(spend.at ?? 0, zone).slice(0, 10) : modelOf(spend.model).model;
						return { key: id, id };
					};

	type Sum = { numbers: UsageNumbers; requests: number };
	const line = ({ numbers, requests }: Sum): UsageLine => ({
		...usageTotals(numbers),
		...(windowed ? { requests } : {}),
	});
	const total: Sum = { numbers: zero(), requests: 0 };
	const found = new Map<string, Sum & { named: Named; runs: Set<number> }>();
	for (const spend of spends) {
		const { key, ...as } = named(spend);
		const sum = found.get(key) ?? { numbers: zero(), requests: 0, named: { key, ...as }, runs: new Set() };
		found.set(key, sum);
		for (const target of [total, sum]) {
			add(target.numbers, spend.numbers);
			target.requests++;
		}
		if (spend.conversation !== undefined && runs[spend.conversation] !== undefined) sum.runs.add(spend.conversation);
	}
	const rows = [...found.values()]
		.map(({ named: { key: _key, ...as }, runs: ran, ...sum }): UsageBreakdownRow & { sum: Sum } => ({
			...as,
			...(by === "routine" && ran.size > 0 ? { runs: ran.size } : {}),
			...line(sum),
			sum,
		}))
		.sort((a, b) => b.estimatedUsd - a.estimatedUsd || a.id.localeCompare(b.id));
	const limit = query.limit ?? USAGE_ROWS;
	const rest: Sum = { numbers: zero(), requests: 0 };
	for (const { sum } of rows.slice(limit)) {
		add(rest.numbers, sum.numbers);
		rest.requests += sum.requests;
	}
	return {
		by,
		...(since === undefined ? {} : { since }),
		...(until === undefined ? {} : { until }),
		...(by === "day" ? { zone } : {}),
		total: line(total),
		rows: rows.slice(0, limit).map(({ sum: _sum, ...shown }) => shown),
		...(rows.length > limit ? { others: { rows: rows.length - limit, ...line(rest) } } : {}),
	};
}

/** A date as the tool takes one; undefined when `Date.parse` reads none in it. */
function dateOf(text: string): number | undefined {
	const at = Date.parse(text);
	return Number.isNaN(at) ? undefined : at;
}

const refused = (text: string) => ({ output: [{ type: "text" as const, text }], isError: true });

export const usageExtension = defineExtension({
	name: "banda.usage",
	tools: [
		defineTool({
			name: READ_USAGE,
			description:
				"What your chats and your routines' runs cost: tokens, prompt cache read rate and estimated USD at recorded " +
				`model rates, as a total and rows by cost, the rest summed in \`others\` past ${USAGE_ROWS}. \`by\` is what a row is: ` +
				"`model` unless given, `chat`, `routine` or `day`. `since` and `until` take any date Date.parse reads and " +
				"count only the requests between them, without what compaction spent; with neither it is all-time, but " +
				`\`by: day\`, which then reads the last ${USAGE_DAYS} days. Days are cut in the daemon's time zone, \`zone\` in the ` +
				"answer. `scope: band` is the lead's alone: every agent's, and all-time Banda's own requests too.",
			parameters: Type.Object(
				{
					scope: Type.Optional(Type.Union([Type.Literal("self"), Type.Literal("band")])),
					by: Type.Optional(Type.Union(USAGE_BY.map((by) => Type.Literal(by)))),
					since: Type.Optional(Type.String({ description: "Count from here: `2026-12-01`." })),
					until: Type.Optional(Type.String({ description: "Count up to here, not including it." })),
				},
				{ additionalProperties: false },
			),
			replay: "safe",
			execute: async ({ scope, by, since, until }, api, ctx) => {
				const agent = (await api.snapshot(AgentChats, ctx))?.chats[Number(api.conversationId)];
				if (agent === undefined || (scope === "band" && agent !== LEAD))
					return refused("Only the lead agent can read band-wide usage.");
				const from = since === undefined ? undefined : dateOf(since);
				const to = until === undefined ? undefined : dateOf(until);
				if (since !== undefined && from === undefined) return refused(`\`since\` is not a date: ${since}`);
				if (until !== undefined && to === undefined) return refused(`\`until\` is not a date: ${until}`);
				if (from !== undefined && to !== undefined && from >= to) return refused("`since` is not before `until`.");
				const report = await usageBreakdown(api, ctx, {
					...(scope === "band" ? {} : { agent }),
					...(by === undefined ? {} : { by }),
					...(from === undefined ? {} : { since: from }),
					...(to === undefined ? {} : { until: to }),
				});
				const iso = (at: number | undefined) => (at === undefined ? undefined : new Date(at).toISOString());
				const answer = { scope: scope ?? "self", ...report, since: iso(report.since), until: iso(report.until) };
				return { output: [{ type: "text", text: JSON.stringify(answer) }] };
			},
		}),
	],
});
