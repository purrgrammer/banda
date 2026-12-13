import { describe, expect, it } from "vitest";
import { MODEL_REMEDY, MODEL_WORDS } from "../../../src/core/model-words.ts";
import { keptWords, whyWords } from "./first-run-words.ts";

const byKey = { connected: true };

describe("a failed greeting in first run's words", () => {
	it("says the screen's own way for the fix the daemon names", () => {
		expect(whyWords({ why: MODEL_WORDS.key, fix: "key" }, byKey, "anthropic")).toBe(
			"the model provider refused its key. Change the key above, or pick another provider.",
		);
		expect(whyWords({ why: MODEL_WORDS.signIn, fix: "signIn" }, { connected: true, signedIn: true }, "anthropic")).toBe(
			"the sign-in to the model provider expired. Sign in again above, or pick another provider.",
		);
		expect(whyWords({ why: MODEL_WORDS.noModel, fix: "model" }, byKey, "anthropic")).toBe(
			"this agent's model wasn't available. Pick another provider above.",
		);
	});

	it("picks the way by the fix alone, never by the words: a daemon of another build may word them otherwise", () => {
		expect(whyWords({ why: "its key was turned down.", fix: "key" }, byKey, "anthropic")).toBe(
			"its key was turned down. Change the key above, or pick another provider.",
		);
		// no fix named: the words as they came, even when they end as one of banda's fixes does
		const worded = `${MODEL_WORDS.key} ${MODEL_REMEDY.key}`;
		expect(whyWords({ why: worded }, byKey, "anthropic")).toBe(worded);
		expect(whyWords({ why: MODEL_WORDS.busy }, byKey, "anthropic")).toBe(MODEL_WORDS.busy);
	});

	it("says a provider with no key or sign-in yet as that, with nothing said to be kept", () => {
		expect(whyWords({ why: MODEL_WORDS.none, fix: "none" }, { connected: false }, "anthropic")).toBe(
			"the model provider has no key or sign-in yet. Connect it above, or pick another provider.",
		);
		expect(keptWords({ connected: false }, "anthropic")).toBeUndefined();
		expect(keptWords(undefined, "anthropic")).toBeUndefined();
		expect(keptWords(byKey, "anthropic")).toBe("Your key is kept.");
		// a credential connected since is not what that greeting ran with: it is not said to be kept
		expect(keptWords(byKey, "anthropic", "none")).toBeUndefined();
		expect(keptWords({ connected: true, ambient: true }, "anthropic", "none")).toBeUndefined();
		// a model banda did not have: the credential was never the trouble
		expect(keptWords({ connected: true, ambient: true }, "anthropic", "model")).toBeUndefined();
		expect(keptWords(byKey, "anthropic", "model")).toBeUndefined();
		expect(keptWords({ connected: true, ambient: true }, "anthropic", "key")).toBe(
			"The credential from your environment is kept.",
		);
	});
});
