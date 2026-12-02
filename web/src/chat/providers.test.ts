/**
 * Settings' providers on a device: a sign-in comes back to the computer banda runs on, so a device shows the
 * connected providers alone, to use or sign out of, and never offers to connect one or add an account.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { offersConnect, providerTitle, shownProviders } from "./provider-rows.ts";
import { accountMenu, type ProviderRow } from "./Settings.tsx";

const row: fc.Arbitrary<ProviderRow> = fc
	.record({
		id: fc.constantFrom("anthropic", "anthropic@work", "openai", "xai", "mistral"),
		label: fc.constantFrom("Personal", "Work", undefined),
		by: fc.constantFrom("sign-in", "key" as const),
		connected: fc.boolean(),
		ambient: fc.boolean(),
	})
	.map(({ id, label, by, connected, ambient }) => ({
		id,
		name: id.split("@")[0] ?? id,
		provider: id.split("@")[0],
		...(label === undefined ? {} : { label }),
		by,
		connected,
		...(ambient ? { ambient: true } : {}),
	}));
const rows = fc.uniqueArray(row, { selector: (one) => one.id, maxLength: 5 });

describe("Settings' providers", () => {
	it("on a device, shows the connected alone, offers none to connect, and adds no account", () => {
		fc.assert(
			fc.property(rows, fc.boolean(), fc.boolean(), (providers, rename, add) => {
				const shown = shownProviders(providers, false);
				expect(shown).toEqual(providers.filter((one) => one.connected));
				for (const one of providers) {
					expect(offersConnect(one, false)).toBe(false);
					expect(accountMenu(one, shown, { here: false, rename, add })).not.toContain("another");
				}
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("here, shows every provider and offers to connect each not connected as the owner's own", () => {
		fc.assert(
			fc.property(rows, (providers) => {
				expect(shownProviders(providers, true)).toEqual(providers);
				for (const one of providers) expect(offersConnect(one, true)).toBe(!one.connected || one.ambient === true);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("names an account by its label only once its provider has more than one shown", () => {
		fc.assert(
			fc.property(rows, fc.boolean(), (providers, here) => {
				const shown = shownProviders(providers, here);
				for (const one of shown) {
					const many = shown.filter((other) => (other.provider ?? other.id) === (one.provider ?? one.id)).length > 1;
					const title = providerTitle(one, providers, here);
					if (!many) expect(title).toBe(one.name);
					else expect(title.startsWith(one.name)).toBe(true);
				}
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("offers rename only among a provider's accounts, another only here, sign out only of the owner's own", () => {
		const accounts: readonly ProviderRow[] = [
			{ id: "anthropic", name: "Anthropic", provider: "anthropic", label: "Personal", by: "sign-in", connected: true },
			{ id: "anthropic@work", name: "Anthropic", provider: "anthropic", label: "Work", by: "sign-in", connected: true },
			{ id: "openai", name: "OpenAI", provider: "openai", label: "OpenAI", by: "sign-in", connected: true },
		];
		const [personal, , openai] = accounts as [ProviderRow, ProviderRow, ProviderRow];
		expect(accountMenu(personal, accounts, { here: true, rename: false, add: true })).toEqual(["another", "sign out"]);
		expect(accountMenu(personal, accounts, { here: false, rename: false, add: true })).toEqual(["sign out"]);
		expect(accountMenu(personal, accounts, { here: true, rename: true, add: false })).toEqual(["rename", "sign out"]);
		expect(accountMenu(openai, accounts, { here: true, rename: true, add: false })).toEqual(["sign out"]);
	});
});
