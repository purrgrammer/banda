/** Status (DESIGN.md "Flows"), derived from the task graph and the tasks' own inputs: nothing records it. */

import type { Context } from "@earendil-works/chord/context";
import type { Harness, TaskGraphNode, TaskId, Tx } from "@earendil-works/pi-durable";
import { LEAD } from "./agents.ts";

import type { Origin } from "./gateway.ts";
import { Groups } from "./groups.ts";
import { asksWaiting, Harnesses, type HarnessSession } from "./harness.ts";
import { agentOfChat } from "./permissions.ts";
import { RoutineRuns } from "./routines.ts";
import { context } from "./store.ts";
import { Routes } from "./turn.ts";
import { type Ask, WAIT, type WaitInput } from "./wait.ts";

export type State = "running" | "waiting" | "idle";

export type ChatStatus = {
	readonly origin: Origin;
	readonly chat: number;
	/** The agent it runs. */
	readonly agent: string;
	readonly state: State;
	/**
	 * What waits on the owner in it: its open Waits (a routine's approvals shown here among them) and its coding
	 * sessions' asks, each counted once.
	 */
	readonly asks: number;
	/** Inputs whose run has not settled yet. */
	readonly unanswered: number;
};

/** An open Wait, as whoever may answer it sees it. */
export type OpenWait = {
	/** The ask's id: what answers it. */
	readonly key: string;
	readonly chat: number;
	/** A routine approval's visible parent; `chat` still owns the Wait and its task scope. */
	readonly displayChat?: number;
	readonly ask: Ask;
	readonly deadline: number;
	/** The tool call that opened it. */
	readonly call?: string;
};

/** A task that cannot run, and why: no registered definition takes it, or the restart limit ended it (`cutOff`). */
export type Parked = {
	readonly task: number;
	readonly kind: string;
	readonly chat: number;
	/** A routine's run's task: the chat the run speaks in, whose row says it is stuck; `chat` is the run's own. */
	readonly displayChat?: number;
	readonly reason: string;
};

export type Status = {
	readonly chats: readonly ChatStatus[];
	readonly waits: readonly OpenWait[];
	/**
	 * How many asks wait on the owner, by the conversation whose row shows them (an agent's chat, or a member's chat in a
	 * group): open Waits, and coding sessions' asks, a routine's run's shown in its chat as its approvals are.
	 */
	readonly asks: { readonly [chat: number]: number };
	/** Tasks that cannot run because no registered definition takes them, which is a bug in the daemon. */
	readonly parked: readonly Parked[];
};

/**
 * `waiting`: a live Wait, and no other work in the chat but the tasks waiting on it; `running`: other work;
 * `idle`: nothing but background tasks (Turns sending, asks being sent).
 */
export function stateOf(nodes: readonly TaskGraphNode[], chat: number): State {
	const live = nodes.filter((node) => Number(node.conversationId) === chat && !node.background);
	const waits = live.filter((node) => node.kind === WAIT);
	if (waits.length === 0) return live.length > 0 ? "running" : "idle";
	const byId = new Map(live.map((node) => [Number(node.id), node]));
	const waitingOnOne = new Set<number>();
	for (const wait of waits) {
		for (let owner = wait.owner; owner !== undefined; owner = byId.get(Number(owner))?.owner)
			waitingOnOne.add(Number(owner));
	}
	return live.every((node) => node.kind === WAIT || waitingOnOne.has(Number(node.id))) ? "waiting" : "running";
}

async function nodes(harness: Harness, ctx: Context): Promise<TaskGraphNode[]> {
	const graph = await harness.watchTaskGraph(ctx);
	try {
		return Object.values(graph.value.tasks);
	} finally {
		await graph.stop();
	}
}

/**
 * The chat whose row shows what conversation `chat` asks the owner, when `chat` is a routine's run: the chat the run
 * speaks in, while that chat and the run are its agent's and neither is a group's. Undefined for any other conversation.
 */
