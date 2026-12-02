/**
 * Where a provider's address sends what the band says, as the owner reads it: on a paired phone, `localhost` is the
 * computer banda runs on, never the phone; plain http off this computer says what crosses the network unencrypted.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { placeWords, sendsToWords } from "./destination-words.ts";

const destination = fc.record({
	place: fc.constantFrom("computer", "network", "internet" as const),
	secure: fc.boolean(),
	host: fc.constantFrom("localhost:11434", "192.168.1.4:8080", "api.example.test"),
});

describe("a provider's destination in words", () => {
	it("is the computer banda runs on, never the phone, when the app runs on a phone", () => {
		fc.assert(
			fc.property(destination, fc.boolean(), fc.boolean(), (to, here, needsKey) => {
				const words = `${placeWords(to, here)} ${sendsToWords(to, here, needsKey)}`;
				if (to.place === "computer" && !here) {
					expect(words).toContain("the computer banda runs on, not this phone");
					expect(words).not.toMatch(/this computer/i);
				}
				expect(sendsToWords(to, here, needsKey)).toContain(to.host);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("says what crosses the network unencrypted exactly when it is plain http on the network, the key when it has one", () => {
		fc.assert(
			fc.property(destination, fc.boolean(), fc.boolean(), (to, here, needsKey) => {
				const words = sendsToWords(to, here, needsKey);
				const plain = to.place === "network" && !to.secure;
				expect(words.includes("unencrypted")).toBe(plain);
				expect(words.includes("its key")).toBe(plain && needsKey);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});
