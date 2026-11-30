/**
 * The band's own file in the app: what is pinned to the top of the band, read when the band first shows and kept live
 * by the `band` shell event; and the owner's pin and unpin and the tiles' alignment, shown at once and answered with
 * the band as it is after.
 * A pin is an agent (`{ agent }`) or a group (`{ room }`); the band's rows are `a:<id>` and `g:<room>`.
 */
import { useMemo, useSyncExternalStore } from "react";
import type { BandRow } from "../app/band.ts";
import { api, type BandView, type Pin } from "../lib/api.ts";
import { attempt } from "../lib/attempt.ts";
import type { ShellHandlers } from "../lib/shell.ts";

let band: BandView | undefined;
const listeners = new Set<() => void>();

/**
 * Show the band as the daemon sent it, keeping only typed pins: a daemon older than API 2 sends its pins as names,
 * which the app does not read (it shows the owner that banda needs updating instead), and must not throw on.
 */
function showBand(next: BandView): void {
	const pinned: readonly unknown[] = Array.isArray(next.pinned) ? next.pinned : [];
	const typed = pinned.filter((pin): pin is Pin => typeof pin === "object" && pin !== null);
	band = typed.length === pinned.length ? next : { ...next, pinned: typed };
	for (const listener of listeners) listener();
}

export const shell: ShellHandlers = {
	band: (event) => {
		showBand(event.band);
		return {};
	},
};

function subscribe(listener: () => void) {
	listeners.add(listener);
	if (listeners.size === 1) void api<BandView>("/band").then(showBand, () => {});
	return () => listeners.delete(listener);
}

/** The band's row for a pin, as `bandRows` keys it. */
const rowOf = (pin: Pin): string => ("agent" in pin ? `a:${pin.agent}` : `g:${pin.room}`);
const same = (a: Pin, b: Pin): boolean =>
	"agent" in a ? "agent" in b && a.agent === b.agent : "room" in b && a.room === b.room;

/** Until the band is read, nothing is pinned: what a home with no band file pins is the daemon's to say. */
const FIRST: BandView = { pinned: [], centred: false };

/**
 * The band as the app shows it, once read (a band with no file until then): the pinned rows in order, and whether
 * their tiles are centred.
 */
export function useBand(): { readonly pinned: readonly string[]; readonly centred: boolean } {
	const view = useSyncExternalStore(subscribe, () => band) ?? FIRST;
	const pinned = useMemo(() => view.pinned.map(rowOf), [view.pinned]);
	return { pinned, centred: view.centred };
}

/** Change the band at once and send it; put back if banda refuses. */
function send(next: BandView, what: string, path: string, body: object): void {
	const before = band ?? FIRST;
	showBand(next);
	void attempt(what, async () => {
		try {
			showBand(await api<BandView>(path, { method: "POST", body: JSON.stringify(body) }));
		} catch (error) {
			showBand(before);
			throw error;
		}
	});
}

/** Pin the agent or group a row opens (to the end of the row of tiles), or unpin it. */
export function pinChat(to: BandRow["to"], on: boolean): void {
	const now = band ?? FIRST;
	const pin: Pin = to.name === "agent" ? { agent: to.id } : { room: to.room };
	const pinned = [...now.pinned.filter((each) => !same(each, pin)), ...(on ? [pin] : [])];
	send({ ...now, pinned }, on ? "pin it" : "unpin it", "/band/pin", { pin, on });
}

/** Centre the pinned tiles or not (Settings, Appearance). */
export function centreBand(centred: boolean): void {
	send({ ...(band ?? FIRST), centred }, "change the band", "/band", { centred });
}
