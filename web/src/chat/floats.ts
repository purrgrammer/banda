/**
 * What floats above an open chat's composer: the ways to what is out of view, the open ask and the newest, and only
 * while out of view. The floats never sit in the feed's flow, so they come and go without moving a message.
 */
import type { Segment } from "../lib/chat.ts";

/** An open ask's words, as its float and its card's name say them; undefined for any other segment. */
export function openAskWords(segment: Segment): string | undefined {
	if (segment.kind === "question" && segment.open !== undefined) return segment.ask.question;
	if (segment.kind === "approval" && segment.open !== undefined) return segment.label;
	return undefined;
}

/** One float, as the composer's edge draws it. */
export type Float =
	| { readonly kind: "ask"; readonly words: string }
	| { readonly kind: "latest"; readonly count: number };

/** Where the owner is in the open chat. */
export type FloatView = {
	/** The oldest open ask, in its words; none when nothing waits on the owner. */
	readonly ask?: string | undefined;
	/** Its card is on screen, clear of the composer's edge. */
	readonly askInView: boolean;
	readonly atBottom: boolean;
	/** Others' messages that came while the owner was scrolled up. */
	readonly newBelow: number;
	/** A group's asks sit at its feed's end: the way to the newest reaches them, so the ask does not float. */
	readonly group: boolean;
};

/** The floats to show, in their fixed order: the ask, then the newest. */
export function floats({ ask, askInView, atBottom, newBelow, group }: FloatView): readonly Float[] {
	return [
		...(ask === undefined || askInView || group ? [] : [{ kind: "ask" as const, words: ask }]),
		...(atBottom ? [] : [{ kind: "latest" as const, count: Math.max(0, newBelow) }]),
	];
}

/** A message in the feed, by its entry: the owner's own, or another's (the agent's, a member's). */
export type Arrival = { readonly entry: number; readonly mine: boolean };

/**
 * The newest entry the owner has seen: it follows the feed's end while they are at the bottom, and holds while they
 * read above it. Undefined until the feed is first seen.
 */
export function seenThrough(
	through: number | undefined,
	atBottom: boolean,
	arrivals: readonly Arrival[],
): number | undefined {
	if (!atBottom && through !== undefined) return through;
	const last = arrivals.reduce((most, { entry }) => Math.max(most, entry), through ?? Number.NEGATIVE_INFINITY);
	return last === Number.NEGATIVE_INFINITY ? through : last;
}

/** How many of others' messages came after what the owner has seen: never the owner's own, never below nothing. */
export function newBelow(through: number | undefined, arrivals: readonly Arrival[]): number {
	if (through === undefined) return 0;
	return arrivals.filter(({ entry, mine }) => !mine && entry > through).length;
}

/**
 * The messages in an agent's chat, by the entry each came in: the agent's words (a reply, a message it sent) and the
 * owner's, once the transcript holds them. A card, a line or a step is no message.
 */
export function arrivalsOf(segments: readonly Segment[]): readonly Arrival[] {
	return segments.flatMap((segment): Arrival[] => {
		// the owner's words come as "owner" or, once a reaction may sit on them, "owner-message"
		const mine = segment.kind === "owner-message" || (segment.kind === "owner" && segment.queued !== true);
		if (segment.kind !== "companion" && !mine) return [];
		const entry = Number(/^\d+/.exec(segment.key)?.[0]);
		return Number.isNaN(entry) ? [] : [{ entry, mine }];
	});
}
