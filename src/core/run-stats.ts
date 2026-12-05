/**
 * A run's stats (DESIGN.md "Messages": a run is what a chat does since its last input), one small record written once,
 * in the commit that ends the task that ran it (a Turn, or a group member's turn), so a read of them walks no entries. Numbers and names only: no message text. Why:
 * the ledgers say where the spend goes; these say what it bought, so an agent asked to cut its cost can tell a routine
 * that runs all day and speaks once, a tool whose results fatten its context, or a first request that reads no cache.
 */
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { type ConversationId, defineDoc, type EntryId, type EntryRecord, type Tx } from "@earendil-works/pi-durable";
import { isInputKind } from "./inputs.ts";
import { ASK_USER, isMessageTool } from "./toolsets.ts";
import type { UsageNumbers } from "./usage.ts";

/**
 * How a run ended, by what it showed: `said` when it called a speaking tool other than `ask_user` (`message_user`,
 * `message_group`, which speaks to its group's room rather than the owner, `react`, `publish`, `connect`,
 * `propose_avatar`), whether or not the send went through; `asked` when it called `ask_user`, even if it said
 * something too; `silent` when it showed nothing (its words were its notes, which nobody sees); `failed` when its
 * Turn failed, whatever it showed before.
 */
export const OUTCOMES = ["said", "asked", "silent", "failed"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** What a run's requests say, tallied over its entries. */
export type RunTally = {
	/** Model requests, the aborted and failed among them. */
	readonly requests: number;
	/** Prompt tokens (input, cache read and cache write) of the first and the last request: how the context grew. */
	readonly promptFirst: number;
	readonly promptLast: number;
	/** Whether the first request read no cache; unset when it reported no usage. */
	readonly coldStart?: boolean;
	readonly toolCalls: number;
	/** UTF-8 bytes of the tool results' text, as the model read them. */
	readonly toolResultBytes: number;
	readonly usage: UsageNumbers;
	/** The requests' durations summed, from the ones the provider stream timed. */
	readonly requestMs?: number;
	/** `provider/modelId` of most of its requests. */
	readonly model?: string;
	readonly said: boolean;
	readonly asked: boolean;
	/** When its input entered the chat. */
	readonly startedAt?: number;
};

export type RunStat = Omit<RunTally, "said" | "asked" | "model" | "startedAt"> & {
	readonly agent: string;
	/** The chat it speaks in: a routine's run's is its agent's chat, not the run's own conversation. */
	readonly chat: number;
	readonly routine?: string;
	/** The group whose room it answers in, when the chat is a member's seat there. */
	readonly group?: number;
	readonly model: string;
	readonly outcome: Outcome;
	/** When its input entered the chat, and when its Turn ended. */
	readonly startedAt: number;
	readonly endedAt: number;
	/** `endedAt - startedAt`: the wall clock, so an `asked` run's includes its wait for the owner; `requestMs` does not. */
	readonly durationMs: number;
};

/**
 * A conversation's runs' stats, by the task that ran each: a Turn's id, or a group member's turn's (its nudged run
 * `<id>:1`). Written once per run, in the commit that ends that task.
 */
export const RunStats = defineDoc<{ runs: { [turn: string]: RunStat } }>({
	kind: "banda.run-stats",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ runs: {} }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});

const prompt = (usage: AssistantMessage["usage"]) => usage.input + usage.cacheRead + usage.cacheWrite;

/**
 * Whether an input's submission placed `entry`: it is of a kind inputs place (`inputs.ts`) and the model reads it as
 * the user's. The line of a routine's run that spoke in a chat has a wake's kind and no message; what a run sent, a
 * summary and the daemon's other words are the user's and of no input's kind.
 */
export const placedInput = (entry: Pick<EntryRecord, "kind" | "model">): boolean =>
	isInputKind(entry.kind) && (entry.model?.some((message) => message.role === "user") ?? false);

/**
 * Tally chat `chat`'s run that began at entry `from`, read oldest first up to `to` (its answer) when given, else to
 * the chat's end, and never as far as the next input placed in the chat (`placedInput`): the owner steering in, a
 * follow-up placed beside this one, a group's input, whoever submitted it and whatever the feed draws it as. That
 * entry begins another run, so a request is counted in one run only, and the same in every replay. Reads only.
 */
