/**
 * Failures one after another fold into one: the newest in full, the count of the ones before it behind a control. A
 * single failure stands as it did, and the owner's words, an answer or a card end a run.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Item } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import type { GroupNoticeView } from "./api.ts";
import { type Segment, view } from "./chat.ts";
import { earlierWords, type Folded, failureRuns, isGroupFailure, segmentRoles } from "./failure-runs.ts";

const IDLE = { busy: false, running: [], thinking: false };
const owner = (id: number, text = "hi"): Item => ({ id, role: "user", text, at: id }) as Item;
const failed = (id: number): Item => ({ id, role: "assistant", text: "", error: "fetch failed", at: id }) as Item;
const answer = (id: number): Item =>
	({
		id,
		role: "assistant",
		text: "",
		at: id,
		calls: [{ id: `m${id}`, name: "message_user", args: { text: "Here it is" } }],
	}) as Item;
const notice = (id: number): Item => ({ id, role: "notice", text: "Mara didn't answer.", at: id }) as Item;
const wake = (id: number): Item => ({ id, role: "wake", text: "Brief", routine: "brief", at: id }) as Item;

const fold = (items: readonly Item[]) => {
	const segments = view(items, [], IDLE);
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
		const folded = fold([owner(1), failed(2), failed(3), notice(4)]);
		expect(shape(folded)).toEqual(["1", "[2:error,3:error]|[4](2)"]);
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

	it("never calls Stopped a failure", () => {
		const stopped = { id: 3, role: "assistant", text: "", error: "interrupted", at: 3 } as Item;
		expect(shape(fold([owner(1), failed(2), stopped, failed(4)]))).toEqual(["1", "2:error", "3:stopped", "4:error"]);
	});

	it("keeps every entry once, in order, with the right count, whatever the chat", () => {
		const item = fc.constantFrom("owner", "failed", "answer", "notice", "wake");
		fc.assert(
			fc.property(fc.array(item, { maxLength: 30 }), (kinds) => {
				const make = { owner, failed, answer, notice, wake } as const;
				const items = kinds.map((kind, i) => make[kind](i + 1));
				const segments = view(items, [], IDLE);
				const roles = segmentRoles(segments);
				const folded = failureRuns(segments, (i) => roles[i] ?? "other");
				const flat = folded.flatMap((one) => (one.kind === "one" ? [one.item] : [...one.earlier, ...one.latest]));
				expect(flat).toEqual(segments);
				for (const one of folded) {
					if (one.kind !== "run") continue;
					const all = [...one.earlier, ...one.latest];
					// nothing but failures and the lines that led to them, the newest failure last
					expect(all.every((each) => each.kind === "notice" || each.kind === "wake")).toBe(true);
					expect(one.latest.at(-1)?.kind).toBe("notice");
					expect(one.count).toBe(all.filter((each) => each.kind === "notice").length - 1);
					expect(one.count).toBeGreaterThanOrEqual(1);
				}
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});

describe("a group's failures", () => {
	const n = (entry: number, rest: Partial<GroupNoticeView>): GroupNoticeView => ({ entry, at: entry, ...rest });
	it("folds members failing one after another; stopped and joins are not failures", () => {
		const log = [
			n(1, { agent: "a", failed: "fetch failed" }),
			n(2, { agent: "b", unanswered: true }),
			n(3, { agent: "c", failed: "429" }),
			n(4, { agent: "a", stopped: true }),
			n(5, { agent: "b", failed: "429" }),
			n(6, { agent: "c", added: true }),
		];
		const folded = failureRuns(log, (i) => (isGroupFailure(log[i] as GroupNoticeView) ? "failure" : "other"));
		expect(
			folded.map((one) => (one.kind === "one" ? one.item.entry : `run:${one.latest[0]?.entry}/${one.count}`)),
		).toEqual(["run:3/2", 4, 5, 6]);
	});
});

it("says the count in words", () => {
	expect(earlierWords(1)).toBe("1 earlier failure");
	expect(earlierWords(4)).toBe("4 earlier failures");
});
