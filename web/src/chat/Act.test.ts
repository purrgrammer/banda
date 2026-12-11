/**
 * An answer the owner gives where they gave it: under way while it goes, then nothing, or what did not happen and the
 * daemon's words for why. The words are the daemon's for any refusal it wrote, a 502 from a service it asked included;
 * a 500 is its own fault, whose words are its insides and never reach the owner.
 */
import { describe, expect, it } from "vitest";
import { failureWords } from "../lib/attempt.ts";
import { Refused } from "../lib/refusals.ts";
import { type Acted, answer } from "./Act.tsx";

const going = async (what: string, run: () => unknown) => {
	const seen: Acted[] = [];
	answer(what, run, (acted) => seen.push(acted));
	await new Promise((settled) => setTimeout(settled, 0));
	return seen;
};

describe("a refusal in the owner's words", () => {
	it("is the daemon's words for any refusal it wrote, a service's 502 or 503 included", () => {
		expect(failureWords(new Refused("it could not be read: GitHub here has no actions tool", 502))).toBe(
			"It could not be read: GitHub here has no actions tool",
		);
		expect(failureWords(new Refused("Slack file storage is unavailable.", 503))).toBe(
			"Slack file storage is unavailable.",
		);
		expect(failureWords(new Refused("there is no watch named w1", 404))).toBe("There is no watch named w1");
	});

	it("never shows a 500's words, nor an answer that gave none", () => {
		const fault = "banda on this computer hit a problem. Try again in a moment.";
		expect(failureWords(new Refused("Cannot read properties of undefined (reading 'sha')", 500))).toBe(fault);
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
			{ problem: "Couldn't follow it. It could not be read: GitHub here has no actions tool" },
		]);
	});

	it("has nothing to wait on when it returns no promise", async () => {
		expect(await going("decline it", () => undefined)).toEqual([{}]);
	});
});
