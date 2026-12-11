/**
 * What a face, a row and a pinned tile say of an agent: whether it works (the face moves) and whether something of its
 * waits on the owner (the ask's chip and the words), told apart so neither hides the other.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import {
	chipsOf,
	faceLabel,
	faceOf,
	LOOKS,
	lookOf,
	moves,
	rowLabel,
	stackLabel,
	stackOrder,
	tileMark,
} from "./face-words.ts";
import type { FaceState } from "./types.ts";

const state = fc.constantFrom<FaceState>("idle", "thinking", "working", "waiting", "failed", "said");
const ask = fc.option(fc.constantFrom("Book the 9:15?", "a change to its routines"), { nil: undefined });
const row = fc.record(
	{ name: fc.constantFrom("Mara", "Otto"), state, ask, asks: fc.nat(3), unread: fc.nat(3), reactions: fc.nat(3) },
	{ requiredKeys: ["name"] },
);

describe("a face", () => {
	it("draws every look of banda's as a library state of its own, so no two looks read alike", () => {
		const looks = LOOKS.map((each) => each.look);
		expect(new Set(looks).size).toBe(looks.length);
		expect(new Set(LOOKS.map((each) => each.drawn)).size).toBe(looks.length);
		for (const look of ["idle", "thinking", "working", "waiting", "failed", "said"] as const)
			expect(looks).toContain(look);
	});

	it("shows its state as the library names it, moves unless idle and not glad, and names only what the owner must know", () => {
		fc.assert(
			fc.property(state, fc.boolean(), fc.boolean(), fc.boolean(), (at, waiting, paused, glad) => {
				const look = lookOf(at, glad);
				const entry = LOOKS.find((each) => each.look === at);
				expect(look).toEqual({
					state: entry?.drawn,
					mood: glad ? "happy" : "neutral",
					...(entry?.rest === undefined ? {} : { rest: entry.rest }),
				});
				// news that lasts until read plays once: a row of unread routines does not keep spinning
				if (at === "said") expect(look.rest).toBe("idle");
				expect(moves(look)).toBe(at !== "idle" || glad);
				const words = faceLabel("Otto", at, waiting, paused).split(", ");
				expect(words[0]).toBe("Otto");
				expect(words.includes("working")).toBe(at === "working" || at === "thinking");
				expect(words.includes("failed")).toBe(at === "failed");
				expect(words.includes("said something new")).toBe(at === "said");
				expect(words.includes("waiting on you")).toBe(waiting || at === "waiting");
				expect(words.includes("routines paused")).toBe(paused);
				expect(words).not.toContain("glad");
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("in a group's stack, puts working members first, keeps the rest in order, and names who works", () => {
		const member = fc.record({ name: fc.constantFrom("A", "B", "C", "D"), state, paused: fc.boolean() });
		fc.assert(
			fc.property(fc.array(member, { maxLength: 6 }), fc.boolean(), (faces, awaiting) => {
				const ordered = stackOrder(faces);
				const atWork = (who: { state: FaceState }) => who.state === "working" || who.state === "thinking";
				const working = faces.filter(atWork);
				expect(ordered.slice(0, working.length)).toEqual(working);
				expect(ordered.slice(working.length)).toEqual(faces.filter((who) => !atWork(who)));
				const words = stackLabel("Trip", faces, awaiting);
				expect(words.startsWith(`Trip: ${faces.map((who) => who.name).join(", ")}`)).toBe(true);
				expect(words.includes("; waiting on you")).toBe(awaiting || faces.some((who) => who.state === "waiting"));
				expect(words.includes(" working")).toBe(working.length > 0);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("a row and a pinned tile", () => {
	it("move the face exactly while working, and wait exactly while something waits on the owner", () => {
		fc.assert(
			fc.property(row, (one) => {
				const face = faceOf(one);
				expect(face.state === "working").toBe(one.state === "working");
				expect(face.waiting).toBe(one.ask !== undefined || one.state === "waiting");
				// at work with something waiting: both, the face moving and the ask
				if (one.state === "working" && one.ask !== undefined) expect(face).toEqual({ state: "working", waiting: true });
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("say what waits, what is unread and the reactions in their words", () => {
		fc.assert(
			fc.property(row, fc.boolean(), (one, pinned) => {
				const words = rowLabel({ ...one, excerpt: "Saturday works", by: "Sancho", time: "9:58" }, pinned);
				// a screen reader hears the label in place of the row: it must still say the newest words and when
				expect(words).toContain("Sancho: Saturday works, 9:58");
				expect(words.includes(`waiting on you: ${one.ask}`)).toBe(one.ask !== undefined);
				// the ask's words once, even when they are also the newest words
				if (one.ask !== undefined)
					expect(rowLabel({ ...one, excerpt: one.ask }, pinned).split(one.ask).length - 1).toBe(1);
				expect(words.includes("unread")).toBe((one.unread ?? 0) > 0);
				expect(words.includes("reaction")).toBe((one.reactions ?? 0) > 0);
				expect(words.includes("pinned")).toBe(pinned);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("chip a row with exactly the kinds present, ask then reaction then the unread count, counts capped at 99+", () => {
		const big = fc.record(
			{ name: fc.constant("Mara"), state, ask, asks: fc.nat(150), unread: fc.nat(150), reactions: fc.nat(150) },
			{ requiredKeys: ["name"] },
		);
		fc.assert(
			fc.property(fc.oneof(row, big), (one) => {
				const chips = chipsOf(one);
				const asks = faceOf(one).waiting ? Math.max(1, one.asks ?? 1) : 0;
				const n = { ask: asks, reaction: one.reactions ?? 0, unread: one.unread ?? 0 };
				const shown = (["ask", "reaction", "unread"] as const).filter((kind) => n[kind] > 0);
				expect(chips.map((chip) => chip.kind)).toEqual(shown);
				const drawn = (count: number) => (count > 99 ? "99+" : String(count));
				// the unread count always; an ask's or a reaction's from two
				for (const chip of chips)
					expect(chip.count).toBe(chip.kind === "unread" || n[chip.kind] > 1 ? drawn(n[chip.kind]) : undefined);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("mark a pinned tile once: an ask, else the unread count, else a reaction", () => {
		fc.assert(
			fc.property(row, (one) => {
				const mark = tileMark(one)?.kind;
				const unread = (one.unread ?? 0) > 0;
				expect(mark).toBe(
					faceOf(one).waiting ? "ask" : unread ? "unread" : (one.reactions ?? 0) > 0 ? "reaction" : undefined,
				);
				// the tile's mark is the row's chip of the same kind
				const chip = chipsOf(one).find((each) => each.kind === mark);
				if (mark !== undefined) expect(tileMark(one)).toEqual(chip);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
