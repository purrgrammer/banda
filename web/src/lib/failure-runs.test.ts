/**
 * The same failure, one after another, folds into one: the newest in full, the count of the ones before it behind a
 * control. A single failure stands as it did; a different failure, the owner's words, an answer or a card end a run.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MODEL_WORDS } from "../../../src/core/model-words.ts";
import type { HarnessSessionView, Item } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import type { GroupNoticeView } from "./api.ts";
import { type Segment, view } from "./chat.ts";
import { earlierWords, type Folded, failureRuns, sameGroupFailure, segmentRoles } from "./failure-runs.ts";
import type { ViewContext } from "./segments/types.ts";

const IDLE = { busy: false, running: [], thinking: false };
const owner = (id: number, text = "hi"): Item => ({ id, role: "user", text, at: id }) as Item;
const failed = (id: number, error = "fetch failed"): Item =>
	({ id, role: "assistant", text: "", error, at: id }) as Item;
const answer = (id: number): Item =>
	({
		id,
		role: "assistant",
		text: "",
		at: id,
		calls: [{ id: `m${id}`, name: "message_user", args: { text: "Here it is" } }],
	}) as Item;
const notice = (id: number, text = "Mara didn't answer."): Item => ({ id, role: "notice", text, at: id }) as Item;
const trouble = (id: number, routine: string, at = id): Item =>
	({
		id,
		role: "notice",
		text: "",
		routine: { routine, description: "Brief", at, trouble: "failed", why: "fetch failed" },
		at,
	}) as Item;
const watchTrouble = (id: number, watch: string): Item =>
	({
		id,
		role: "notice",
		text: "",
		watch: { watch, name: "Flight TP 1361", why: "fetch failed", since: id, at: id },
		at: id,
	}) as Item;
/** Ten in the morning, local time, on a day of December 2026. */
const on = (dayOfMonth: number) => new Date(2026, 11, dayOfMonth, 10).getTime();
const undelivered = (id: number): Item[] => [
	{
		id,
		role: "assistant",
		text: "",
		at: id,
		calls: [{ id: `u${id}`, name: "message_user", args: { text: "Booked" } }],
	} as Item,
	{
		id: id + 1,
		role: "tool",
		call: `u${id}`,
		name: "message_user",
		text: "Not delivered: gone",
		error: true,
		at: id,
	} as Item,
];
const wake = (id: number, routine = "brief"): Item => ({ id, role: "wake", text: "Brief", routine, at: id }) as Item;
/** A line from an alpha.1–12 home, drawn for a run that worked in the chat itself. */
const worked = (id: number): Item => ({ ...wake(id), worked: true }) as Item;

const fold = (items: readonly Item[], live = IDLE, context: ViewContext = {}) => {
	const segments = view(items, [], live, context);
	const roles = segmentRoles(segments);
	return failureRuns(segments, (i) => roles[i] ?? "other");
};
/** The folded chat as keys: a run as `[earlier…] | [latest…] (count)`. */
const shape = (folded: readonly Folded<Segment>[]) =>
	folded.map((one) =>
		one.kind === "one"
			? one.item.key
			: `[${one.earlier.map((each) => each.key).join(",")}]|[${one.latest.map((each) => each.key).join(",")}](${one.count})`,
	);

