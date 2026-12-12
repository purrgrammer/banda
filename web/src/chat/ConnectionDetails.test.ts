/**
 * A connection's accounts: signing out says who loses the account; the review offers nothing to act on an account,
 * and the page only what the caller can do; a long tool list is filtered by every word typed.
 */
import fc from "fast-check";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ConnectionView } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { MARA, SANCHO } from "../specimen/fixtures.ts";
import { accountRow, accountsOffer } from "./account-actions.ts";
import { ConnectionDetailsView, filterTools, signOutWords } from "./ConnectionDetails.tsx";

const AGENTS = [MARA, SANCHO];
const account = (label: string, agents: readonly string[]) => ({ account: label, id: label, label, at: 0, agents });

describe("a connection's accounts", () => {
	it("says who loses an account signed out of, by name", () => {
		expect(signOutWords(account("@bandarra", ["mara", "sancho"]), AGENTS)).toBe(
			"Mara and Sancho lose access to @bandarra. You can sign in again.",
		);
		expect(signOutWords(account("@bandarra", ["sancho"]), AGENTS)).toBe(
			"Sancho loses access to @bandarra. You can sign in again.",
		);
		expect(signOutWords(account("Work", ["mara", "sancho", "gone"]), AGENTS)).toBe(
			"Mara, Sancho, and gone lose access to Work. You can sign in again.",
		);
		expect(signOutWords(account("Work", []), AGENTS)).toBe("No agent uses Work. You can sign in again.");
	});

	it("offers nothing in the review, and on the page only what the caller can do", () => {
		const offers = fc.record({
			review: fc.boolean(),
			canChangeAccess: fc.boolean(),
			canSignOut: fc.boolean(),
			canAdd: fc.boolean(),
		});
		fc.assert(
			fc.property(offers, fc.nat(3), fc.boolean(), (given, count, stale) => {
				const offer = accountsOffer(count, given);
				expect(offer.list).toBe(count > 0 && !given.review);
				if (given.review) expect(offer).toEqual({ list: false, add: false });
				expect(offer.add).toBe(offer.list && given.canAdd);
				const row = accountRow(stale, given);
				expect(row.signOut).toBe(given.canSignOut);
				expect(row.signInAgain).toBe(given.canChangeAccess && stale);
				expect(row.changeAccess).toBe(given.canChangeAccess && !stale);
				// the menu holds something whenever it shows, and shows whenever it would
				expect(row.menu).toBe(row.changeAccess || row.signOut);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("an account that must sign in again", () => {
	const view = (auth: "oauth" | "key"): ConnectionView =>
		({
			name: "notes",
			state: auth === "key" ? "key" : "sign-in",
			accepted: { version: "v", connection: { service: "Notes", where: "notes.example", auth, reads: [], floors: {} } },
			tools: [],
			groups: [],
			draws: [],
			accounts: [{ ...account("Work", []), stale: true }],
		}) as ConnectionView;
	const drawn = (auth: "oauth" | "key") =>
		renderToStaticMarkup(
			createElement(ConnectionDetailsView, {
				view: view(auth),
				service: "Notes",
				mode: "details",
				agents: AGENTS,
				agentsFor: [],
				onChangeAccess: () => {},
			}),
		);
	it("is offered the act its connection takes: a key is given, never signed in to", () => {
		const key = drawn("key");
		expect(key).toContain("Notes needs a new key");
		expect(key.match(/Give a new key/g)).toHaveLength(2);
		expect(key).not.toContain("Sign in again");
		const oauth = drawn("oauth");
		expect(oauth).toContain("Notes needs a new sign-in");
		expect(oauth.match(/Sign in again/g)).toHaveLength(2);
	});
});

describe("a long tool list", () => {
	const words = fc.constantFrom("list", "get", "delete", "deploy", "project", "for", "good");
	const tool = fc.record({
		title: fc.array(words, { minLength: 1, maxLength: 2 }).map((parts) => parts.join("_")),
		words: fc.array(words, { maxLength: 3 }).map((parts) => parts.join(" ")),
		description: fc.array(words, { maxLength: 4 }).map((parts) => parts.join(" ")),
	});

	it("keeps exactly the tools holding every word typed, in any case, in their order; an empty query keeps all", () => {
		fc.assert(
			fc.property(
				fc.array(tool, { maxLength: 6 }),
				fc.array(words, { maxLength: 3 }),
				fc.boolean(),
				(tools, typed, loud) => {
					const query = ` ${typed.join("  ")} `;
					const found = filterTools(tools, loud ? query.toUpperCase() : query);
					const holds = (one: (typeof tools)[number]) =>
						typed.every((word) => `${one.words} ${one.title} ${one.description}`.toLowerCase().includes(word));
					expect(found).toEqual(tools.filter(holds));
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});
});
