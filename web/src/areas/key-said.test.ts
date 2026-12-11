/** What the app says of a key just saved: the daemon's refusal on the field, a key kept unchecked as a notice. */
import { describe, expect, it } from "vitest";
import { KEY_REFUSED_STATUS, keyCheckWords } from "../../../src/core/key-check.ts";
import { Refused } from "../lib/refusals.ts";
import { keyRefusal, keySaid } from "./key-said.ts";

describe("a key just saved", () => {
	it("is said nothing of when the provider accepted it: the app goes on", () => {
		expect(keySaid("groq", "Groq", { result: "accepted" })).toBeUndefined();
		expect(keySaid("groq", "Groq", undefined)).toBeUndefined();
	});

	it("is said to be unchecked, in the owner's words, when the daemon could not check it", () => {
		expect(keySaid("groq", "Groq", { result: "unchecked", why: "timeout" })).toEqual({
			id: "groq",
			notice: keyCheckWords({ result: "unchecked", why: "timeout" }, "Groq"),
		});
	});

	it("is refused on its field only when the provider refused it, not for any other failure", () => {
		expect(keyRefusal("groq", new Refused("Groq refused this key", KEY_REFUSED_STATUS))).toEqual({
			id: "groq",
			problem: "Groq refused this key",
		});
		expect(keyRefusal("groq", new Refused("key is required", 400))).toBeUndefined();
		expect(keyRefusal("groq", new Error("offline"))).toBeUndefined();
	});
});
