/**
 * The band's computer in words: one title for each state, every problem the daemon sets has its fix, Start it offered
 * wherever starting again can help and never where only reinstalling can; a press that came back off is said as an
 * attempt that failed; a press the daemon could not be asked says why, never rejects, and what a press came to goes
 * once the state changes.
 */
import { describe, expect, it } from "vitest";
import { COMPUTER_PROBLEMS } from "../../../src/box/problem.ts";
import type { ComputerView } from "../../../src/server/api.ts";
import { computerWords, outcomeAfter, pressStart, shownComputer } from "./computer-words.ts";
import { Refused } from "./refusals.ts";

const off = (problem: (typeof COMPUTER_PROBLEMS)[number]) => computerWords({ state: "offline", problem });

describe("the band's computer, in words", () => {
	it("says nothing while it is up", () => {
		expect(computerWords({ state: "up" })).toBeUndefined();
	});

	it("says it is starting, and that the first preparation takes minutes", () => {
		expect(computerWords({ state: "starting" })).toEqual({
			title: "The band's computer is starting…",
			state: "Starting…",
		});
		expect(computerWords({ state: "building" })).toEqual({
			title: "Preparing the band's computer…",
			state: "Preparing…",
			detail: "A few minutes, the first time.",
		});
	});

	it("names each problem's fix, true of Docker on a Mac and on Linux alike", () => {
		expect(off("docker-missing")).toEqual({
			title: "The band's computer is off",
			state: "Off",
			detail: "Install Docker.",
			action: "Start it",
		});
		expect(off("docker-stopped")?.detail).toBe("Start Docker.");
		expect(off("docker-denied")?.detail).toBe("Let your account use Docker, then log out and back in.");
		expect(off("docker-old")?.detail).toBe("Update Docker.");
		expect(off("no-kvm")?.detail).toBe("Turn on virtualization and give your account KVM access.");
		expect(off("bundle-missing")).toEqual({
			title: "The band's computer is off",
			state: "Off",
			detail: "Reinstall banda.",
		});
		expect(off("bundle-corrupt")).toEqual(off("bundle-missing"));
		expect(off("restart")).toEqual({ title: "The band's computer is off", state: "Off", detail: "Restart banda." });
		expect(off("no-space")).toMatchObject({ detail: "Free up some disk space.", action: "Start it" });
		expect(off("failed")).toMatchObject({ detail: "It could not start.", action: "Start it" });
	});

	it("gives every problem one short sentence, and Start it unless only reinstalling helps", () => {
		for (const problem of COMPUTER_PROBLEMS) {
			const words = off(problem);
			expect(words?.title).toBe("The band's computer is off");
			expect(words?.detail).toMatch(/^[A-Z][^:]{3,60}\.$/);
			expect(words?.detail).not.toMatch(/Desktop|sign in/i);
			// only what the owner does outside banda first mends these: reinstalling it, or restarting it
			expect(words?.action).toBe(problem.startsWith("bundle-") || problem === "restart" ? undefined : "Start it");
		}
	});

	it("says an offline computer with no code could not start", () => {
		expect(computerWords({ state: "offline" })).toEqual(off("failed"));
	});

	it("says a press that came back off as an attempt that failed, with the same fix", () => {
		expect(computerWords({ state: "offline", problem: "docker-stopped" }, { tried: true })).toEqual({
			title: "The band's computer is still off",
			state: "Still off",
			detail: "Start Docker.",
			action: "Start it",
		});
		expect(computerWords({ state: "starting" }, { tried: true })?.state).toBe("Starting…");
	});
});

describe("pressing Start it", () => {
	const view: ComputerView = {
		state: "offline",
		problem: "failed",
		box: "microvm",
		network: "guarded",
		browser: { state: "idle" },
	};

	it("gives the computer as the attempt left it", async () => {
		expect(await pressStart(async () => view)).toEqual({ view });
	});

	it("never rejects: a refusal is the daemon's reason, anything else that banda did not answer", async () => {
		expect(await pressStart(() => Promise.reject(new Refused("There is no computer to start here.", 409)))).toEqual({
			refused: "There is no computer to start here.",
		});
		expect(await pressStart(() => Promise.reject(new TypeError("Failed to fetch")))).toEqual({
			refused: "banda did not answer. Try again.",
		});
	});

	it("keeps what a press came to while the stream says off or still starting, and drops it once up or preparing", () => {
		const outcome = { refused: "banda did not answer. Try again." };
		expect(outcomeAfter(outcome, "offline")).toBe(outcome);
		expect(outcomeAfter(outcome, "starting")).toBe(outcome);
		for (const state of ["building", "up"] as const) expect(outcomeAfter(outcome, state)).toBeUndefined();
	});

	it("shows the attempt's answer while the stream still says starting, and the stream once it says anything else", () => {
		const { problem: _, ...rest } = view;
		const starting: ComputerView = { ...rest, state: "starting" };
		const up: ComputerView = { ...starting, state: "up" };
		expect(shownComputer(starting, { view })).toBe(view);
		expect(shownComputer(view, { view: up })).toBe(view);
		expect(shownComputer(up, { view })).toBe(up);
		expect(shownComputer(starting, undefined)).toBe(starting);
		expect(shownComputer(starting, { refused: "x" })).toBe(starting);
	});
});