export async function runShownIn(tx: Tx, chat: number): Promise<number | undefined> {
	const run = (await tx.doc(RoutineRuns)).runs[chat];
	if (run === undefined) return undefined;
	const routes = (await tx.doc(Routes)).chats;
	const groups = (await tx.doc(Groups)).byExecution;
	return routes[run.chat]?.agent === run.agent &&
		routes[chat] === undefined &&
		groups[chat] === undefined &&
		groups[run.chat] === undefined &&
		(await agentOfChat(tx, chat)) === run.agent
		? run.chat
		: undefined;
}

/**
 * The chat that shows a coding session, to every reader (a row's count, a chat's cards, the notification's words): the
 * chat its routine's run speaks in when a run started it, else the conversation it started in.
 */
export const sessionShownIn = async (tx: Tx, session: Pick<HarnessSession, "chat">): Promise<number> =>
	(await runShownIn(tx, session.chat)) ?? session.chat;

/** Open Waits, oldest first; a chat filter includes its routines' approvals without changing their ownership. */
export async function openWaits(
	harness: Harness,
	chat?: number,
	ctx: Context = context,
	live?: readonly TaskGraphNode[],
): Promise<OpenWait[]> {
	const waits = (live ?? (await nodes(harness, ctx))).filter(
		(node) => node.kind === WAIT && node.state.status !== "completing",
	);
	if (waits.length === 0) return [];
	const open = await Promise.all(
		waits.map(async (node) => {
			const input = (await harness.getTask(node.id as TaskId, ctx))?.input as WaitInput | undefined;
			return input === undefined
				? []
				: [
						{
							key: input.key,
							chat: Number(node.conversationId),
							ask: input.ask,
							deadline: input.deadline,
							...(input.call === undefined ? {} : { call: input.call }),
							id: Number(node.id),
						},
					];
		}),
	);
	const shown = await harness.commit(async (tx) => {
		const shown: (OpenWait & { id: number })[] = [];
		for (const wait of open.flat()) {
			const displayChat = wait.ask.type === "approval" ? await runShownIn(tx, wait.chat) : undefined;
			shown.push({ ...wait, ...(displayChat === undefined ? {} : { displayChat }) });
		}
		return shown;
	}, ctx);
	return shown
		.filter((wait) => chat === undefined || wait.chat === chat || wait.displayChat === chat)
		.sort((a, b) => a.id - b.id)
		.map(({ id: _, ...wait }) => wait);
}

/**
 * The chat a routine's run speaks in, for each of `apart`'s conversations that is a run's: a run's conversation is its
 * own, apart from that chat, so the chat's own tasks say nothing of it. A run counts for its chat while that chat is
 * its agent's.
 */
async function runChats(
	harness: Harness,
	apart: readonly number[],
	homes: { readonly [chat: string]: { readonly agent?: string } },
	ctx: Context,
): Promise<ReadonlyMap<number, number>> {
	const found = new Map<number, number>();
	// the runs are read only while something is live outside the chats: most pushes of the shell find nothing there
	if (apart.length === 0) return found;
	const runs = (await harness.snapshot(RoutineRuns, ctx))?.runs ?? {};
	for (const chat of apart) {
		const run = runs[chat];
		const home = run === undefined ? undefined : homes[run.chat];
		if (run !== undefined && home !== undefined && (home.agent ?? LEAD) === run.agent) found.set(chat, run.chat);
	}
	return found;
}

/**
 * The asks that wait on the owner, by the conversation whose row shows them: each open Wait, and each ask of a coding
 * session still waiting. A session's task runs in the background, so its conversation's own tasks say nothing of its
 * asks: they are read from the sessions themselves.
 */
async function asksByRow(
	harness: Harness,
	waits: readonly OpenWait[],
	ctx: Context,
): Promise<{ [chat: number]: number }> {
	const asks: { [chat: number]: number } = {};
	const add = (chat: number, n: number) => {
		asks[chat] = (asks[chat] ?? 0) + n;
	};
	for (const wait of waits) add(wait.displayChat ?? wait.chat, 1);
	const asking = Object.values((await harness.snapshot(Harnesses, ctx))?.sessions ?? {}).filter(
		(session) => asksWaiting(session).length > 0,
	);
	if (asking.length > 0)
		await harness.commit(async (tx) => {
			for (const session of asking) add(await sessionShownIn(tx, session), asksWaiting(session).length);
		}, ctx);
	return asks;
}

