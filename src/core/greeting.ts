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
import { GREETING, internalRequest } from "./inputs.ts";
import { settledFailure } from "./model-failure.ts";
import type { Failure, Fix } from "./model-words.ts";
import { context } from "./store.ts";
import { isMessageTool } from "./toolsets.ts";
import { Routes, rowOf, type TurnResult } from "./turn.ts";

export { GREETING };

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
 * home that already has any chat, whoever it ran and whichever way it came, so first run was over before greetings);
 * failed, with what happened in the turn's words, the fix it names as a field of its own (the first-run screen says
 * its own way for it, and never reads the words to find it) and the provider it tried; or skipped (the owner's word, or
 * a lead that cannot greet).
 */
export type GreetingState =
	| { readonly state: "none" }
	| { readonly state: "running" }
	| { readonly state: "answered" }
	| { readonly state: "failed"; readonly why: string; readonly fix?: Fix; readonly provider?: string }
	| { readonly state: "skipped" };

/** What the greeting needs of the core (`turn.ts`): the lead's chat, made if it is not, and a turn queued into it. */
export type GreetingCore = {
	/** An agent's one chat, made if it is not; undefined when it is archived or gone. */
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
	/** Whether the home has any chat with a home origin: the owner's, by any gateway, or any agent's. */
	readonly anyChat: boolean;
	readonly task: (id: number) => Promise<Task | undefined>;
	/** A page of `chat`'s entries, oldest first. */
	readonly entries: (chat: number, cursor: Cursor | undefined) => Promise<Page<EntryRecord, Cursor>>;
	/** How try `tries`' input failed in `chat`, as the store keeps it (`failureIn`). */
	readonly failure: (chat: number, tries: number) => Promise<Failure | undefined>;
};

/** The key try `tries`' input is submitted under. */
const keyOf = (tries: number) => `greeting:${tries}`;

/**
 * How try `tries`' input failed, from what the store keeps of it: how its submission settled and its run's newest
 * entries (`settledFailure`). Never what its Turn's result says: that is a sentence, written for the input's sender by
 * the release that ran it (0.2.0 kept the provider's own words there), and the screen needs what happened and its fix
 * apart.
 */
async function failureIn(tx: Tx, chat: number, tries: number): Promise<Failure | undefined> {
	const conversationId = chat as ConversationId;
	const settled = await tx.submissionByRequest(conversationId, internalRequest(GREETING, keyOf(tries)));
	const run =
		settled?.entry === undefined
			? []
			: (await tx.scanEntries({ conversationId, order: "descending", minEntryId: settled.entry }, 20)).items;
	return settledFailure(settled, run);
}

/** The words for a turn the owner stopped before it answered, and for one that ended without a word to them. */
const STOPPED = "it was stopped before it answered";
const SILENT = "it ended its turn without saying anything";
/** The words for a turn that broke before it ended: what broke is the daemon's log, never the screen's. */
const BROKE = "its turn broke off before it answered";

async function stateOf(reads: Reads): Promise<GreetingState> {
	const doc = reads.greeting;
	if (doc?.skipped === true) return { state: "skipped" };
	// a home that has any chat (the owner's with any agent, by the web, the CLI or any gateway; an agent's for its
	// routines) was set up before: first run is over, whatever the lead's web chat holds
	if (doc?.turn === undefined) return reads.anyChat ? { state: "answered" } : { state: "none" };
	const failed = (why: string, fix?: Fix): GreetingState => ({
		state: "failed",
		why,
		...(fix === undefined ? {} : { fix }),
		...(doc.provider === undefined ? {} : { provider: doc.provider }),
	});
	const task = await reads.task(doc.turn);
	if (task === undefined) return failed("the greeting's turn is gone");
	if (task.state.status !== "terminal") return { state: "running" };
	const { outcome } = task.state;
	if (outcome.status === "aborted") return failed(STOPPED);
	// failed, faulted (it threw) or orphaned: the task broke, and why is the daemon's log
	if (outcome.status !== "completed") return failed(BROKE);
	const result = outcome.result as TurnResult;
	const chat = (task.input as { chat: number }).chat;
	if ("failed" in result) {
		// that it failed is the Turn's to say; what failed and its fix are the store's, and broke when it keeps neither
		const failure = await reads.failure(chat, doc.tries);
		return failed(failure?.failed ?? BROKE, failure?.fix);
	}
	if (result.ended === "stopped") return failed(STOPPED);
	// its run ended: whether it spoke to the owner is the chat's to say
	return (await spokeIn(reads, chat, doc.tries)) ? { state: "answered" } : failed(SILENT);
}