describe("failures one after another", () => {
	it("leaves a single failure as it is", () => {
		expect(shape(fold([owner(1), failed(2)]))).toEqual(["1", "2:error"]);
	});

	it("folds three in a row into one run: the newest shown, two before it", () => {
		const folded = fold([owner(1), failed(2), failed(3), failed(4)]);
		expect(shape(folded)).toEqual(["1", "[2:error,3:error]|[4:error](2)"]);
		const run = folded[1] as Extract<Folded<Segment>, { kind: "run" }>;
		expect(run.first.key).toBe("2:error");
		expect(earlierWords(run.count)).toBe("2 earlier failures");
	});

	it("never folds across an answer", () => {
		expect(shape(fold([owner(1), failed(2), answer(3), failed(4)]))).toEqual(["1", "2:error", "3:m3", "4:error"]);
	});

	it("never folds across the owner's words", () => {
		expect(shape(fold([owner(1), failed(2), owner(3), failed(4)]))).toEqual(["1", "2:error", "3", "4:error"]);
	});

	it("keeps the first key as failures join, so the run is the same run", () => {
		const two = fold([owner(1), failed(2), failed(3)]);
		const three = fold([owner(1), failed(2), failed(3), failed(4)]);
		expect(shape(two)).toEqual(["1", "[2:error]|[3:error](1)"]);
		expect(shape(three)).toEqual(["1", "[2:error,3:error]|[4:error](2)"]);
	});

	it("takes a routine's line that led only to a failure along with it, and never one that said something", () => {
		expect(shape(fold([wake(1), failed(2), wake(3), failed(4)]))).toEqual(["[1,2:error]|[3,4:error](1)"]);
		expect(shape(fold([wake(1), answer(2), wake(3), failed(4)]))).toEqual(["1", "2:m2", "3", "4:error"]);
	});

	it("draws a run's live coding session under the run's line, so the failures around them still fold", () => {
		const items = [wake(1), failed(2), wake(3), failed(4), wake(5, "digest"), wake(6), failed(7), wake(8), failed(9)];
		const session = { task: 9, chat: 10, shownIn: 3, line: 5, state: "waiting" } as HarnessSessionView;
		expect(shape(fold(items, IDLE, { harness: { chat: 3, sessions: [session] } }))).toEqual([
			"[1,2:error]|[3,4:error](1)",
			"5",
			"open:harness:9",
			"[6,7:error]|[8,9:error](1)",
		]);
		// its line on an earlier page, not read yet: last, still answerable
		expect(shape(fold(items.slice(5), IDLE, { harness: { chat: 3, sessions: [session] } }))).toEqual([
			"[6,7:error]|[8,9:error](1)",
			"open:harness:9",
		]);
		// its line not read (an earlier page): last, still answerable
		const { line: _, ...unread } = session;
		expect(shape(fold(items.slice(5), IDLE, { harness: { chat: 3, sessions: [unread] } }))).toEqual([
			"[6,7:error]|[8,9:error](1)",
			"open:harness:9",
		]);
		expect(shape(fold(items))).toEqual(["[1,2:error]|[3,4:error](1)", "5", "[6,7:error]|[8,9:error](1)"]);
	});

	it("never folds a different failure under another: each fix stays in sight", () => {
		// the connection dropped twice, then the key was refused, then the connection again
		expect(shape(fold([owner(1), failed(2), failed(3), failed(4, "401 unauthorized"), failed(5)]))).toEqual([
			"1",
			"[2:error]|[3:error](1)",
			"4:error",
			"5:error",
		]);
	});

	it("folds a provider banda couldn't reach with itself, never under one that was busy", () => {
		const away = MODEL_WORDS.unreachable;
		const busy = MODEL_WORDS.busy;
		expect(shape(fold([owner(1), failed(2, away), failed(3, away), failed(4, busy), failed(5, away)]))).toEqual([
			"1",
			"[2:error]|[3:error](1)",
			"4:error",
			"5:error",
		]);
	});

	it("folds a routine's trouble only with the same routine's", () => {
		expect(shape(fold([trouble(1, "brief"), trouble(2, "brief")]))).toEqual(["[1]|[2](1)"]);
		expect(shape(fold([trouble(1, "brief"), trouble(2, "digest")]))).toEqual(["1", "2"]);
	});

	it("folds a watch's trouble only with the same watch's", () => {
		expect(shape(fold([watchTrouble(1, "flight"), watchTrouble(2, "flight")]))).toEqual(["[1]|[2](1)"]);
		expect(shape(fold([watchTrouble(1, "flight"), watchTrouble(2, "parcel")]))).toEqual(["1", "2"]);
	});

	it("never folds across a day: each day's line stands over its own failure", () => {
		expect(
			shape(fold([trouble(1, "brief", on(11)), trouble(2, "brief", on(12)), trouble(3, "brief", on(13))])),
		).toEqual(["1", "2", "3"]);
		expect(
			shape(fold([trouble(1, "brief", on(11)), trouble(2, "brief", on(11) + 60_000), trouble(3, "brief", on(12))])),
		).toEqual(["[1]|[2](1)", "3"]);
		// a failed reply carries no time of its own: it is of the day it is drawn in
		const late = { ...owner(3), at: on(12) } as Item;
		const reply = (id: number, at: number) => ({ ...failed(id), at }) as Item;
		expect(
			shape(fold([{ ...owner(1), at: on(11) } as Item, reply(2, on(11)), late, reply(4, on(12)), reply(5, on(12))])),
		).toEqual(["1", "2:error", "3", "[4:error]|[5:error](1)"]);
	});

	it("folds a routine's line and its failure only with the same routine's", () => {
		expect(shape(fold([wake(1, "brief"), failed(2), wake(3, "digest"), failed(4)]))).toEqual([
			"1",
			"2:error",
			"3",
			"4:error",
		]);
		// nor with the same failure that no routine led to
		expect(shape(fold([owner(1), failed(2), wake(3), failed(4)]))).toEqual(["1", "2:error", "3", "4:error"]);
	});

	it("takes a routine's line along while its run still works", () => {
		const working = { busy: true, running: [], thinking: true };
		expect(shape(fold([wake(1), failed(2), wake(3), failed(4)], working))).toEqual([
			"[1,2:error]|[3,4:error](1)",
			"working",
		]);
	});

	it("never folds the daemon's plain notices, which may be about different things in the same words", () => {
		const change = "Couldn't show this agent change: its recorded definition is invalid.";
		expect(shape(fold([notice(1, change), notice(2, change)]))).toEqual(["1", "2"]);
		expect(shape(fold([failed(1), notice(2, change), failed(3)]))).toEqual(["1:error", "2", "3:error"]);
		expect(shape(fold([notice(1), notice(2)]))).toEqual(["1", "2"]);
	});

	it("never folds a message that was not delivered, which has its own Try again", () => {
		expect(shape(fold([failed(1), ...undelivered(2), failed(4)]))).toEqual(["1:error", "2:u2", "4:error"]);
		expect(shape(fold([...undelivered(1), ...undelivered(3)]))).toEqual(["1:u1", "3:u3"]);
	});

	it("leaves a routine's line out of a run once its run said anything, even after its failure", () => {
		expect(shape(fold([failed(1), wake(2), failed(3), answer(4)]))).toEqual(["1:error", "2", "3:error", "4:m4"]);
	});

	it("never calls Stopped a failure", () => {
		const stopped = { id: 3, role: "assistant", text: "", error: "interrupted", at: 3 } as Item;
		expect(shape(fold([owner(1), failed(2), stopped, failed(4)]))).toEqual(["1", "2:error", "3:stopped", "4:error"]);
		// nor two of them the same one: stopping is the owner's own doing, each time
		expect(shape(fold([owner(1), stopped, { ...stopped, id: 4 } as Item]))).toEqual(["1", "3:stopped", "4:stopped"]);
	});

	it("keeps every entry once, in order, with the right count, whatever the chat", () => {
		const item = fc.constantFrom("owner", "failed", "answer", "notice", "wake");
		fc.assert(
			fc.property(fc.array(item, { maxLength: 30 }), (kinds) => {
				const refused = (id: number) => failed(id, "401 unauthorized");
				const make = { owner, failed, refused, answer, notice, wake } as const;
				const items = kinds.map((kind, i) => make[kind](i + 1));
				const segments = view(items, [], IDLE);
				const roles = segmentRoles(segments);
				const folded = failureRuns(segments, (i) => roles[i] ?? "other");
				const flat = folded.flatMap((one) => (one.kind === "one" ? [one.item] : [...one.earlier, ...one.latest]));
				expect(flat).toEqual(segments);
				for (const one of folded) {
					if (one.kind !== "run") continue;
					const all = [...one.earlier, ...one.latest];
					const failures = all.filter((each) => each.kind === "notice");
					// nothing but failures and the lines that led to them, the newest failure last, all saying the same
					expect(all.every((each) => each.kind === "notice" || each.kind === "wake")).toBe(true);
					expect(one.latest.at(-1)?.kind).toBe("notice");
					expect(new Set(failures.map((each) => (each.kind === "notice" ? each.text : ""))).size).toBe(1);
					expect(one.count).toBe(failures.length - 1);
					expect(one.count).toBeGreaterThanOrEqual(1);
				}
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});

describe("a home from alpha.1–12", () => {
	it("says a run that failed as a routine's trouble once, so the same failures still fold", () => {
		expect(shape(fold([owner(1), worked(2), failed(3), trouble(4, "brief")]))).toEqual(["1", "2", "4"]);
		expect(shape(fold([worked(1), failed(2), trouble(3, "brief"), worked(4), failed(5), trouble(6, "brief")]))).toEqual(
			["[1,3]|[4,6](1)"],
		);
	});

	it("hides a quiet run's line up to the owner's words, and what followed them stays", () => {
		expect(shape(fold([worked(1), owner(2), answer(3)]))).toEqual(["2", "3:m3"]);
	});

	it("keeps a live coding session under a quiet run's line, and so the line", () => {
		const session = { task: 9, chat: 10, shownIn: 3, line: 2, state: "waiting" } as HarnessSessionView;
		expect(shape(fold([owner(1), worked(2)], IDLE, { harness: { chat: 3, sessions: [session] } }))).toEqual([
			"1",
			"2",
			"open:harness:9",
		]);
	});
});

describe("a group's failures", () => {
	const n = (entry: number, rest: Partial<GroupNoticeView>): GroupNoticeView => ({ entry, at: entry, ...rest });
	const folded = (log: readonly GroupNoticeView[]) =>
		failureRuns(log, (i) => {
			const same = sameGroupFailure(log[i] as GroupNoticeView);
			return same === undefined ? "other" : { same };
		}).map((one) => (one.kind === "one" ? one.item.entry : `run:${one.latest[0]?.entry}/${one.count}`));
	it("folds a member failing the same way again; another member, another failure, stopped and joins end it", () => {
		expect(
			folded([
				n(1, { agent: "a", failed: "fetch failed" }),
				n(2, { agent: "a", failed: "fetch failed" }),
				n(3, { agent: "a", failed: "fetch failed" }),
				n(4, { agent: "b", failed: "fetch failed" }),
				n(5, { agent: "b", failed: "429" }),
				n(6, { agent: "b", unanswered: true }),
				n(7, { agent: "b", unanswered: true }),
				n(8, { agent: "b", stopped: true }),
				n(9, { agent: "b", unanswered: true }),
				n(10, { agent: "c", added: true }),
			]),
		).toEqual(["run:3/2", 4, 5, "run:7/1", 8, 9, 10]);
	});

	it("never folds two members who didn't answer: each is named", () => {
		expect(folded([n(1, { agent: "a", unanswered: true }), n(2, { agent: "b", unanswered: true })])).toEqual([1, 2]);
	});

	it("never folds across a day", () => {
		expect(
			folded([
				n(1, { agent: "a", failed: "fetch failed", at: on(11) }),
				n(2, { agent: "a", failed: "fetch failed", at: on(12) }),
				n(3, { agent: "a", unanswered: true, at: on(12) }),
				n(4, { agent: "a", unanswered: true, at: on(13) }),
			]),
		).toEqual([1, 2, 3, 4]);
	});
});

it("says the count in words", () => {
	expect(earlierWords(1)).toBe("1 earlier failure");
	expect(earlierWords(4)).toBe("4 earlier failures");
});
