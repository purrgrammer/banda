/**
 * Settings' providers, as rows: on the computer banda runs on, every provider, each offered to connect; on a device,
 * the connected ones alone and nothing to connect, since a sign-in comes back to the computer, never the device.
 * Pure: no DOM, so it is unit-tested.
 */
import { accountTitle } from "../../../src/core/provider-accounts.ts";
import type { ProviderRow } from "./Settings.tsx";

const backend = (row: ProviderRow) => row.provider ?? row.id;

/** The rows shown: all of them here, the connected ones on a device. */
export const shownProviders = (providers: readonly ProviderRow[], here: boolean): readonly ProviderRow[] =>
	here ? providers : providers.filter((each) => each.connected);

/** A row's name: its provider's, and its own label once that provider has more than one account shown. */
export function providerTitle(row: ProviderRow, providers: readonly ProviderRow[], here: boolean): string {
	const many = shownProviders(providers, here).filter((each) => backend(each) === backend(row)).length > 1;
	return accountTitle(row.name, row.label, many);
}

/**
 * Whether a row offers to connect: only here, and only a provider not connected as the owner's own (an ambient
 * credential is connected but never theirs, so connecting over it is still offered).
 */
export const offersConnect = (row: ProviderRow, here: boolean): boolean =>
	here && !(row.connected && row.ambient !== true);
