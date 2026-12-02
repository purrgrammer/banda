/**
 * An open ask keeps its card while history arrives around it: the feed keys it by its wait, never by the entry it sits
 * at, and it stands in a run of its own, so neither its item nor its run remounts, and what the owner typed or ticked on
 * it stays. Another ask is another card.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Item, ShownWait } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { type Segment, view } from "../lib/chat.ts";
import { itemKeyOf } from "./feed-runs.ts";

const IDLE = { busy: false, running: [], thinking: false };
const ask = { type: "question" as const, question: "Tea or coffee?", options: ["tea", "coffee"] };
const asked = (id: number): Item[] => [
	{ id, role: "user", text: "drink?", at: 1 } as Item,
	{
		id: id + 1,
		role: "assistant",
		text: "",
		at: 2,
		calls: [{ id: "q1", name: "ask_user", args: { question: ask.question, options: ask.options } }],
	} as Item,
];
const keyOfAsk = (segments: readonly Segment[]) =>
	segments.filter((segment) => segment.kind === "question").map(itemKeyOf);

describe("an open ask in the feed", () => {
	it("keeps one key, alone in its run, whether its history arrived or not and wherever it sits; another wait changes it", () => {
		const wait = fc.stringMatching(/^[a-z0-9]{10}$/);
		fc.assert(
			fc.property(wait, wait, fc.integer({ min: 1, max: 500 }), (first, second, at) => {
				const open = (key: string): ShownWait => ({ key, chat: 1, ask, deadline: 9, call: "q1" });
				const before = keyOfAsk(view([], [open(first)], IDLE));
				const after = keyOfAsk(view(asked(at), [open(first)], IDLE));
				expect(before).toEqual([{ key: `wait:${first}`, alone: true }]);
				expect(after).toEqual(before);
				const other = keyOfAsk(view(asked(at), [open(second)], IDLE));
				expect(other[0]?.key === before[0]?.key).toBe(first === second);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("once answered, is keyed by its entry and joins the run of its side", () => {
		const answered = view(
			[...asked(1), { id: 3, role: "wait", ask, call: "q1", outcome: "answered", answer: ["tea"], at: 3 } as Item],
			[],
			IDLE,
		);
		const [row] = answered.filter((segment) => segment.kind === "question");
		expect(row && itemKeyOf(row)).toEqual({ key: row?.key, alone: false });
	});
});
