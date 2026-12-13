/**
 * An answer the owner gives where they gave it: under way while it goes, then nothing, or what did not happen and the
 * daemon's words for why: an answer has words only when the daemon wrote them for the owner (its own faults it answers
 * without any), and one without words is the generic fault, whatever its status.
 */

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { failureWords } from "../lib/attempt.ts";
import { Refused, Unsent } from "../lib/refusals.ts";
import { type Act, type Acted, ActProblem, answer, answering, oneAtATime, type Said, saidOf } from "./Act.tsx";

const going = async (what: string, run: () => unknown) => {
	const seen: Acted[] = [];
	answer(what, run, (acted) => seen.push(acted));
	await new Promise((settled) => setTimeout(settled, 0));
	return seen;
};

describe("a refusal in the owner's words", () => {
	it("is the daemon's words for any refusal it wrote, a service's 502 or 503 included", () => {
		expect(failureWords(new Refused("it could not be read: GitHub here has no actions tool", 502))).toBe(
			"It could not be read: GitHub here has no actions tool.",
		);
		expect(failureWords(new Refused("Slack file storage is unavailable.", 503))).toBe(
			"Slack file storage is unavailable.",
		);
		expect(failureWords(new Refused("that watch is gone", 404))).toBe("That watch is gone.");
	});

	it("ends with a period only after a letter or a digit, and otherwise as the daemon wrote it", () => {
		const said = (words: string) => failureWords(new Refused(words, 400));
		expect(said("busy ")).toBe("Busy.");
		expect(said("no.\n")).toBe("No.");
		expect(said("version 2")).toBe("Version 2.");
		for (const as of [
			"it said “fix me.”",
			'it said "fix me."',
			"the disk is (nearly full.)",
			"give one of these:",
			"give the server's address, starting with https://",
			"已满。",
			"هل هو ممتلئ؟",
			"满了？",
			"is it full?",
			"it is full!",
			"it is full…",
		])
			expect(said(as)).toBe(as.replace(/^./, (c) => c.toUpperCase()));
	});

	it("is the page's own words, as written, when it sent nothing", () => {
		expect(failureWords(new Unsent("The browser view is closing"))).toBe("The browser view is closing");
	});

	it("is the generic fault for an answer without words, whatever its status", () => {
		const fault = "banda on this computer hit a problem. Try again in a moment.";
		expect(failureWords(new Refused("HTTP 500", 500, false))).toBe(fault);
		expect(failureWords(new Refused("HTTP 502", 502, false))).toBe(fault);
		expect(failureWords(new Refused("HTTP 404", 404, false))).toBe(fault);
		expect(failureWords(new TypeError("Failed to fetch"))).toBe(
			"banda on this computer didn't answer. Check it's still running.",
		);
	});
});

describe("an answer where the owner gave it", () => {
	it("is under way while it goes, and says nothing once it holds", async () => {
		expect(await going("follow it", () => Promise.resolve())).toEqual([{}, { busy: "follow it" }, {}]);
	});

	it("is refused in the daemon's words, and the card answers again", async () => {
		const refused = new Refused("it could not be read: GitHub here has no actions tool", 502);
		expect(await going("follow it", () => Promise.reject(refused))).toEqual([
			{},
			{ busy: "follow it" },
			{ problem: "Couldn't follow it. It could not be read: GitHub here has no actions tool." },
		]);
	});

	it("has nothing to wait on when it returns no promise", async () => {
		expect(await going("decline it", () => undefined)).toEqual([{}]);
	});
});

describe("one answer at a time, on the card that gave it", () => {
	it("takes a second press while the first goes as the same press", async () => {
		const seen: Acted[] = [];
		const run = oneAtATime((acted) => seen.push(acted));
		let pressed = 0;
		let settle: () => void = () => {};
		const press = () => {
			pressed += 1;
			return new Promise<void>((resolve) => {
				settle = resolve;
			});
		};
		run("follow it", press);
		run("follow it", press);
		run("decline it", press);
		expect(pressed).toBe(1);
		settle();
		await new Promise((settled) => setTimeout(settled, 0));
		run("follow it", press);
		expect(pressed).toBe(2);
	});

	it("reads the problem out where it shows, and its buttons are described by it", () => {
		const refused: Act = { id: "p1", problem: "Couldn't follow it. GitHub didn't answer.", run: () => {} };
		const markup = renderToStaticMarkup(ActProblem({ act: refused }));
		expect(markup).toContain('role="alert"');
		expect(markup).toContain('id="p1"');
		expect(markup).toContain("GitHub didn&#x27;t answer.");
		expect(answering(refused, "follow it")["aria-describedby"]).toBe("p1");
		const quiet: Act = { id: "p1", run: () => {} };
		expect(ActProblem({ act: quiet })).toBeNull();
		expect(answering(quiet, "follow it")["aria-describedby"]).toBeUndefined();
		const going: Act = { id: "p1", busy: "follow it", run: () => {} };
		expect(answering(going, "follow it")).toMatchObject({ "aria-disabled": true, "aria-busy": true });
		expect(answering(going, "decline it")).toMatchObject({ "aria-disabled": true, "aria-busy": undefined });
	});
});

describe("a problem line is said of how things stood (useActOn's rule)", () => {
	const REFUSED = "Couldn't pause it. That watch is gone.";
	/** Each render's line, given the problem held and what is shown, one render after another. */
	const lines = (renders: readonly (readonly [problem: string | undefined, about: string])[]) => {
		let was: Said = { about: renders[0]?.[1] ?? "" };
		return renders.map(([problem, about]) => {
			was = saidOf(was, problem, about);
			return was.gone === true ? undefined : was.problem;
		});
	};

	it("shows while what it was said of stands, and is gone once that moves on", () => {
		expect(
			lines([
				[undefined, "active"],
				[REFUSED, "active"],
				[REFUSED, "active"],
				[REFUSED, "paused"],
			]),
		).toEqual([undefined, REFUSED, REFUSED, undefined]);
	});

	it("stays gone when the state comes round again: paused and resumed from somewhere else", () => {
		expect(
			lines([
				[REFUSED, "active"],
				[REFUSED, "paused"],
				[REFUSED, "active"],
				[REFUSED, "active"],
			]),
		).toEqual([REFUSED, undefined, undefined, undefined]);
	});

	it("is of what is shown as it first renders, whatever was shown when the answer was given", () => {
		// Check now: the failed look moves the watch, and then the line comes, said of the watch as that look left it
		expect(
			lines([
				[undefined, "looked 09:00"],
				[undefined, "failed 09:10"],
				["Couldn't check it. GitHub refused to read it.", "failed 09:10"],
				["Couldn't check it. GitHub refused to read it.", "looked 09:20"],
			]),
		).toEqual([undefined, undefined, "Couldn't check it. GitHub refused to read it.", undefined]);
	});

	it("shows the next refusal, the same words included", () => {
		expect(
			lines([
				[REFUSED, "active"],
				[REFUSED, "paused"],
				// the next answer clears the line as it goes, then is refused again
				[undefined, "paused"],
				[REFUSED, "paused"],
			]),
		).toEqual([REFUSED, undefined, undefined, REFUSED]);
	});
});
