/**
 * What a face, a row and a pinned tile say of an agent: whether it works (the face moves) and whether something of its
 * waits on the owner (the dot and the words), told apart so neither hides the other.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { faceLabel, faceOf, LOOKS, lookOf, moves, rowLabel, stackLabel, stackOrder, tileMark } from "./face-words.ts";
import type { FaceState } from "./types.ts";

const state = fc.constantFrom<FaceState>("idle", "thinking", "working", "waiting", "failed", "said");
const ask = fc.option(fc.constantFrom("Book the 9:15?", "a change to its routines"), { nil: undefined });
const row = fc.record(
	{ name: fc.constantFrom("Mara", "Otto"), state, ask, unread: fc.nat(3) },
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
	it("move the face exactly while working, and carry the dot exactly while something waits on the owner", () => {
		fc.assert(
			fc.property(row, (one) => {
				const face = faceOf(one);
				expect(face.state === "working").toBe(one.state === "working");
				expect(face.waiting).toBe(one.ask !== undefined || one.state === "waiting");
				// at work with something waiting: both, the face moving and the dot
				if (one.state === "working" && one.ask !== undefined) expect(face).toEqual({ state: "working", waiting: true });
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("say what waits and what is unread in their words, and a tile shows unread in the dot's place", () => {
		fc.assert(
			fc.property(row, fc.boolean(), (one, pinned) => {
				const words = rowLabel(one, pinned);
				expect(words.includes(`waiting on you: ${one.ask}`)).toBe(one.ask !== undefined);
				expect(words.includes("unread")).toBe((one.unread ?? 0) > 0);
				expect(words.includes("pinned")).toBe(pinned);
				const mark = tileMark(one);
				if ((one.unread ?? 0) > 0) expect(mark).toBe("unread");
				else expect(mark).toBeUndefined();
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
