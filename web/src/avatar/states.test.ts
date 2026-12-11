/**
 * banda's own states draw a finite pose at every moment, and hold one pose under less motion: the library calls them
 * every frame and draws them as stills, so a state that moved or broke there would shake or blank a face.
 */
import fc from "fast-check";
import { computePose } from "open-bot-avatar";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { ASKING, DOZING, NOD, QUESTION, SLUMPED } from "./states.ts";

const numbers = (pose: object) => Object.values(pose).flatMap((value) => (typeof value === "number" ? [value] : []));

describe("banda's own states", () => {
	it("draw a finite pose at any moment, glad or not", () => {
		fc.assert(
			fc.property(
				fc.constantFrom(ASKING, SLUMPED, QUESTION, NOD, DOZING),
				fc.nat(1_000),
				fc.double({ min: 0, max: 600, noNaN: true }),
				fc.constantFrom("neutral" as const, "happy" as const),
				(state, seed, time, mood) => {
					const pose = computePose({ seed, time, state, mood, stateAge: time, reducedMotion: false });
					for (const value of numbers(pose)) expect(Number.isFinite(value)).toBe(true);
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("hold one pose under less motion, whenever it is drawn", () => {
		fc.assert(
			fc.property(
				fc.constantFrom(ASKING, SLUMPED, QUESTION, NOD, DOZING),
				fc.nat(1_000),
				fc.double({ min: 0, max: 600, noNaN: true }),
				(state, seed, time) => {
					const at = (when: number) => computePose({ seed, time: when, state, stateAge: when, reducedMotion: true });
					expect(at(time)).toEqual(at(0));
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});
});
