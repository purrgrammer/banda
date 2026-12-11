/**
 * The band's computer in words: one title for each state, every problem the daemon sets has its fix, Start it offered
 * wherever starting again can help and never where only reinstalling can, and no daemon words anywhere.
 */
import { describe, expect, it } from "vitest";
import { COMPUTER_PROBLEMS } from "../../../src/box/problem.ts";
import { computerWords } from "./computer-words.ts";

describe("the band's computer, in words", () => {
	it("says nothing while it is up", () => {
		expect(computerWords({ state: "up" })).toBeUndefined();
	});

	it("says it is starting, and that the first preparation takes minutes", () => {
		expect(computerWords({ state: "starting" })).toEqual({ title: "The band's computer is starting…" });
		expect(computerWords({ state: "building" })).toEqual({
			title: "Preparing the band's computer…",
			detail: "A few minutes, the first time.",
		});
	});

	it("names each problem's fix", () => {
		const off = (problem: (typeof COMPUTER_PROBLEMS)[number]) => computerWords({ state: "offline", problem });
		expect(off("docker-missing")).toEqual({
			title: "The band's computer is off",
			detail: "Install Docker Desktop.",
			action: "Start it",
		});
		expect(off("docker-stopped")).toEqual({
			title: "The band's computer is off",
			detail: "Start Docker Desktop.",
			action: "Start it",
		});
		expect(off("docker-denied")?.detail).toBe("Let your account use Docker, then sign in again.");
		expect(off("docker-old")?.detail).toBe("Update Docker Desktop.");
		expect(off("no-kvm")?.detail).toBe("Turn on virtualization and give your account KVM access.");
		expect(off("taken")?.detail).toBe("Another banda is using it. Close it.");
		expect(off("bundle-missing")).toEqual({ title: "The band's computer is off", detail: "Reinstall banda." });
		expect(off("bundle-corrupt")).toEqual({ title: "The band's computer is off", detail: "Reinstall banda." });
		expect(off("failed")).toEqual({
			title: "The band's computer is off",
			detail: "It could not start.",
			action: "Start it",
		});
	});

	it("gives every problem one short sentence or two, and Start it unless only reinstalling helps", () => {
		for (const problem of COMPUTER_PROBLEMS) {
			const words = computerWords({ state: "offline", problem });
			expect(words?.title).toBe("The band's computer is off");
			expect(words?.detail).toMatch(/^[A-Z][^:]{3,60}\.$/);
			expect(words?.action).toBe(problem.startsWith("bundle-") ? undefined : "Start it");
		}
	});

	it("says an offline computer with no code could not start", () => {
		expect(computerWords({ state: "offline" })).toEqual(computerWords({ state: "offline", problem: "failed" }));
	});
});
