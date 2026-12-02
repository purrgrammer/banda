/**
 * What two agents said to each other, as the app reads and shows it: the pages read so far, the line in a chat that
 * opens it at a message, whether it says there is nothing, what it does to reach the message it opened at, and its
 * notices. Pure: no DOM, so it is unit-tested.
 */
import type { ExchangeMessage, ExchangeView } from "../../../src/server/api/exchanges.ts";
import { hrefOf } from "./where.ts";

/** The exchange page's state: the messages read, the cursor to older ones, and what the daemon said of the pair. */
export type ExchangeState = {
	readonly items: readonly ExchangeMessage[];
	readonly next: string | undefined;
	readonly loaded: boolean;
	/** The pair is no pair of this band (404): one of them is no agent of it. */
	readonly gone: boolean;
	readonly failed: string | undefined;
	/** The call said to be missing: a notice for that call alone. */
	readonly missing: string | undefined;
	/** How many reads of the newest page were asked for: each one reads again. */
	readonly reads: number;
};

export type ExchangeEvent =
	| { readonly type: "reading" }
	| { readonly type: "read"; readonly page: ExchangeView }
	| { readonly type: "older"; readonly page: ExchangeView }
	| { readonly type: "gone" }
	| { readonly type: "failed"; readonly message: string }
	/** Opened at another message (or none): a pair that was gone is read again, an agent restored since found. */
	| { readonly type: "opened" }
	/** The message it opened at is not here, every page read. */
	| { readonly type: "missing"; readonly call: string | undefined };

export const NO_EXCHANGE: ExchangeState = {
	items: [],
	next: undefined,
	loaded: false,
	gone: false,
	failed: undefined,
	missing: undefined,
	reads: 0,
};

const key = (item: ExchangeMessage) => `${item.chat}:${item.entry}`;

/** Messages read so far and a page more: each once, its latest reading, oldest first. */
export function mergePage(now: readonly ExchangeMessage[], page: readonly ExchangeMessage[]): ExchangeMessage[] {
	const byKey = new Map(now.map((item) => [key(item), item]));
	for (const item of page) byKey.set(key(item), item);
	return [...byKey.values()].sort((x, y) => x.at - y.at || x.chat - y.chat || x.entry - y.entry);
}

export function exchangeState(state: ExchangeState, event: ExchangeEvent): ExchangeState {
	switch (event.type) {
		case "reading":
			return { ...state, items: [], next: undefined, loaded: false, failed: undefined, gone: false };
		case "read":
			return { ...state, items: event.page.items, next: event.page.next, loaded: true };
		case "older":
			return { ...state, items: mergePage(state.items, event.page.items), next: event.page.next };
		case "gone":
			return { ...state, gone: true };
		case "failed":
			return { ...state, failed: event.message };
		case "opened":
			return state.gone ? { ...state, reads: state.reads + 1 } : state;
		case "missing":
			return { ...state, missing: event.call };
	}
}

/** Older pages remain to read. */
export const hasOlder = (state: ExchangeState): boolean => state.next !== undefined;

/**
 * Whether it says the two have not messaged each other: only once every page was read, since a long chat of other
 * work gives an empty newest page with more behind it.
 */
export const saysEmpty = (state: ExchangeState): boolean =>
	state.loaded && state.items.length === 0 && !hasOlder(state);

/** The notice over the exchange, opened at `call`: a failed read, or that the message it opened at is not here. */
export function exchangeNotice(state: ExchangeState, call: string | undefined): string | undefined {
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
