import { describe, expect, it } from "vitest";
import { MODEL_REMEDY, MODEL_WORDS, modelWords, runFailureWords } from "../../../src/core/model-words.ts";
import { failureWords } from "./chat.ts";

describe("a failed turn in the owner's words", () => {
	it("says what to do as the screen offers it: Settings from a chat, the screen's own way at first run", () => {
		const refused = modelWords("401 invalid x-api-key");
		expect(failureWords(refused)).toBe(`${MODEL_WORDS.key} ${MODEL_REMEDY.key}`);
		expect(failureWords(refused, "Change the key above, or pick another provider.")).toBe(
			"the model provider refused its key. Change the key above, or pick another provider.",
		);
		const expired = modelWords("OAuth refresh failed");
		expect(failureWords(expired, "Sign in again above, or pick another provider.")).toBe(
			"the sign-in to the model provider expired. Sign in again above, or pick another provider.",
		);
		expect(failureWords(expired)).toBe("the sign-in to the model provider expired. Sign in again in Settings.");
	});

	it("never says what the provider said, nor a code", () => {
		const body = '{"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}';
		expect(modelWords(`404 ${body}`)).toBe(MODEL_WORDS.failed);
		expect(modelWords("No more faux responses queued")).toBe(MODEL_WORDS.failed);
		expect(modelWords("fetch failed")).toBe(MODEL_WORDS.dropped);
		expect(runFailureWords("model_error")).toBe(MODEL_WORDS.failed);
		expect(runFailureWords("model_error", "No more faux responses queued")).toBe(MODEL_WORDS.failed);
		expect(runFailureWords("no_model", "anthropic/claude-x")).toBe("the request failed: no model.");
	});

	it("says banda's words once, however often they are worded", () => {
		for (const said of ["OAuth refresh failed", "401", "429", "socket hang up", "boom"])
			expect(modelWords(modelWords(said))).toBe(modelWords(said));
	});
});
