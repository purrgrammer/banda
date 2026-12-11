import { describe, expect, it } from "vitest";
import { MODEL_REMEDY, MODEL_WORDS } from "../../../src/core/model-words.ts";
import { failureWords } from "./chat.ts";

describe("a failed turn in the owner's words", () => {
	it("says what to do as the screen offers it: Settings from a chat, the screen's own way at first run", () => {
		const refused = `${MODEL_WORDS.key} ${MODEL_REMEDY.key}`;
		expect(failureWords(refused)).toBe(refused);
		expect(failureWords(refused, "Change the key above, or pick another provider.")).toBe(
			"the model provider refused its key. Change the key above, or pick another provider.",
		);
		const expired = `${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}`;
		expect(failureWords(expired, "Sign in again above, or pick another provider.")).toBe(
			"the sign-in to the model provider expired. Sign in again above, or pick another provider.",
		);
		expect(failureWords(expired)).toBe(expired);
	});

	it("leaves banda's other words as they are", () => {
		expect(failureWords(MODEL_WORDS.busy, "Pick another provider above.")).toBe(MODEL_WORDS.busy);
	});
});
