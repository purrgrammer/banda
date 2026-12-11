/**
 * The computer in the chat: silent while it is up and its browser is not busy; otherwise one notice that says what it
 * is doing, why when it is off, how far a download is, and the one thing the owner can do. And the agent's first words
 * and starters promise reading the web only while the computer can.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BrowserPreparation } from "../../../src/box/browser-preparation.ts";
import { defaultAvatarFace } from "../../../src/core/avatar-face.ts";
import type { ComputerView } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { bandRows } from "../app/band.ts";
import { firstStarters, firstWords } from "../app/first-words.ts";
import { computerNotice, computerReady } from "./computer-notice.ts";

const browser: fc.Arbitrary<BrowserPreparation> = fc.oneof(
	fc.constantFrom({ state: "unavailable" }, { state: "idle" }, { state: "ready" } as const),
	fc.record({ state: fc.constant("preparing" as const), phase: fc.constantFrom("checking", "starting" as const) }),
	fc
		.record({ total: fc.integer({ min: 1, max: 1_000_000_000 }), part: fc.double({ min: 0, max: 1, noNaN: true }) })
		.map(({ total, part }) => ({
			state: "preparing" as const,
			phase: "downloading" as const,
			total,
			received: Math.floor(total * part),
		})),
	fc.record({
		state: fc.constant("failed" as const),
		problem: fc.constantFrom("download-unavailable", "download-failed", "integrity", "startup" as const),
	}),
);
const computer = fc
	.record({
		state: fc.constantFrom("starting", "building", "up", "offline") as fc.Arbitrary<ComputerView["state"]>,
		why: fc.string(),
		browser,
	})
	.map(({ why, ...rest }) => (rest.state === "offline" ? { ...rest, why } : rest));

const at = (state: ComputerView["state"], extra: Partial<ComputerView> = {}) => ({
	state,
	browser: { state: "idle" } as BrowserPreparation,
	...extra,
});

describe("the computer's notice in the chat", () => {
	it("says nothing while the computer is up and its browser idle, ready or not there, or before it is known", () => {
		expect(computerNotice(undefined, "Sancho")).toBeUndefined();
		for (const state of ["idle", "ready", "unavailable"] as const)
			expect(computerNotice(at("up", { browser: { state } }), "Sancho")).toBeUndefined();
	});

	it("says something whenever the computer is not up, or its browser is preparing or failed", () => {
		fc.assert(
			fc.property(computer, (each) => {
				const notice = computerNotice(each, "Sancho");
				const busy = each.browser.state === "preparing" || each.browser.state === "failed";
				expect(notice !== undefined).toBe(each.state !== "up" || busy);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("says whose computer is starting or being prepared, as a wait with nothing to press", () => {
		expect(computerNotice(at("starting"), "Sancho")).toEqual({
			title: "Sancho's computer is starting…",
			fault: false,
		});
		const building = computerNotice(at("building"), "the band");
		expect(building?.title).toBe("The band's computer is being prepared…");
		expect(building?.detail).toContain("several minutes");
		expect(building?.action).toBeUndefined();
	});

	it("says the computer is off with banda's why, what that costs the chat, and Settings to act", () => {
		const off = computerNotice(at("offline", { why: "The bundled computer is missing. Reinstall banda." }), "Sancho");
		expect(off?.title).toBe("Sancho's computer is off");
		expect(off?.fault).toBe(true);
		expect(off?.action).toBe("settings");
		expect(off?.detail?.split("\n")[0]).toBe("The bundled computer is missing. Reinstall banda.");
		expect(off?.detail).toContain("can't open pages, run commands or keep files");
		// no why: the cost alone, never an empty line
		expect(
			computerNotice(at("offline", { why: " " }), "Sancho")?.detail?.startsWith("Until it starts, Sancho can talk"),
		).toBe(true);
	});

	it("shows a browser download's progress in MB, and offers Retry only when the browser failed", () => {
		const downloading = computerNotice(
			at("up", { browser: { state: "preparing", phase: "downloading", received: 12_300_000, total: 389_000_000 } }),
			"Sancho",
		);
		expect(downloading?.title).toBe("Downloading Sancho's browser…");
		expect(downloading?.download).toEqual({ received: 12_300_000, total: 389_000_000, words: "12.3 of 389.0 MB" });
		expect(downloading?.action).toBeUndefined();
		const failed = computerNotice(at("up", { browser: { state: "failed", problem: "download-failed" } }), "Sancho");
		expect(failed).toMatchObject({ action: "retry", fault: true, detail: expect.stringContaining("could not finish") });
	});

	it("puts the browser aside while the computer is not up: the computer comes first", () => {
		fc.assert(
			fc.property(computer, (each) => {
				const notice = computerNotice(each, "Sancho");
				if (each.state !== "up") expect(notice?.title).toContain("computer");
				if (each.state !== "up") expect(notice?.action).not.toBe("retry");
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});

describe("what an empty chat promises", () => {
	it("counts the computer ready only when it is up, or not known yet", () => {
		expect(computerReady(undefined)).toBe(true);
		expect(computerReady({ state: "up" })).toBe(true);
		for (const state of ["starting", "building", "offline"] as const) expect(computerReady({ state })).toBe(false);
	});

	it("promises reading the web only while the computer is up, and says it comes once it is", () => {
		expect(firstWords("Sancho")).toContain("I can read the web, write");
		const waiting = firstWords("Sancho", undefined, false);
		expect(waiting).not.toContain("I can read the web, write");
		expect(waiting).toContain("read the web too once my computer is up");
		// an agent without the web never mentions it, up or not
		expect(firstWords("Otto", ["read"], false)).not.toContain("web");
	});

	it("offers no starter that needs the web while the computer is not up", () => {
		const web = /news|weather/;
		expect(firstStarters(undefined).some((each) => web.test(each))).toBe(true);
		expect(firstStarters(undefined, false).some((each) => web.test(each))).toBe(false);
		expect(firstStarters(undefined, false).length).toBeGreaterThan(1);
	});

	it("gives the band's row of an agent that said nothing yet the same first words its chat shows", () => {
		const sancho = { id: "sancho", name: "Sancho", face: defaultAvatarFace() };
		const excerpt = (ready: boolean) => bandRows([sancho], [], [], false, 0, [], [], [], ready)[0]?.excerpt;
		expect(excerpt(true)).toBe(firstWords("Sancho"));
		expect(excerpt(false)).toBe(firstWords("Sancho", undefined, false));
	});
});
