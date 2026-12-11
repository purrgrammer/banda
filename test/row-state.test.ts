/**
 * A row's face once nothing runs or waits: `failed` while the chat's newest turn ended in a failure the owner must act
 * on, `said` while a routine's run spoke unread; the owner's own word or stop answers both.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ROUTINE_SAID, TROUBLE } from "../src/core/routines.ts";
import type { Item } from "../src/server/api.ts";
import { failedMembers, type Mark, markOf, rowState } from "../src/server/row-state.ts";
import { pbtRuns } from "./pbt.ts";

const kinds = ["owner", "stopped", "failed", "answered", "said", "routineFailed"] as const;
/** Marks newest first, with entry ids that fall as they go back. */
const marks = fc
	.array(fc.record({ kind: fc.constantFrom(...kinds), routine: fc.constantFrom("a", "b") }), { maxLength: 12 })
	.map((drawn) =>
		drawn.map(({ kind, routine }, index): Mark => {
			const entry = 100 - index * 2;
			return kind === "routineFailed" ? { entry, kind, routine } : { entry, kind };
		}),
	);

describe("a row's face", () => {
	it("is failed by the newest turn's failure, said by an unread run's words, and answered by the owner", () => {
		fc.assert(
			fc.property(marks, fc.integer({ min: 70, max: 110 }), fc.boolean(), (newest, read, aFails) => {
				const failing = (routine: string) => routine === "a" && aFails;
				const got = rowState(newest, read, failing);
				const since = newest.slice(
					0,
					((at) => (at === -1 ? newest.length : at))(
						newest.findIndex((mark) => mark.kind === "owner" || mark.kind === "stopped"),
					),
				);
				const failed = (mark: Mark) =>
					mark.kind === "failed" || (mark.kind === "routineFailed" && failing(mark.routine));
				const newestEnd = since.find((mark) => failed(mark) || mark.kind === "answered" || mark.kind === "said");
				const fails = newestEnd !== undefined && failed(newestEnd);
				const spoke = !fails && since.some((mark) => mark.kind === "said" && mark.entry > read);
				expect(got).toBe(fails ? "failed" : spoke ? "said" : undefined);
				// the owner writing (or stopping it) clears the face, whatever came before
				expect(rowState([{ entry: 200, kind: "owner" }, ...newest], read, failing)).toBeUndefined();
				// opening the chat past everything clears `said`, never `failed`
				expect(rowState(newest, 1_000, failing)).toBe(got === "failed" ? "failed" : undefined);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("reads a turn's end from the entry as the feed does", () => {
		const reply = (more: Partial<Extract<Item, { role: "assistant" }>>): Item =>
			({ id: 7, role: "assistant", text: "", stop: "stop", ...more }) as Item;
		const kind = (entry: string, item: Item) => markOf({ kind: entry }, item)?.kind;
		expect(kind("banda.assistant", reply({ stop: "error", error: "OAuth refresh failed" }))).toBe("failed");
		expect(kind("banda.assistant", reply({ stop: "aborted", error: "interrupted" }))).toBe("stopped");
		expect(kind("banda.assistant", reply({ stop: "length", calls: [{ id: "c", name: "read", args: {} }] }))).toBe(
			"failed",
		);
		expect(kind("banda.assistant", reply({ stop: "length" }))).toBe("answered");
		expect(kind(ROUTINE_SAID, reply({ stop: undefined }))).toBe("said");
		const trouble = (trouble: "failed" | "stalled") =>
			({
				id: 8,
				role: "notice",
				text: "",
				routine: { routine: "r", description: "", at: 0, trouble, why: "", due: 0 },
			}) as Item;
		expect(markOf({ kind: TROUBLE }, trouble("failed"))).toEqual({ entry: 8, kind: "routineFailed", routine: "r" });
		expect(markOf({ kind: TROUBLE }, trouble("stalled"))).toBeUndefined();
	});

	it("blocks a group's member whose newest run there failed, until it speaks or the owner writes", () => {
		const said = (entry: number, agent?: string) => ({
			entry,
			message: { author: agent === undefined ? { owner: true } : { agent } },
		});
		const failed = (entry: number, agent: string) => ({ entry, notice: { agent, failed: "no", at: 0 } });
		const log = [failed(1, "ana"), said(2), failed(3, "mara"), failed(4, "sancho"), said(5, "sancho")];
		expect(failedMembers(log as never)).toEqual(["mara"]);
	});
});
