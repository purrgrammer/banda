/**
 * A reading turns old an hour after it was read, unless a watch is looking at it now, and turns so on time, with no
 * request; following a Slack channel says what wakes and what only tells; a Slack search never says it matched none.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ObjectShown } from "../../../src/server/objects.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import {
	FRESH_MS,
	followSays,
	msUntilOld,
	offersRetry,
	readAsks,
	readingOld,
	readsAgain,
	speakerOf,
	staleShown,
} from "./object-reading.ts";
import { searchFacts } from "./slack-text.ts";

const reading = fc.record({ at: fc.integer({ min: 0, max: 10 * FRESH_MS }), old: fc.boolean() });

describe("a reading's age", () => {
	it("is old past an hour or when the daemon says so, never while a watch looks at it", () => {
		fc.assert(
			fc.property(reading, fc.integer({ min: -FRESH_MS, max: 2 * FRESH_MS }), fc.boolean(), (read, since, looking) => {
				const old = readingOld(read, read.at + since, looking);
				expect(old).toBe(!looking && (read.old || since > FRESH_MS));
			}),
			{ numRuns: pbtRuns(300) },
		);
	});

	it("turns old when its timer ends, and not a moment before", () => {
		fc.assert(
			fc.property(reading, fc.integer({ min: 0, max: FRESH_MS }), (read, since) => {
				const now = read.at + since;
				const wait = msUntilOld(read, now, false);
				if (read.old) expect(wait).toBeUndefined();
				else {
					expect(wait).toBeGreaterThan(0);
					expect(readingOld(read, now + (wait ?? 0) - 1, false)).toBe(false);
					expect(readingOld(read, now + (wait ?? 0), false)).toBe(true);
				}
				expect(msUntilOld(read, now, true)).toBeUndefined();
			}),
			{ numRuns: pbtRuns(300) },
		);
	});
});

describe("following a Slack channel", () => {
	const card = (service: string, place: string) =>
		({ card: "messages", service, place, title: "#general" }) as unknown as Extract<
			ObjectShown,
			{ shown: "card" }
		>["card"];

	it("says a mention wakes the agent and the rest only tells, and a search follows words; nothing for another card", () => {
		expect(followSays(card("slack", "channel"), "Sancho")).toBe(
			"A message that mentions you wakes Sancho; every other message only tells. To follow words, or mentions in threads, follow a Slack search: slack/search/in:#general your words.",
		);
		expect(followSays(card("slack", "dm"), "Sancho")).toBeUndefined();
		expect(followSays(card("gmail", "channel"), "Sancho")).toBeUndefined();
	});
});

describe("a Slack search's head", () => {
	it("says how many it matched, and nothing when none or unknown", () => {
		fc.assert(
			fc.property(fc.option(fc.nat(10_000), { nil: null }), (total) => {
				const facts = searchFacts(total);
				if (total === null || total === 0) expect(facts).toBe("");
				else expect(facts).toBe(`About ${total} ${total === 1 ? "match" : "matches"}`);
				expect(facts).not.toContain("About 0");
			}),
		);
	});
});

describe("a message's objects, read", () => {
	it("are read as the agent that spoke, each ask unchanged otherwise, and as no other agent", () => {
		fc.assert(
			fc.property(
				fc.array(fc.record({ ref: fc.string({ maxLength: 8 }) }), { maxLength: 5 }),
				fc.option(fc.record({ id: fc.constantFrom("sancho", "curro"), name: fc.string() }), { nil: undefined }),
				(asks, agent) => {
					const read = readAsks(asks, agent);
					expect(read.map(({ agent: _agent, ...ask }) => ask)).toEqual(asks);
					for (const ask of read) expect(ask.agent).toBe(agent?.id);
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("a group message's objects", () => {
	it("are read as the member who spoke it: every ask names that member's id, never another member's", () => {
		const id = fc.constantFrom("sancho", "curro", "ana");
		fc.assert(
			fc.property(
				id,
				fc.string({ maxLength: 8 }),
				fc.array(fc.record({ ref: fc.string({ maxLength: 8 }) }), { minLength: 1, maxLength: 4 }),
				(author, name, asks) => {
					const speaker = speakerOf({ agent: author }, { name });
					expect(speaker).toEqual({ id: author, name });
					for (const ask of readAsks(asks, speaker)) expect(ask.agent).toBe(author);
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("what is shown of an account that must sign in again", () => {
	const base = {
		key: "github:issue:acme/banda#7",
		connection: "github",
		service: "GitHub",
		name: "acme/banda #7",
		at: 0,
	};
	const card = { ...base, shown: "card" as const, old: false, card: { card: "repository" } as never };
	const failed = { ...base, shown: "failed" as const, why: "GitHub didn't answer." };
	const stale = [
		{ ...card, stale: true as const },
		{ ...failed, stale: true as const },
	];
	it("is a card kept from before or a read that could not be made, and nothing else", () => {
		for (const one of stale) expect(staleShown(one)).toBe(true);
		for (const one of [card, failed, { shown: "link" as const }, { shown: "connect" as const, connection: "github" }])
			expect(staleShown(one)).toBe(false);
	});
	it("is read again when the connections change, as a followed card is, so it clears as the owner signs in", () => {
		for (const one of stale) expect(readsAgain([failed, one])).toBe(true);
		expect(readsAgain([{ ...card, follow: { ends: [], by: [] } }])).toBe(true);
		expect(readsAgain([card, failed])).toBe(false);
		expect(readsAgain(undefined)).toBe(false);
	});
	it("offers no reading again beneath it: only a failed read and a connection to make do", () => {
		for (const one of stale) expect(offersRetry(one)).toBe(false);
		expect(offersRetry({ ...failed, off: true })).toBe(false);
		expect(offersRetry(card)).toBe(false);
		expect(offersRetry(failed)).toBe(true);
		expect(offersRetry({ shown: "connect", connection: "github" })).toBe(true);
	});
});
