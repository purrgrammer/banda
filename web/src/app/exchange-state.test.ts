/**
 * What two agents said to each other, as the app reads it: pages merge into one ordered list, it says the two have not
 * messaged only once every page was read, the notice that a message is not here belongs to the call it opened at, a
 * pair the daemon knew no more is read again when it opens elsewhere, and a chat's line opens the exchange at its call.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ExchangeMessage, ExchangeView } from "../../../src/server/api/exchanges.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import {
	type ExchangeEvent,
	exchangeLine,
	exchangeNotice,
	exchangeState,
	focusStep,
	mergePage,
	NO_EXCHANGE,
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
const event: fc.Arbitrary<ExchangeEvent> = fc.oneof(
	fc.constant({ type: "reading" as const }),
	page.map((one) => ({ type: "read" as const, page: one })),
	page.map((one) => ({ type: "older" as const, page: one })),
	fc.constant({ type: "gone" as const }),
	fc.constant({ type: "opened" as const }),
	call.map((one) => ({ type: "missing" as const, call: one })),
);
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
			fc.property(fc.array(event, { maxLength: 10 }), (events) => {
				const state = events.reduce(exchangeState, NO_EXCHANGE);
				expect(saysEmpty(state)).toBe(state.loaded && state.items.length === 0 && state.next === undefined);
				// an empty newest page with more behind it says nothing
				const quiet = exchangeState(state, {
					type: "read",
					page: { agents: ["mara", "atlas"], items: [], next: "7.7" },
				});
				expect(saysEmpty(quiet)).toBe(false);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});

describe("the exchange's notices and reads", () => {
	it("say a message is not here only for the call it opened at, so opening at another needs no reset", () => {
		fc.assert(
			fc.property(fc.array(event, { maxLength: 10 }), call, call, (events, missing, opened) => {
				const state = exchangeState(events.filter((one) => one.type !== "failed").reduce(exchangeState, NO_EXCHANGE), {
					type: "missing",
					call: missing,
				});
				const notice = exchangeNotice({ ...state, failed: undefined }, opened);
				expect(notice).toBe(
					missing !== undefined && missing === opened ? "The message this opened at isn't here." : undefined,
				);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("read a pair again when it opens elsewhere only while the daemon said it is gone", () => {
		fc.assert(
			fc.property(fc.array(event, { maxLength: 10 }), (events) => {
				const state = events.reduce(exchangeState, NO_EXCHANGE);
				const opened = exchangeState(state, { type: "opened" });
				if (state.gone) expect(opened.reads).toBe(state.reads + 1);
				else expect(opened).toBe(state);
				// a read clears what the daemon said before
				expect(exchangeState(state, { type: "reading" })).toMatchObject({ gone: false, loaded: false, items: [] });
			}),
			{ numRuns: pbtRuns(200) },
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
