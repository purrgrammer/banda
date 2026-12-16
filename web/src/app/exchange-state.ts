/**
 * What two agents said to each other, as the app reads and shows it: the pages read so far, the line in a chat that
 * opens it at a message, whether it says there is nothing, what it does to reach the message it opened at, and its
 * notices. Pure: no DOM, so it is unit-tested.
 */
import type { ExchangeMessage, ExchangeView } from "../../../src/server/api/exchanges.ts";
import type { Read } from "../lib/reads.ts";
import { readOutcome } from "../lib/transcript-items.ts";
import { hrefOf } from "./where.ts";

/** The messages read, oldest first, and the cursor to older ones. */
export type ExchangePages = { readonly items: readonly ExchangeMessage[]; readonly next: string | undefined };

const key = (item: ExchangeMessage) => `${item.chat}:${item.entry}`;

/** Messages read so far and a page more: each once, its latest reading, oldest first. */
export function mergePage(now: readonly ExchangeMessage[], page: readonly ExchangeMessage[]): ExchangeMessage[] {
	const byKey = new Map(now.map((item) => [key(item), item]));
	for (const item of page) byKey.set(key(item), item);
	return [...byKey.values()].sort((x, y) => x.at - y.at || x.chat - y.chat || x.entry - y.entry);
}

export const newestPage = (page: ExchangeView): ExchangePages => ({ items: page.items, next: page.next });

/** The pages read so far and an older one. */
export const olderPage = (was: ExchangePages | undefined, page: ExchangeView): ExchangePages => ({
	items: mergePage(was?.items ?? [], page.items),
	next: page.next,
});

const NONE: readonly ExchangeMessage[] = [];

/** The exchange as its page draws it: the messages, whether they were read, and why not. */
export type ExchangeSeen = {
	readonly items: readonly ExchangeMessage[];
	readonly next: string | undefined;
	readonly loaded: boolean;
	/** The pair is no pair of this band (404): one of them is no agent of it. */
	readonly gone: boolean;
	readonly failed: string | undefined;
};

export function exchangeOf(read: Read<ExchangePages>): ExchangeSeen {
	if (read.state === "read") return { ...read.value, loaded: true, gone: false, failed: read.error?.message };
	// a lost sign-in is the page's to say (App)
	const outcome = read.state === "failed" ? readOutcome(read.error) : "signed-out";
	return {
		items: NONE,
		next: undefined,
		loaded: false,
		gone: outcome === "missing",
		failed: outcome instanceof Error ? outcome.message : undefined,
	};
}

/** Which message it is opened at, and how many times that asked for its messages again. */
export type Opened = { readonly call: string | undefined; readonly reads: number };

/** Opened at another message (or none): a pair that was gone is read again, an agent restored since found. */
export const openedAt = (was: Opened, call: string | undefined, gone: boolean): Opened =>
	was.call === call ? was : { call, reads: was.reads + (gone ? 1 : 0) };

/**
 * Whether it says the two have not messaged each other: only once every page was read, since a long chat of other
 * work gives an empty newest page with more behind it.
 */
export const saysEmpty = (at: {
	readonly loaded: boolean;
	readonly items: readonly ExchangeMessage[];
	readonly older: boolean;
}): boolean => at.loaded && at.items.length === 0 && !at.older;

/** The notice over the exchange, opened at `call`: a failed read, or that the message it opened at is not here. */
export function exchangeNotice(
	state: { readonly failed: string | undefined; readonly missing: string | undefined },
	call: string | undefined,
): string | undefined {
	if (state.failed !== undefined) return `Couldn't read these messages: ${state.failed}`;
	if (state.missing !== undefined && state.missing === call) return "The message this opened at isn't here.";
	return undefined;
}

/**
 * What the feed does to reach the message it opened at: nothing yet (not loaded, opened at none, or found already),
 * mark it once it is in, read an earlier page while there is one, else say it is missing.
 */
export function focusStep(at: {
	readonly loaded: boolean;
	readonly focus: string | undefined;
	readonly found: string | undefined;
	readonly here: boolean;
	readonly older: boolean;
}): "none" | "mark" | "older" | "missing" {
	if (!at.loaded || at.focus === undefined || at.found === at.focus) return "none";
	if (at.here) return "mark";
	return at.older ? "older" : "missing";
}

/**
 * The line a message between this chat's agent and another draws: the other agent, which way it went, and where it
 * opens: the exchange between the two, at the call that sent it when known.
 */
export function exchangeLine(
	agent: string,
	segment:
		| { readonly kind: "agentMessage"; readonly from: string; readonly call?: string }
		| { readonly kind: "messaged"; readonly to: string; readonly call: string },
): { readonly other: string; readonly direction: "in" | "out"; readonly href: string } {
	const other = segment.kind === "agentMessage" ? segment.from : segment.to;
	return {
		other,
		direction: segment.kind === "agentMessage" ? "in" : "out",
		href: hrefOf({
			name: "exchange",
			a: agent,
			b: other,
			...(segment.call === undefined ? {} : { call: segment.call }),
		}),
	};
}
