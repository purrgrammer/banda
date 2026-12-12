/**
 * One chat's transcript, live. The event stream opens first and says how far the store is (`ready.tail`);
 * entries up to there are fetched by id and everything after arrives as events, so nothing is missed or shown twice.
 * A dropped stream reopens, and its next `ready` fills the gap the same way.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
	api,
	type Block,
	events,
	type Item,
	type ItemPage,
	type Queued,
	type RunningTool,
	type ShownWait,
	Unauthorized,
} from "./api.ts";
import { orderedWork } from "./ordered-work.ts";
import { mergeItems, readOutcome } from "./transcript-items.ts";

export type Transcript = {
	readonly items: readonly Item[];
	readonly waits: readonly ShownWait[];
	/** The owner's messages waiting for the run at work, oldest first; not yet items. */
	readonly queued: readonly Queued[];
	readonly busy: boolean;
	readonly input: number | undefined;
	/** Why the newest run ended with no answer, in the daemon's words, when no item says it. */
	readonly unanswered?: string | undefined;
	/** The tool calls running now, oldest first. */
	readonly running: readonly RunningTool[];
	/** The answer being generated, by block: thinking and notes the raw transcript shows as they come. */
	readonly partial: readonly Block[];
	/** Whether it is thinking now: a thinking block of the answer being generated has not ended. */
	readonly thinking: boolean;
	readonly older: boolean;
	readonly loadOlder: () => Promise<void>;
	readonly loaded: boolean;
	readonly missing: boolean;
};

const RETRY_MS = 1000;

/** Each open chat's items read so far, for whoever draws a part of it outside the chat's own view. */
const itemsByChat = new Map<number, readonly Item[]>();
const listeners = new Set<() => void>();

