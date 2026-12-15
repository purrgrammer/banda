/**
 * banda's own states draw a finite pose at every moment, and hold one pose under less motion: the library calls them
 * every frame and draws them as stills, so a state that moved or broke there would shake or blank a face.
 */
import fc from "fast-check";
import { BASE_PITCH, computePose, MOOD_MS, moodProgress, type Pose } from "open-bot-avatar";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { ASKING, DOZING, FAILED, NOD, QUESTION, SLUMPED, STILL } from "./states.ts";

const numbers = (pose: object) => Object.values(pose).flatMap((value) => (typeof value === "number" ? [value] : []));

const own = fc.constantFrom(ASKING, SLUMPED, QUESTION, FAILED, NOD, DOZING, STILL);

/** A pose as it is drawn: a mark by what its parts are, since a state may lay it out anew every frame. */
const drawn = (pose: Pose, still: boolean) => ({
	...pose,
	marks: pose.marks.map(({ mark, weight }) => ({ weight, parts: mark.parts({ unit: 50, time: 0, still }) })),
});

describe("banda's own states", () => {
	it("draw a finite pose at any moment, glad or not", () => {
		fc.assert(
			fc.property(
				own,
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
			fc.property(own, fc.nat(1_000), fc.double({ min: 0, max: 600, noNaN: true }), (state, seed, time) => {
				const at = (when: number) =>
					drawn(computePose({ seed, time: when, state, stateAge: when, reducedMotion: true }), true);
				expect(at(time)).toEqual(at(0));
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("leave a glad agent its smile, whatever it does", () => {
		fc.assert(
			fc.property(
				fc.constantFrom(ASKING, SLUMPED, NOD, DOZING),
				fc.double({ min: 0, max: 60, noNaN: true }),
				(state, age) => {
					const pose = computePose({ seed: 1, time: age, state, mood: "happy", stateAge: age, reducedMotion: false });
					expect(pose.eyes).toEqual({ arc: 1, slit: 0 });
				},
			),
			{ numRuns: pbtRuns(50) },
		);
	});

	// positive pitch turns a face up: a nod the other way round, or one spent while the look before it still eases out,
	// is none
	it("nods its chin down far enough to be seen, once the look before it has given way", () => {
		const pitches = Array.from({ length: 60 }, (_, frame) => {
			const age = frame / 40;
			const t = Math.min(1, (age * 1000) / MOOD_MS);
			const from = { state: "idle" as const, mood: "neutral" as const };
			const blend = t < 1 ? { blend: { from, t: moodProgress(age * 1000) } } : {};
			return computePose({
				seed: 1,
				time: 5 + age,
				state: NOD,
				mood: "happy",
				stateAge: age,
				reducedMotion: false,
				...blend,
			}).pitch;
		});
		expect(Math.min(...pitches)).toBeLessThan(BASE_PITCH - 0.3);
	});

	it("rest, still, in the very pose of idle's drawing, so a face goes still and wakes with nothing seen to jump", () => {
		const at = (state: typeof STILL | "idle", reducedMotion: boolean) =>
			computePose({ seed: 1, time: 7, state, stateAge: 3, reducedMotion });
		expect(at(STILL, false)).toEqual(at("idle", true));
	});

	it("play the '!' from its start whenever it shows, whatever the page's clock says", () => {
		const bar = (time: number, stateAge: number) => {
			const [shown] = computePose({ seed: 1, time, state: FAILED, stateAge, reducedMotion: false }).marks;
			return shown?.mark.parts({ unit: 50, time, still: false })[0]?.y;
		};
		expect(bar(100, 0.6)).toBe(bar(101.3, 0.6));
		expect(bar(100, 0.6)).not.toBe(bar(100, 0));
	});
});
