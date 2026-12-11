import { describe, expect, it } from "vitest";
import { failureWords } from "./chat.ts";

describe("a failed request in the owner's words", () => {
	it("says what to do as the screen offers it: Settings from a chat, the screen's own way at first run", () => {
		const refused = "model_error: 401 invalid x-api-key";
		expect(failureWords(refused)).toBe(
			"the model provider refused its key. Sign in again or change the key in Settings.",
		);
		expect(failureWords(refused, "Change the key above, or pick another provider.")).toBe(
			"the model provider refused its key. Change the key above, or pick another provider.",
		);
		expect(failureWords("OAuth refresh failed", "Sign in again above, or pick another provider.")).toBe(
			"the sign-in to the model provider expired. Sign in again above, or pick another provider.",
		);
		expect(failureWords("OAuth refresh failed")).toBe(
			"the sign-in to the model provider expired. Sign in again in Settings.",
		);
	});

	it("takes the provider's message out of its JSON, whatever names the failure before it", () => {
		const body = '{"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}';
		expect(failureWords(body)).toBe("model: claude-x");
		expect(failureWords(`404 ${body}`)).toBe("model: claude-x");
		expect(failureWords(`model_error: 404 ${body}`)).toBe("model: claude-x");
		expect(failureWords("model_error: 500 {}")).toBe("the model provider sent an error it did not explain.");
	});

	it("never shows a bare code: the daemon's own names for a failure become words", () => {
		expect(failureWords("no_model")).toBe("the request failed: no model.");
		expect(failureWords("model_error")).toBe("the request failed: model error.");
	});

	it("leaves words that are not a body as they are", () => {
		expect(failureWords("fetch failed")).toBe("the connection to the model dropped.");
		expect(failureWords("the model failed")).toBe("the model failed");
	});
});