const NO_ITEMS: readonly Item[] = [];
const told = () => {
	for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

/** Chat `chat`'s items read so far, live while its transcript is open. */
export function useChatItems(chat: number): readonly Item[] {
	return useSyncExternalStore(subscribe, () => itemsByChat.get(chat) ?? NO_ITEMS);
}

const merge = mergeItems;

export function useTranscript(chat: number): Transcript {
	const [items, setItems] = useState<readonly Item[]>([]);
	const [waits, setWaits] = useState<readonly ShownWait[]>([]);
	const [queued, setQueued] = useState<readonly Queued[]>([]);
	const [busy, setBusy] = useState(false);
	const [input, setInput] = useState<number>();
	const [unanswered, setUnanswered] = useState<string>();
	const [running, setRunning] = useState<readonly RunningTool[]>([]);
	const [partial, setPartial] = useState<readonly Block[]>([]);
	const [next, setNext] = useState<number>();
	const [loaded, setLoaded] = useState(false);
	const [missing, setMissing] = useState(false);

	useEffect(() => {
		const stop = new AbortController();
		let known: Item[] = [];
		const add = (more: readonly Item[]) => {
			known = merge(known, more);
			// A live entry must not discard the history loaded while this stream was open.
			setItems((now) => merge(now, more));
		};
		const sync = async (tail: number) => {
			const newest = known.at(-1)?.id;
			if (newest === undefined) {
				const page = await api<ItemPage>(`/chats/${chat}/items?through=${tail}`);
				add(page.items);
				setNext(page.next);
			} else
				for (let after: number | undefined = newest; after !== undefined && after < tail; ) {
					const page: ItemPage = await api<ItemPage>(`/chats/${chat}/items?after=${after}&through=${tail}`);
					add(page.items);
					after = page.next;
				}
			setLoaded(true);
		};
		void (async () => {
			while (!stop.signal.aborted) {
				const queue = orderedWork(stop.signal);
				try {
					await events(
						chat,
						(event) => {
							if (event.type === "ready") {
								setBusy(event.busy);
								setInput(event.input);
								setUnanswered(event.failed);
								setPartial(event.partial);
								setRunning(event.running);
								// events after `ready` wait for its fetch, so they land on a whole transcript
								queue.fill(() => sync(event.tail));
							} else if (event.type === "entry") {
								queue.step(() => add([event.item]));
								if (event.item.role === "assistant") setPartial([]);
							} else if (event.type === "start") setPartial(event.partial);
							else if (event.type === "delta")
								setPartial((blocks) => {
									const now = [...blocks];
									const block = now[event.index] ?? { type: "text", text: "" };
									now[event.index] = { ...block, text: block.text + event.text };
									return now;
								});
							else if (event.type === "waits") setWaits(event.waits);
							// in line with the entries, so the entry a run took it as lands before it leaves the queue
							else if (event.type === "queued") queue.step(() => setQueued(event.queued));
							else if (event.type === "tool")
								setRunning((now) => [
									...now.filter((tool) => tool.call !== event.call),
									{
										call: event.call,
										name: event.name,
										output: "",
										...(event.doing === undefined ? {} : { doing: event.doing }),
									},
								]);
							else if (event.type === "output")
								setRunning((now) =>
									now.map((tool) =>
										tool.call === event.call
											? { ...tool, output: event.set ?? tool.output.slice(event.trim ?? 0) + (event.append ?? "") }
											: tool,
									),
								);
							else if (event.type === "toolEnd")
								// its result entry follows in the same commit's events
								queue.step(() => setRunning((now) => now.filter((tool) => tool.call !== event.call)));
							else if (event.type === "busy") {
								setBusy(event.busy);
								setInput(event.input);
								setUnanswered(event.failed);
								if (!event.busy) {
									setPartial([]);
									setRunning([]);
								}
							}
						},
						stop.signal,
					);
					await queue.settled();
				} catch (error) {
					if (stop.signal.aborted || error instanceof Unauthorized) return;
					if (error instanceof Error && error.message === "no such chat") {
						setMissing(true);
						return;
					}
				}
				await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
			}
		})();
		return () => stop.abort();
	}, [chat]);

	useEffect(() => {
		itemsByChat.set(chat, items);
		told();
	}, [chat, items]);

	const loadOlder = useCallback(async () => {
		if (next === undefined) return;
		const page = await api<ItemPage>(`/chats/${chat}/items?before=${next}`);
		setItems((now) => merge(now, page.items));
		setNext(page.next);
	}, [chat, next]);

	return {
		items,
		waits,
		queued,
		busy,
		input,
		unanswered,
		running,
		partial,
		thinking: partial.some((block) => block.type === "thinking" && block.endedAt === undefined),
		older: next !== undefined,
		loadOlder,
		loaded,
		missing,
	};
}

/** A transcript read once: `missing` when the daemon said there is no such chat, `failed` when the read got no answer. */
export type ReadTranscript = Transcript & {
	/** Why the read did not get the daemon's answer (it did not answer, or hit a problem); `retry` reads again. */
	readonly failed: Error | undefined;
	readonly retry: () => void;
};

/**
 * Chat `chat`'s transcript read once, newest page first, with no live events: for a conversation shown beside the chat
 * on screen (a routine's run, opened in its line). The page has one live stream, which follows the chat on screen
 * (`one-stream.ts`); reading another chat live would take it away. What is read is what was there when it was opened.
 */
export function useReadTranscript(chat: number): ReadTranscript {
	const [items, setItems] = useState<readonly Item[]>([]);
	const [next, setNext] = useState<number>();
	const [loaded, setLoaded] = useState(false);
	const [missing, setMissing] = useState(false);
	const [failed, setFailed] = useState<Error>();
	const [attempt, setAttempt] = useState(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` counts the reads asked for; each reads again
	useEffect(() => {
		let gone = false;
		setItems([]);
		setNext(undefined);
		setLoaded(false);
		setMissing(false);
		setFailed(undefined);
		api<ItemPage>(`/chats/${chat}/items`).then(
			(page) => {
				if (gone) return;
				setItems(page.items);
				setNext(page.next);
				setLoaded(true);
			},
			(error: unknown) => {
				if (gone) return;
				// a lost sign-in is the page's to say (App), as the live transcript leaves it; only the daemon's own word
				// makes it gone; anything else may pass when read again
				const outcome = readOutcome(error);
				if (outcome === "missing") setMissing(true);
				else if (outcome !== "signed-out") setFailed(outcome);
			},
		);
		return () => {
			gone = true;
		};
	}, [chat, attempt]);

	const retry = useCallback(() => setAttempt((n) => n + 1), []);

	useEffect(() => {
		itemsByChat.set(chat, items);
		told();
		return () => {
			itemsByChat.delete(chat);
		};
	}, [chat, items]);

	const loadOlder = useCallback(async () => {
		if (next === undefined) return;
		const page = await api<ItemPage>(`/chats/${chat}/items?before=${next}`);
		setItems((now) => merge(now, page.items));
		setNext(page.next);
	}, [chat, next]);

	return useMemo(
		() => ({
			items,
			waits: [],
			queued: [],
			busy: false,
			input: undefined,
			running: [],
			partial: [],
			thinking: false,
			older: next !== undefined,
			loadOlder,
			loaded,
			missing,
			failed,
			retry,
		}),
		[items, next, loadOlder, loaded, missing, failed, retry],
	);
}
