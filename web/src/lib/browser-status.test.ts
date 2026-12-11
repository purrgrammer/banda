/**
 * The computer's browser in Settings: preparing runs only when the owner asks, offered only while the computer is up
 * and the browser idle or failed (as Retry); its download reads "x of y MB"; and nothing is said of pages where there
 * is no browser to run them.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BrowserPreparation } from "../../../src/box/browser-preparation.ts";
import type { ComputerView } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { browserStatus } from "./browser-status.ts";

const browser: fc.Arbitrary<BrowserPreparation> = fc.oneof(
	fc.constantFrom({ state: "unavailable" }, { state: "idle" }, { state: "ready" } as const),
	fc.record({ state: fc.constant("preparing" as const), phase: fc.constantFrom("checking", "starting" as const) }),
	fc
		.record({ total: fc.integer({ min: 1, max: 400_000_000 }), part: fc.double({ min: 0, max: 1, noNaN: true }) })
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
const computer = fc.record({
	state: fc.constantFrom("starting", "building", "up", "offline") as fc.Arbitrary<ComputerView["state"]>,
	browser,
});

describe("the computer's browser in Settings", () => {
	it("offers to prepare only when the computer is up and the browser idle, or failed as Retry, and Settings can ask", () => {
		fc.assert(
			fc.property(computer, fc.nat(4), fc.boolean(), (at, running, canPrepare) => {
				const { action } = browserStatus(at, running, canPrepare);
				const up = at.state === "up" && canPrepare;
				expect(action).toBe(
					up && at.browser.state === "idle"
						? "Prepare browser"
						: up && at.browser.state === "failed"
							? "Retry"
							: undefined,
				);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("says how far a download is only while the computer is up, in MB of the whole", () => {
		fc.assert(
			fc.property(computer, (at) => {
				const { download, detail } = browserStatus(at, 0, true);
				if (at.state !== "up")
					expect(detail).toBe(
						at.state === "offline"
							? "Not available while the band's computer is off."
							: "Waiting for the band's computer to start.",
					);
				if (at.state === "up" && at.browser.state === "preparing" && at.browser.phase === "downloading") {
					expect(download?.words).toBe(
						`${(at.browser.received / 1_000_000).toFixed(1)} of ${(at.browser.total / 1_000_000).toFixed(1)} MB`,
					);
					expect(detail).toBe("Downloading browser…");
				} else expect(download).toBeUndefined();
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("counts running pages only where there is a browser to run them", () => {
		fc.assert(
			fc.property(computer, fc.nat(4), (at, running) => {
				const { pages } = browserStatus(at, running, true);
				if (at.state !== "up" || at.browser.state === "unavailable") expect(pages).toBeUndefined();
				else
					expect(pages).toBe(
						running === 0
							? "No browser pages running."
							: running === 1
								? "1 browser page running."
								: `${running} browser pages running.`,
					);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});