export async function status(harness: Harness, ctx: Context = context): Promise<Status> {
	const live = await nodes(harness, ctx);
	const waits = await openWaits(harness, undefined, ctx, live);
	const homes = (await harness.snapshot(Routes, ctx))?.chats ?? {};
	// a parked task is no work: nothing will run it, and the row of the chat it belongs to says it is stuck instead
	const working = live.filter((node) => node.blocked === undefined);
	const blocked = live.filter((node) => node.blocked !== undefined);
	const apart = [
		...new Set([...working.filter((node) => !node.background), ...blocked].map((node) => Number(node.conversationId))),
	].filter((chat) => homes[chat] === undefined);
	const runs = await runChats(harness, apart, homes, ctx);
	// a run that waits on the owner is not at work
	const routines = new Set([...runs].flatMap(([run, chat]) => (stateOf(working, run) === "running" ? [chat] : [])));
	const asks = await asksByRow(harness, waits, ctx);
	const chats: ChatStatus[] = Object.entries(homes).map(([id, { origin, agent }]) => {
		const chat = Number(id);
		const own = stateOf(working, chat);
		const open = asks[chat] ?? 0;
		// a chat with nothing of its own going says what waits on the owner here (a routine's approval shown in this
		// chat, a coding session's ask), else what its agent's routines do
		const state = own !== "idle" ? own : open > 0 ? "waiting" : routines.has(chat) ? "running" : "idle";
		return {
			origin,
			chat,
			// a chat from before agents had files ran the lead
			agent: (agent as string | undefined) ?? LEAD,
			state,
			asks: open,
			unanswered: live.filter((node) => Number(node.conversationId) === chat && node.kind === "banda.turn").length,
		};
	});
	const parked = blocked.flatMap((node): Parked[] => {
		if (node.blocked === undefined) return [];
		const chat = Number(node.conversationId);
		const shown = runs.get(chat);
		return [
			{
				task: Number(node.id),
				kind: node.kind,
				chat,
				...(shown === undefined ? {} : { displayChat: shown }),
				reason: node.blocked,
			},
		];
	});
	return { chats, waits, asks, parked };
}

/**
 * The tasks the restart limit ended: cut off by crashes `settings.restartLimit` times in a row, pi-durable ends a task
 * with a failure whose detail is `{ reason: "restart_limit" }` instead of running it again. Read from the stored
 * terminal records, so it holds whichever process ended them. A scan of every ended task: for checks, not a live view.
 */
export async function cutOff(harness: Harness, ctx: Context = context): Promise<Parked[]> {
	return harness.commit(async (tx) => {
		const found: Parked[] = [];
		let cursor: Parameters<Tx["scanTasks"]>[2];
		do {
			const page = await tx.scanTasks({ status: "terminal" }, 100, cursor);
			for (const task of page.items) {
				const outcome = task.state.status === "terminal" ? task.state.outcome : undefined;
				const detail = outcome?.error?.detail;
				if (
					typeof detail === "object" &&
					detail !== null &&
					!Array.isArray(detail) &&
					detail.reason === "restart_limit"
				)
					found.push({
						task: Number(task.id),
						kind: task.kind,
						chat: Number(task.conversationId),
						reason: "restart_limit",
					});
			}
			cursor = page.next;
		} while (cursor !== undefined);
		return found;
	}, ctx);
}

/** The work that will not finish: tasks that cannot run (`parked`) and those the restart limit ended (`cutOff`). */
export async function stuck(harness: Harness, ctx: Context = context): Promise<Parked[]> {
	return [...(await status(harness, ctx)).parked, ...(await cutOff(harness, ctx))];
}
