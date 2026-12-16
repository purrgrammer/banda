/**
 * What two agents said to each other, as the app reads it: pages merge into one ordered list, it says the two have not
 * messaged only once every page was read, the notice that a message is not here belongs to the call it opened at, a
 * pair the daemon knew no more is read again when it opens elsewhere, and a chat's line opens the exchange at its call.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ExchangeMessage, ExchangeView } from "../../../src/server/api/exchanges.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { Refused, Unauthorized } from "../lib/refusals.ts";
import {
	type ExchangeSeen,
	exchangeLine,
	exchangeNotice,
	exchangeOf,
	focusStep,
	mergePage,
	newestPage,
	olderPage,
	openedAt,
	saysEmpty,
} from "./exchange-state.ts";
import { parse } from "./where.ts";

const message: fc.Arbitrary<ExchangeMessage> = fc.record({
	chat: fc.integer({ min: 1, max: 3 }),
	entry: fc.integer({ min: 1, max: 20 }),
	from: fc.constantFrom("mara", "atlas"),
	to: fc.constantFrom("mara", "atlas"),
	text: fc.string({ maxLength: 6 }),
	at: fc.integer({ min: 0, max: 50 }),
});
const page: fc.Arbitrary<ExchangeView> = fc.record(
	{
		agents: fc.constant(["mara", "atlas"] as const),
		items: fc.array(message, { maxLength: 6 }),
		next: fc.constantFrom("20.30", "7.7"),
	},
	{ requiredKeys: ["agents", "items"] },
);
const call = fc.option(fc.constantFrom("c1", "c2", "c3"), { nil: undefined });
const empty = (seen: ExchangeSeen) => saysEmpty({ ...seen, older: seen.next !== undefined });
const keyOf = (item: ExchangeMessage) => `${item.chat}:${item.entry}`;

describe("the exchange's pages", () => {
	it("merge into each message once, its latest reading, oldest first, and merging again changes nothing", () => {
		fc.assert(
			fc.property(fc.array(message, { maxLength: 8 }), fc.array(message, { maxLength: 8 }), (now, more) => {
				const merged = mergePage(now, more);
				expect(new Set(merged.map(keyOf)).size).toBe(merged.length);
				expect(new Set(merged.map(keyOf))).toEqual(new Set([...now, ...more].map(keyOf)));
				for (const item of more) {
					const last = more.filter((one) => keyOf(one) === keyOf(item)).at(-1);
					expect(merged.find((one) => keyOf(one) === keyOf(item))).toEqual(last);
				}
				for (let n = 1; n < merged.length; n++) expect((merged[n - 1]?.at ?? 0) <= (merged[n]?.at ?? 0)).toBe(true);
				expect(mergePage(merged, more)).toEqual(merged);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("say the two have not messaged only once read, with nothing in them and no earlier page behind", () => {
		fc.assert(
			fc.property(page, fc.array(page, { maxLength: 4 }), (newest, earlier) => {
				const pages = earlier.reduce(olderPage, newestPage(newest));
				const last = earlier.at(-1) ?? newest;
				const seen = exchangeOf({ state: "read", value: pages, reading: false });
				expect(seen.next).toBe(last.next);
				expect(empty(seen)).toBe(
					[newest, ...earlier].every((one) => one.items.length === 0) && last.next === undefined,
				);
				// not read, or not readable: nothing is said of what they wrote
				expect(empty(exchangeOf({ state: "reading" }))).toBe(false);
				expect(empty(exchangeOf({ state: "failed", error: new Error("no answer") }))).toBe(false);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});

describe("the exchange's notices and reads", () => {
	it("say a message is not here only for the call it opened at, so opening at another needs no reset", () => {
		fc.assert(
			fc.property(call, call, (missing, opened) => {
				expect(exchangeNotice({ failed: undefined, missing }, opened)).toBe(
					missing !== undefined && missing === opened ? "The message this opened at isn't here." : undefined,
				);
			}),
			{ numRuns: pbtRuns(50) },
		);
	});

	it("say why the messages could not be read, but for a pair the daemon does not know and a lost sign-in", () => {
		const seen = (error: Error) => exchangeOf({ state: "failed", error });
		expect(seen(new Refused("no such pair", 404))).toMatchObject({ gone: true, failed: undefined, loaded: false });
		expect(seen(new Unauthorized())).toMatchObject({ gone: false, failed: undefined, loaded: false });
		expect(seen(new Refused("busy", 503))).toMatchObject({ gone: false, failed: "busy" });
		expect(exchangeNotice({ failed: "busy", missing: undefined }, undefined)).toContain("Couldn't read these messages");
	});

	it("read a pair again when it opens elsewhere only while the daemon said it is gone", () => {
		fc.assert(
			fc.property(call, call, fc.boolean(), (was, now, gone) => {
				const opened = openedAt({ call: was, reads: 3 }, now, gone);
				expect(opened).toEqual({ call: now, reads: gone && was !== now ? 4 : 3 });
				// settled: the same message asks nothing more, or the page would read without end
				expect(openedAt(opened, now, gone)).toBe(opened);
			}),
			{ numRuns: pbtRuns(50) },
		);
	});

	it("mark the message it opened at once it is in, read back while there is more, and say it missing only then", () => {
		fc.assert(
			fc.property(fc.boolean(), call, call, fc.boolean(), fc.boolean(), (loaded, focus, found, here, older) => {
				const step = focusStep({ loaded, focus, found, here, older });
				if (!loaded || focus === undefined || found === focus) expect(step).toBe("none");
				else expect(step).toBe(here ? "mark" : older ? "older" : "missing");
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("a chat's line for a message between agents", () => {
	it("opens the exchange between this chat's agent and the other, at the call that sent it", () => {
		const id = fc.constantFrom("mara", "atlas", "reader", "old-hand");
		const callId = fc.stringMatching(/^[\w.:-]{1,24}$/);
		fc.assert(
			fc.property(id, id, fc.option(callId, { nil: undefined }), fc.boolean(), (agent, other, sent, out) => {
				fc.pre(agent !== other);
				const line =
					out && sent !== undefined
						? exchangeLine(agent, { kind: "messaged", to: other, call: sent })
						: exchangeLine(agent, { kind: "agentMessage", from: other, ...(sent === undefined ? {} : { call: sent }) });
				expect(line.other).toBe(other);
				expect(line.direction).toBe(out && sent !== undefined ? "out" : "in");
				expect(parse(line.href)).toEqual({
					name: "exchange",
					a: agent,
					b: other,
					...(sent === undefined ? {} : { call: sent }),
				});
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
