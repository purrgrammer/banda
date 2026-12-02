/**
 * An account's access in words: an expired sign-in with nothing to renew it says so before anything else, a sign-in
 * that no longer fits says so next, and otherwise the definition's words for each choice the account fully has.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import type { ScopeChoices } from "../lib/connect.ts";
import { accessWords } from "./ConnectionDetails.tsx";

const scope = fc.constantFrom("calendar", "repo", "mail");
const access: ScopeChoices = {
	choices: [
		{ label: "See your days", scopes: ["calendar"] },
		{ label: "Change them", scopes: ["repo"] },
		{ label: "Both", scopes: ["calendar", "repo"] },
	],
	note: "Sign in again to change this.",
};

describe("an account's access in words", () => {
	it("says an expired sign-in first, then a stale one, then each choice it fully has, else that it is signed in", () => {
		fc.assert(
			fc.property(
				fc.option(fc.uniqueArray(scope), { nil: undefined }),
				fc.boolean(),
				fc.boolean(),
				fc.boolean(),
				(scopes, stale, expired, offered) => {
					const words = accessWords(
						{ ...(scopes === undefined ? {} : { scopes }), stale, expired },
						offered ? access : undefined,
					);
					const labels = offered
						? access.choices
								.filter((choice) => choice.scopes.every((each) => (scopes ?? ([] as readonly string[])).includes(each)))
								.map((choice) => choice.label)
						: [];
					expect(words).toBe(
						expired
							? "Its sign-in expired, and the service gave no way to renew it"
							: stale
								? "Its sign-in no longer fits this connection"
								: labels.length > 0
									? labels.join(" · ")
									: "Signed in",
					);
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});
});
