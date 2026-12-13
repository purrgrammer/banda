/** A server's check that got no answer, said on screen in the words its Details line says it. */
import { describe, expect, it } from "vitest";
import { CHECK_MS, noAnswerIn } from "../../../src/core/key-check-words.ts";
import { failureWords } from "./CustomProviders.tsx";

describe("a server's check that timed out", () => {
	it("says no answer in the words of the Details line beneath it (mutant: 30 seconds)", () => {
		const said = failureWords("timeout", "localhost:11434");
		expect(said).toBe("No answer in 30 s. A local model may still be loading: try again in a moment.");
		expect(said.toLowerCase()).toContain(noAnswerIn(CHECK_MS));
	});
});
