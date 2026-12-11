/**
 * The lead's greeting (DESIGN.md "The app"): first run ends when the lead has answered the owner once, not when a
 * credential is saved. Once a provider is connected the app asks for it, and the daemon queues one turn into the
 * lead's chat with the daemon's words (`GREETING_TEXT`), as a routine's wake is queued: nobody's input, drawn as
 * nothing, so what the lead sends with `message_user` is the chat's first message. The real greeting is the check of
 * the credential: whatever fails it (a refused key, no network, a quota, a model that is not there) fails the turn,
 * whose words the app shows; the owner tries again, picks another provider, or enters without a greeting. A home whose
 * lead already talked with the owner never greets, and no agent made later does.
 *
 * `banda.greeting` is a bookkeeping doc (DESIGN.md "State"): which Turn greets, how many tries there were, the provider
 * the newest thinks with, and the owner's word to enter without one, none of which an entry or a task says.
 */
import type { Context } from "@earendil-works/chord/context";
import {
	type ConversationId,
	type Cursor,
	defineDoc,
	type EntryRecord,
	type Harness,
	type Page,
	type TaskId,
	type Tx,
} from "@earendil-works/pi-durable";
import { LEAD } from "./agent-id.ts";
import { DEFAULT_NAME } from "./choices.ts";
import { Companion, nameOf } from "./companion.ts";
import { inputKind } from "./inputs.ts";
import { context } from "./store.ts";
import { isMessageTool } from "./toolsets.ts";
import { rowOf, type TurnResult, unansweredText } from "./turn.ts";

/** The greeting's input: nobody's words, placed once per try. */
export const GREETING = inputKind("banda.greeting");

/** The owner's words for the turn, exactly. */
export const GREETING_TEXT =
	"This is your first message to your owner, who has just set banda up. Say who you are and what you can do for them with the tools you have.";

export type GreetingDoc = {
	/** The Turn of the newest try. */
	turn?: number;
	/** How many tries were started. */
	tries: number;
	/** The provider the newest try thinks with: a failure with another connected since is tried again by itself. */
	provider?: string;
	/** The owner entered without a greeting: cancelled while it ran, or after it failed. */
	skipped?: true;
};

export const Greeting = defineDoc<GreetingDoc>({
	kind: "banda.greeting",
	version: 1,
	scope: "session",
	initial: () => ({ tries: 0 }),
	// a few small fields, changed a few times in a home's life: each change a base
	checkpointWhen: () => true,
});

/**
 * The greeting as the app sees it: none yet; running; answered (the lead spoke to the owner: the greeting, or, in a
 * home from before greetings, any chat); failed, with the turn's words and the provider it tried; or skipped.
 */
export type GreetingState =
	| { readonly state: "none" }
	| { readonly state: "running" }
	| { readonly state: "answered" }
	| { readonly state: "failed"; readonly why: string; readonly provider?: string }
	| { readonly state: "skipped" };

/** What the greeting needs of the core (`turn.ts`): the lead's chat, made if it is not, and a turn queued into it. */
export type GreetingCore = {
	/** An agent's one chat as routed now, read in a transaction, or from the store as it stands. */
	readonly routedChat: (tx: Tx, name: string) => Promise<number | undefined>;
	readonly directChat: (harness: Harness, name: string, ctx?: Context) => Promise<number | undefined>;
	readonly agentChat: (tx: Tx, name: string) => Promise<number | undefined>;
	readonly followUp: (
		tx: Tx,
		chat: number,
		input: { key: string; text: string; entry: { kind: typeof GREETING; data: { tries: number } } },
	) => Promise<number>;
};

/** A task as either reader gives it: its input and state are all the greeting asks of it. */
type Task = Pick<NonNullable<Awaited<ReturnType<Harness["getTask"]>>>, "input" | "state">;

/** How the state is read, from a transaction or from the store as it stands. */
type Reads = {
	readonly greeting: GreetingDoc | undefined;
	/** The lead's chat as routed, undefined before it exists. */
	readonly chat: number | undefined;
	readonly task: (id: number) => Promise<Task | undefined>;
	/** A page of `chat`'s entries, newest first. */
	readonly entries: (chat: number, cursor: Cursor | undefined) => Promise<Page<EntryRecord, Cursor>>;
	readonly name: () => Promise<string>;
};

/** The words for a turn the owner stopped before it answered. */
const STOPPED = "it was stopped before it answered";

