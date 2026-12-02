/**
 * What a sign-in asks the daemon for: changing an account's access signs in to that account, with the access it has
 * as far as the definition still offers it; a sign-in for no account names none, so it can never move another's.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { type ScopeChoices, signInBody, startingScopes } from "./connect.ts";

const scope = fc.constantFrom("calendar", "repo", "mail", "drive");
const offered: fc.Arbitrary<ScopeChoices> = fc.record(
	{
		choices: fc.array(fc.record({ label: fc.constantFrom("See", "Change"), scopes: fc.uniqueArray(scope) }), {
			maxLength: 3,
		}),
		required: fc.record({ label: fc.constant("Always"), scopes: fc.uniqueArray(scope, { maxLength: 1 }) }),
		note: fc.constant("Sign in again to change this."),
	},
	{ requiredKeys: ["choices", "note"] },
);

describe("a sign-in's request", () => {
	it("names the account signed in to again, and asks for the access picked only where there is a choice", () => {
		fc.assert(
			fc.property(
				fc.boolean(),
				fc.uniqueArray(scope),
				fc.option(fc.constantFrom("ana", "bob"), { nil: undefined }),
				(choices, picked, again) => {
					const body = signInBody(choices, picked, again === undefined ? undefined : { account: again });
					expect(body.account).toBe(again);
					expect(body.scopes).toEqual(choices ? picked : undefined);
					expect(Object.keys(body).sort()).toEqual(
						[...(choices ? ["scopes"] : []), ...(again === undefined ? [] : ["account"])].sort(),
					);
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("starts an account's access from what it has, as far as the definition still offers it", () => {
		fc.assert(
			fc.property(
				fc.option(fc.uniqueArray(scope), { nil: undefined }),
				fc.option(offered, { nil: undefined }),
				fc.uniqueArray(scope),
				(has, choices, current) => {
					const start = startingScopes(has === undefined ? {} : { scopes: has }, choices, current);
					if (has === undefined || choices === undefined) expect(start).toEqual(current);
					else {
						const offeredScopes = [
							...(choices.required?.scopes ?? []),
							...choices.choices.flatMap((each) => each.scopes),
						];
						expect(start).toEqual(has.filter((each) => offeredScopes.includes(each)));
					}
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});
});
