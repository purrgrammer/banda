/**
 * banda on the computer may be older than this app (DESIGN.md "Clients"): the app says so, and reads what such a daemon
 * sends without throwing. Pure: no DOM, so it is unit-tested.
 */

import type { BandView, Pin } from "../../../src/server/api/band.ts";
import { API } from "../../../src/server/api.ts";

/** The daemon speaks an older API than this app; one from before it said one (no `api`) is older too. */
export const isOlderApi = (api: number | undefined): boolean => (api ?? 0) < API;

/**
 * The band as the daemon sent it, keeping only typed pins: a daemon older than API 2 sends its pins as names, which the
 * app does not read. The same band when nothing was dropped, so a listener sees no change.
 */
export function typedPins(band: BandView): BandView {
	const pinned: readonly unknown[] = Array.isArray(band.pinned) ? band.pinned : [];
	const typed = pinned.filter((pin): pin is Pin => typeof pin === "object" && pin !== null);
	return typed.length === pinned.length ? band : { ...band, pinned: typed };
}