async function stateOf(reads: Reads): Promise<GreetingState> {
	const doc = reads.greeting;
	if (doc?.skipped === true) return { state: "skipped" };
	if (doc?.turn === undefined) {
		// a home from before greetings, or an owner who wrote first: the lead has talked with them already
		if (reads.chat !== undefined && (await reads.entries(reads.chat, undefined)).items.length > 0)
			return { state: "answered" };
		return { state: "none" };
	}
	const failed = (why: string): GreetingState => ({
		state: "failed",
		why,
		...(doc.provider === undefined ? {} : { provider: doc.provider }),
	});
	const task = await reads.task(doc.turn);
	if (task === undefined) return failed("the greeting's turn is gone");
	if (task.state.status !== "terminal") return { state: "running" };
	const { outcome } = task.state;
	if (outcome.status === "aborted") return failed(STOPPED);
	if (outcome.status === "failed") return failed(outcome.error.message);
	const result = outcome.result as TurnResult;
	if ("failed" in result) return failed(result.failed);
	if (result.ended === "stopped") return failed(STOPPED);
	// its run ended: whether it spoke to the owner is the chat's to say
	const chat = (task.input as { chat: number }).chat;
	return (await spokeIn(reads, chat, doc.tries))
		? { state: "answered" }
		: failed(unansweredText({ name: await reads.name() }));
}

/**
 * Whether the run of try `tries` spoke to the owner: newest first, from the chat's end to that try's input, an
 * assistant's speaking call that went through (as the nudge rule reads a chat, `unanswered.ts`).
 */
async function spokeIn(reads: Reads, chat: number, tries: number): Promise<boolean> {
	const through = new Map<string, boolean>();
	let cursor: Cursor | undefined;
	do {
		const page = await reads.entries(chat, cursor);
		for (const entry of page.items) {
			if (entry.kind === GREETING && (entry.data as { tries?: number } | undefined)?.tries === tries) return false;
			const row = rowOf(entry);
			if (row?.role === "tool") through.set(row.call, !row.error);
			if (row?.role === "assistant")
				for (const call of row.calls) if (isMessageTool(call.name) && through.get(call.id) === true) return true;
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return false;
}

const readsIn = (tx: Tx, doc: GreetingDoc, chat: number | undefined): Reads => ({
	greeting: doc,
	chat,
	task: (id) => tx.task(id as TaskId),
	entries: (id, cursor) => tx.scanEntries({ conversationId: id as ConversationId, order: "descending" }, 50, cursor),
	name: async () => (await nameOf(tx)) ?? DEFAULT_NAME,
});

/** The greeting as it stands, read from the store as it is now. */
export async function greetingOf(
	harness: Harness,
	core: Pick<GreetingCore, "directChat">,
	ctx: Context = context,
): Promise<GreetingState> {
	return stateOf({
		greeting: await harness.snapshot(Greeting, ctx),
		chat: await core.directChat(harness, LEAD, ctx),
		task: (id) => harness.getTask(id as TaskId, ctx),
		entries: async (id, cursor) => {
			const conversation = await harness.conversation(id as ConversationId, ctx);
			return conversation === undefined
				? { items: [] }
				: conversation.entries({ order: "descending" }, 50, cursor, ctx);
		},
		name: async () => (await harness.snapshot(Companion, ctx))?.name ?? DEFAULT_NAME,
	});
}

/**
 * Greet, unless a greeting runs, answered or was skipped, or the lead's chat already has entries: then nothing is
 * started, and the state as it is comes back. One commit, so a request sent twice (two tabs, a double tap, a retry
 * after a crash) starts one turn: the lead's chat is made if it is not, and the turn queued as a wake is
 * (`followUp`), nobody's input. A failed greeting is tried again: a new try, on `provider`, which the band thinks with now.
 */
export async function greet(
	harness: Harness,
	core: GreetingCore,
	provider: string,
	fault?: (point: string) => void,
	ctx: Context = context,
): Promise<GreetingState> {
	return harness.commit(async (tx) => {
		const doc = await tx.doc(Greeting);
		// reads first: a transaction scans tables only until its first write
		const current = await stateOf(readsIn(tx, doc, await core.routedChat(tx, LEAD)));
		if (current.state !== "none" && current.state !== "failed") return current;
		const chat = await core.agentChat(tx, LEAD);
		if (chat === undefined) throw new GreetingRefused(`${LEAD} is archived: restore it from Settings to greet`);
		const tries = doc.tries + 1;
		doc.turn = await core.followUp(tx, chat, {
			key: `greeting:${tries}`,
			text: GREETING_TEXT,
			entry: { kind: GREETING, data: { tries } },
		});
		doc.tries = tries;
		doc.provider = provider;
		fault?.("greeting");
		return { state: "running" };
	}, ctx);
}

/** The owner enters without a greeting: the word is kept, so first run never comes back for one. In the caller's commit. */
export async function skipGreeting(tx: Tx): Promise<void> {
	(await tx.doc(Greeting)).skipped = true;
}

/** Why a greeting could not be started, in the owner's words. */
export class GreetingRefused extends Error {}