/**
 * Whether the run of try `tries` spoke to the owner: from the chat's start, where the greeting's tries are (a chat
 * with entries before them never greets), forward to that try's input and through its run, to the next input or the
 * end: an assistant's speaking call that went through (as the nudge rule reads a chat, `unanswered.ts`). Reads the
 * tries and that one run, never the chat's history, however long it grew since.
 */
async function spokeIn(reads: Reads, chat: number, tries: number): Promise<boolean> {
	const calls = new Map<string, boolean>();
	let inRun = false;
	let cursor: Cursor | undefined;
	do {
		const page = await reads.entries(chat, cursor);
		for (const entry of page.items) {
			if (entry.kind === GREETING && (entry.data as { tries?: number } | undefined)?.tries === tries) {
				inRun = true;
				continue;
			}
			if (!inRun) continue;
			const row = rowOf(entry);
			if (row?.role === "user" || row?.role === "other") return false;
			if (row?.role === "assistant")
				for (const call of row.calls) if (isMessageTool(call.name)) calls.set(call.id, false);
			if (row?.role === "tool" && calls.has(row.call) && !row.error) return true;
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return false;
}

const readsIn = (tx: Tx, doc: GreetingDoc, anyChat: boolean): Reads => ({
	greeting: doc,
	anyChat,
	task: (id) => tx.task(id as TaskId),
	entries: (id, cursor) => tx.scanEntries({ conversationId: id as ConversationId, order: "ascending" }, 50, cursor),
	failure: (chat, tries) => failureIn(tx, chat, tries),
});

/** The greeting as it stands, read from the store as it is now. */
export async function greetingOf(harness: Harness, ctx: Context = context): Promise<GreetingState> {
	return stateOf({
		greeting: await harness.snapshot(Greeting, ctx),
		anyChat: Object.keys((await harness.snapshot(Routes, ctx))?.chats ?? {}).length > 0,
		task: (id) => harness.getTask(id as TaskId, ctx),
		entries: async (id, cursor) => {
			const conversation = await harness.conversation(id as ConversationId, ctx);
			return conversation === undefined ? { items: [] } : conversation.entries({ order: "ascending" }, 50, cursor, ctx);
		},
		failure: (chat, tries) => harness.commit((tx) => failureIn(tx, chat, tries), ctx),
	});
}

/**
 * Greet, unless a greeting runs, answered or was skipped, or the home has any chat already: then nothing is started,
 * and the state as it is comes back. One commit, so a request sent twice (two tabs, a double tap, a retry after a
 * crash) starts one turn: the lead's chat is made if it is not, and the turn queued as a wake is (`followUp`),
 * nobody's input. A failed greeting is tried again: a new try, on `provider`, which the band thinks with now. A lead
 * that cannot greet (archived) skips the greeting: the owner goes in, never a screen with no way on.
 *
 * The greeting's turn is the lead's chat's first, as any: the same tools and the same system prompt as the turns
 * after it, so the lead can say what it does from what it has, and the prefix the provider caches is the one every
 * later request shares. A tool the lead reaches for that runs in the computer waits for it; the screen says so.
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
		const anyChat = Object.keys((await tx.doc(Routes)).chats).length > 0;
		const current = await stateOf(readsIn(tx, doc, anyChat));
		if (current.state !== "none" && current.state !== "failed") return current;
		const chat = await core.agentChat(tx, LEAD);
		if (chat === undefined) {
			doc.skipped = true;
			return { state: "skipped" };
		}
		const tries = doc.tries + 1;
		doc.turn = await core.followUp(tx, chat, {
			key: keyOf(tries),
			text: GREETING_TEXT,
			entry: { kind: GREETING, data: { tries } },
		});
		doc.tries = tries;
		doc.provider = provider;
		fault?.("greeting");
		return { state: "running" };
	}, ctx);
}

/**
 * The owner enters without a greeting: the word is kept, so first run never comes back for one, and a greeting
 * cannot start after it (`greet` reads it first). In the caller's commit; gives the chat of a greeting still under
 * way, decided in the same commit, for the caller to stop once it is kept: none, when no turn runs.
 */
export async function skipGreeting(tx: Tx): Promise<number | undefined> {
	const doc = await tx.doc(Greeting);
	const task = doc.turn === undefined ? undefined : await tx.task(doc.turn as TaskId);
	doc.skipped = true;
	if (task === undefined || task.state.status === "terminal") return undefined;
	return (task.input as { chat: number }).chat;
}
