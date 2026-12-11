import { describe, expect, it } from "vitest";
import { noModelWords } from "../../../src/core/model-failure.ts";
import { MODEL_REMEDY, MODEL_WORDS } from "../../../src/core/model-words.ts";
import { failureWords } from "./chat.ts";
import { keptWords, remedyWords } from "./first-run-words.ts";

const byKey = { connected: true };
const firstRun = (account: Parameters<typeof remedyWords>[0]) => (fix: Parameters<typeof remedyWords>[2]) =>
	remedyWords(account, "anthropic", fix);

describe("a failed turn in the owner's words", () => {
	it("says what to do as the screen offers it: Settings from a chat, the screen's own way at first run", () => {
		const refused = `${MODEL_WORDS.key} ${MODEL_REMEDY.key}`;
		expect(failureWords(refused)).toBe(refused);
		expect(failureWords(refused, firstRun(byKey))).toBe(
			"the model provider refused its key. Change the key above, or pick another provider.",
		);
		const expired = `${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}`;
		expect(failureWords(expired, firstRun({ connected: true, signedIn: true }))).toBe(
			"the sign-in to the model provider expired. Sign in again above, or pick another provider.",
		);
		expect(failureWords(expired)).toBe(expired);
	});

	it("says a provider with no key or sign-in yet as that, with no key said to be kept", () => {
		const none = `${MODEL_WORDS.none} ${MODEL_REMEDY.none}`;
		expect(none).toBe("the model provider has no key or sign-in yet. Connect it in Settings.");
		expect(failureWords(none, firstRun({ connected: false }))).toBe(
			"the model provider has no key or sign-in yet. Connect it above, or pick another provider.",
		);
		expect(keptWords({ connected: false }, "anthropic")).toBeUndefined();
		expect(keptWords(undefined, "anthropic")).toBeUndefined();
		expect(keptWords(byKey, "anthropic")).toBe("Your key is kept.");
	});

	it("names a model banda does not have, and the screen's way past it", () => {
		const words = noModelWords("claude-x");
		expect(words).toBe("banda doesn't have the model claude-x. Choose one in Settings.");
		expect(failureWords(words, firstRun(byKey))).toBe(
			"banda doesn't have the model claude-x. Pick another provider above.",
		);
	});

	it("leaves banda's other words as they are", () => {
		expect(failureWords(MODEL_WORDS.busy, firstRun(byKey))).toBe(MODEL_WORDS.busy);
		expect(failureWords(MODEL_WORDS.failed, firstRun(byKey))).toBe(MODEL_WORDS.failed);
	});
});
