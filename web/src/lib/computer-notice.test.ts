/**
 * The band's computer in the chat: one line, and only while it is not up; never the browser, never beside "Can't reach
 * banda"; Start it only where pressing helps; a press says Starting…, then still off with its fix, or why it was refused.
 */
import fc from "fast-check";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BrowserPreparation } from "../../../src/box/browser-preparation.ts";
import { COMPUTER_PROBLEMS, type ComputerProblem } from "../../../src/box/problem.ts";
import type { ComputerView } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { ComputerNotice } from "../chat/ComputerNotice.tsx";
import { chatComputerNotice } from "./computer-notice.ts";

const browser: fc.Arbitrary<BrowserPreparation> = fc.oneof(
	fc.constantFrom<BrowserPreparation>({ state: "unavailable" }, { state: "idle" }, { state: "ready" }),
	fc.constantFrom<BrowserPreparation>(
		{ state: "preparing", phase: "checking" },
		{ state: "preparing", phase: "starting" },
		{ state: "preparing", phase: "downloading", received: 12_300_000, total: 389_000_000 },
	),
	fc
		.constantFrom("download-unavailable", "download-failed", "integrity", "startup" as const)
		.map((problem): BrowserPreparation => ({ state: "failed", problem })),
);
const computer: fc.Arbitrary<ComputerView> = fc
	.record({
		state: fc.constantFrom<ComputerView["state"]>("starting", "building", "up", "offline"),
		problem: fc.option(fc.constantFrom(...COMPUTER_PROBLEMS), { nil: undefined }),
		browser,
	})
	.map(({ problem, ...rest }) => ({
		...rest,
		...(rest.state === "offline" && problem !== undefined ? { problem } : {}),
		box: "microvm",
		network: "guarded",
	}));

const view = (state: ComputerView["state"], problem?: ComputerProblem): ComputerView => ({
	state,
	...(problem === undefined ? {} : { problem }),
	box: "microvm",
	network: "guarded",
	browser: { state: "idle" },
});
const shown = (state: ComputerView["state"], problem?: ComputerProblem) =>
	chatComputerNotice(view(state, problem), { reachable: true });
const HELPLESS = ["bundle-missing", "bundle-corrupt", "restart"] as const;

describe("the band's computer in the chat, each state", () => {
	it("starting: says so, nothing to press", () => {
		expect(shown("starting")).toMatchObject({
			words: { title: "The band's computer is starting…" },
			action: undefined,
		});
		expect(shown("starting")?.words.detail).toBeUndefined();
	});

	it("building: says it is being prepared, and that the first time takes minutes", () => {
		expect(shown("building")).toMatchObject({
			words: { title: "Preparing the band's computer…", detail: "A few minutes, the first time." },
			action: undefined,
		});
	});

	it("off: says so with the problem's fix, and Start it where pressing helps", () => {
		expect(shown("offline", "docker-stopped")).toMatchObject({
			words: { title: "The band's computer is off", detail: "Start Docker." },
			action: "Start it",
		});
		// no problem said (an older banda): off, it could not start, and starting again may help
		expect(shown("offline")).toMatchObject({ words: { detail: "It could not start." }, action: "Start it" });
	});

	it("off where only the owner's fix helps: the fix, and no button", () => {
		for (const problem of HELPLESS) {
			const notice = shown("offline", problem);
			expect(notice?.words.title).toBe("The band's computer is off");
			expect(notice?.action).toBeUndefined();
		}
	});

	it("ready: nothing at all, and nothing before banda said", () => {
		expect(shown("up")).toBeUndefined();
		expect(chatComputerNotice(undefined, { reachable: true })).toBeUndefined();
	});
});

describe("what the chat never says", () => {
	it("nothing while the computer is up, whatever its browser is doing", () => {
		fc.assert(
			fc.property(computer, (each) => {
				expect(chatComputerNotice(each, { reachable: true }) === undefined).toBe(each.state === "up");
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("never the browser: the same words whatever its browser is doing", () => {
		fc.assert(
			fc.property(computer, browser, (each, other) => {
				expect(chatComputerNotice({ ...each, browser: other } as ComputerView, { reachable: true })).toEqual(
					chatComputerNotice({ ...each, browser: { state: "idle" } } as ComputerView, { reachable: true }),
				);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("nothing while banda does not answer: that notice wins", () => {
		fc.assert(
			fc.property(computer, fc.boolean(), (each, pending) => {
				expect(chatComputerNotice(each, { reachable: false, pending })).toBeUndefined();
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("Start it only off, and only where pressing helps", () => {
		fc.assert(
			fc.property(computer, (each) => {
				const helps = each.state === "offline" && !(HELPLESS as readonly string[]).includes(each.problem ?? "failed");
				expect(chatComputerNotice(each, { reachable: true })?.action).toBe(helps ? "Start it" : undefined);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});

describe("pressing Start it in the chat", () => {
	const off = view("offline", "docker-stopped");

	it("says Starting… on the button while the press runs", () => {
		expect(chatComputerNotice(off, { reachable: true, pending: true })).toMatchObject({
			state: "starting",
			words: { title: "The band's computer is starting…" },
			action: "Starting…",
		});
	});

	it("says still off with its fix when the press came back off, the button there to try again", () => {
		expect(chatComputerNotice(off, { reachable: true, outcome: { view: off } })).toMatchObject({
			words: { title: "The band's computer is still off", state: "Still off", detail: "Start Docker." },
			action: "Start it",
			refused: undefined,
		});
	});

	it("says why when banda refused the press", () => {
		expect(chatComputerNotice(off, { reachable: true, outcome: { refused: "No computer here." } })).toMatchObject({
			words: { title: "The band's computer is off" },
			refused: "No computer here.",
		});
	});
});

describe("the line as it renders", () => {
	const render = (each: ComputerView | undefined, reachable = true, onStart = async () => view("up")) =>
		renderToStaticMarkup(createElement(ComputerNotice, { computer: each, reachable, onStart }));

	it("shows no words and no button when up, unknown or banda does not answer", () => {
		for (const html of [
			render({ ...view("up"), browser: { state: "failed", problem: "download-failed" } }),
			render(undefined),
			render(view("offline", "docker-stopped"), false),
		]) {
			expect(html).not.toContain("band&#x27;s computer");
			expect(html).not.toContain("<button");
		}
	});

	it("shows the words with the fix, and the button only where it helps, full width and 44px tall on a phone", () => {
		const off = render(view("offline", "docker-stopped"));
		expect(off).toContain("The band&#x27;s computer is off");
		expect(off).toContain("Start Docker.");
		expect(off).toMatch(/<button[^>]*@max-md:h-11[^>]*@max-md:w-full[^>]*>Start it<\/button>/);
		expect(render(view("offline", "restart"))).not.toContain("<button");
		expect(render(view("building"))).not.toContain("<button");
		// a banda the app cannot ask to start: the words, no button
		expect(
			renderToStaticMarkup(
				createElement(ComputerNotice, { computer: view("offline", "docker-stopped"), reachable: true }),
			),
		).not.toContain("<button");
	});
});
