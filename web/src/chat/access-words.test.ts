/**
 * An account's access in words: one that must sign in again says so, in the one sentence a watch, a card and the chat
 * say it in, by how its connection's accounts are given; otherwise the definition's words for each choice it fully has.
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
	it("says a stale account's one sentence first, then each choice it fully has, else that it is signed in", () => {
		fc.assert(
			fc.property(
				fc.option(fc.uniqueArray(scope), { nil: undefined }),
				fc.boolean(),
				fc.boolean(),
				fc.constantFrom("oauth" as const, "key" as const),
				(scopes, stale, offered, auth) => {
					const words = accessWords(
						{ ...(scopes === undefined ? {} : { scopes }), stale },
						offered ? access : undefined,
						{ service: "GitHub", auth },
					);
					const labels = offered
						? access.choices
								.filter((choice) => choice.scopes.every((each) => (scopes ?? ([] as readonly string[])).includes(each)))
								.map((choice) => choice.label)
						: [];
					expect(words).toBe(
						stale
							? auth === "key"
								? "GitHub needs a new key"
								: "GitHub needs a new sign-in"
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
