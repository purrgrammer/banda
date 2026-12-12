/**
 * An object's reading as its card draws it: when it is old (an hour after it was read, unless a watch is looking at it
 * now), and what following it does, said before the owner follows it. Pure: no DOM, so it is unit-tested.
 */
import type { ObjectShown } from "../../../src/server/objects.ts";

/** How long a reading is fresh: past it, the card says it is old and offers to read it again. */
export const FRESH_MS = 3_600_000;

type Reading = { readonly at: number; readonly old: boolean };

/** Whether a reading is old at `now`: the daemon said so, or it is past an hour, and no active watch is looking at it. */
export const readingOld = (reading: Reading, now: number, looking: boolean): boolean =>
	!looking && (reading.old || now - reading.at > FRESH_MS);

/** How long until a fresh reading turns old at `now`; undefined when it is old already, or a watch is looking at it. */
export function msUntilOld(reading: Reading, now: number, looking: boolean): number | undefined {
	if (looking || reading.old || now - reading.at > FRESH_MS) return undefined;
	return reading.at + FRESH_MS + 1 - now;
}

/** Whether what is shown is of an account that must sign in again: a card kept from before, or a read that could not be made. */
export const staleShown = (one: ObjectShown): boolean =>
	(one.shown === "card" || one.shown === "failed") && one.stale === true;

/**
 * Whether what is shown is read again (from the daemon's store, never the service) when the watches, the connections or
 * the agents change: a card that can be followed, and anything of a stale account, which clears as the owner signs in.
 */
export const readsAgain = (shown: readonly ObjectShown[] | undefined): boolean =>
	shown?.some((one) => (one.shown === "card" && one.follow !== undefined) || staleShown(one)) === true;

/**
 * Whether reading it again is offered beneath it: for a read that failed and a connection to make; never for a card
 * (its menu refreshes it), the owner's switch, or a stale account, where only signing in again could work.
 */
export const offersRetry = (one: ObjectShown): boolean =>
	one.shown === "connect" || (one.shown === "failed" && one.off !== true && one.stale !== true);

/**
 * What following a Slack channel does, said before the owner follows it: a mention wakes, the rest only tells, and words
 * (or a mention in a thread, which the channel's history never shows) are a search's to follow. Nothing for any other.
 */
export function followSays(card: Extract<ObjectShown, { shown: "card" }>["card"], agent: string): string | undefined {
	if (card.card !== "messages" || card.service !== "slack" || card.place !== "channel") return undefined;
	return (
		`A message that mentions you wakes ${agent}; every other message only tells. ` +
		`To follow words, or mentions in threads, follow a Slack search: slack/search/in:${card.title} your words.`
	);
}

/**
 * The asks a message's objects are read with: each as the agent that spoke it, in a group the member, so its reading
 * uses that agent's own sign-ins and never another member's; none named, as the chat's agent.
 */
export const readAsks = <Ask extends object>(
	asks: readonly Ask[],
	agent: { readonly id: string } | undefined,
): (Ask & { readonly agent?: string })[] =>
	asks.map((ask) => ({ ...ask, ...(agent === undefined ? {} : { agent: agent.id }) }));

/** The agent a group message's objects are read as: the member who spoke it, by the id the message names. */
export const speakerOf = (
	author: { readonly agent: string },
	member: { readonly name: string },
): { readonly id: string; readonly name: string } => ({ id: author.agent, name: member.name });