export async function tallyRun(
	tx: Pick<Tx, "scanEntries">,
	chat: number,
	from: EntryId,
	to: EntryId | undefined,
): Promise<RunTally> {
	const usage: UsageNumbers = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimatedUsd: 0 };
	const models = new Map<string, number>();
	let requests = 0;
	let promptFirst = 0;
	let promptLast = 0;
	let coldStart: boolean | undefined;
	let toolCalls = 0;
	let toolResultBytes = 0;
	let requestMs: number | undefined;
	let said = false;
	let asked = false;
	let startedAt: number | undefined;
	const query = {
		conversationId: chat as ConversationId,
		minEntryId: from,
		...(to === undefined ? {} : { maxEntryId: to }),
		order: "ascending" as const,
	};
	let cursor: Parameters<Tx["scanEntries"]>[2];
	let done = false;
	do {
		const page = await tx.scanEntries(query, 200, cursor);
		for (const entry of page.items) {
			// a fork's scan includes what it inherited
			if (entry.conversationId !== (chat as ConversationId)) continue;
			if (entry.id !== from && placedInput(entry)) {
				done = true;
				break;
			}
			for (const message of entry.model ?? []) {
				if (message.role === "user") {
					if (entry.id === from) startedAt = message.timestamp;
					continue;
				}
				if (message.role === "toolResult") {
					for (const part of message.content)
						if (part.type === "text") toolResultBytes += Buffer.byteLength(part.text, "utf8");
					continue;
				}
				if (message.role !== "assistant") continue;
				requests++;
				const reported = message.usage !== undefined && prompt(message.usage) + message.usage.output > 0;
				if (requests === 1) {
					promptFirst = reported ? prompt(message.usage) : 0;
					coldStart = reported ? message.usage.cacheRead === 0 : undefined;
				}
				promptLast = reported ? prompt(message.usage) : 0;
				if (message.usage !== undefined) {
					usage.input += message.usage.input;
					usage.output += message.usage.output;
					usage.cacheRead += message.usage.cacheRead;
					usage.cacheWrite += message.usage.cacheWrite;
					usage.estimatedUsd += message.usage.cost?.total ?? 0;
				}
				if (typeof message.durationMs === "number") requestMs = (requestMs ?? 0) + message.durationMs;
				const model = `${message.provider}/${message.model}`;
				models.set(model, (models.get(model) ?? 0) + 1);
				for (const block of message.content) {
					if (block.type !== "toolCall") continue;
					toolCalls++;
					if (block.name === ASK_USER) asked = true;
					else if (isMessageTool(block.name)) said = true;
				}
			}
		}
		cursor = page.next;
	} while (!done && cursor !== undefined);
	const model = [...models].sort((a, b) => b[1] - a[1])[0]?.[0];
	return {
		requests,
		promptFirst,
		promptLast,
		...(coldStart === undefined ? {} : { coldStart }),
		toolCalls,
		toolResultBytes,
		usage,
		...(requestMs === undefined ? {} : { requestMs }),
		...(model === undefined ? {} : { model }),
		said,
		asked,
		...(startedAt === undefined ? {} : { startedAt }),
	};
}

/** The outcome of a run tallied as `tally`, which `failed` or not. */
export const outcomeOf = (tally: Pick<RunTally, "said" | "asked">, failed: boolean): Outcome =>
	failed ? "failed" : tally.asked ? "asked" : tally.said ? "said" : "silent";

/**
 * The stats of the run of `chat` that began at entry `from` and ended at `to` (unset when it never answered), as
 * `key`'s in the chat's `RunStats`: tallied now and written to `stats`, the chat's draft, which the caller took before
 * its transaction wrote. `model` is the one configured, said when the run made no request.
 */
export async function recordRun(
	tx: Pick<Tx, "scanEntries">,
	stats: { runs: { [key: string]: RunStat } },
	run: Pick<RunStat, "agent" | "chat" | "routine" | "group"> & {
		readonly key: string;
		readonly conversation: number;
		readonly from: EntryId;
		readonly to: EntryId | undefined;
		readonly failed: boolean;
		readonly now: number;
		readonly model: string;
	},
): Promise<void> {
	const { said, asked, model, startedAt, ...tally } = await tallyRun(tx, run.conversation, run.from, run.to);
	const began = startedAt ?? run.now;
	stats.runs[run.key] = {
		...tally,
		agent: run.agent,
		chat: run.chat,
		...(run.routine === undefined ? {} : { routine: run.routine }),
		...(run.group === undefined ? {} : { group: run.group }),
		model: model ?? run.model,
		outcome: outcomeOf({ said, asked }, run.failed),
		startedAt: began,
		endedAt: run.now,
		durationMs: Math.max(0, run.now - began),
	};
}
