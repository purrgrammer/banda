/**
 * The API's shapes for the band's own file, `band.json` (`../../core/band.ts`): what is pinned to the top of the band.
 * Re-exported by `../api.ts`.
 */

/** A pinned agent, by its id, or a pinned group, by its room. A client keeps it whole and never builds or parses one. */
export type Pin = { readonly agent: string } | { readonly room: number };

/**
 * `GET /api/band`: the pins, in the owner's order. `unavailable` when the box could not be read or the file is not one
 * the daemon reads (a link, too big, not JSON of its schema): the pins are then Sancho's.
 */
export type BandView = {
	readonly pinned: readonly Pin[];
	/** The pinned tiles sit in the middle of the row while they fit in one (Settings, Appearance); left-aligned otherwise. */
	readonly centred: boolean;
	readonly unavailable?: true;
};

/**
 * `BandView` as a client below API 2 reads it, wherever it is answered or pushed: each pin a string, an agent's id or
 * `group:<room>`, as `band.json` writes it.
 */
export type BandViewBelow2 = Omit<BandView, "pinned"> & { readonly pinned: readonly string[] };

/**
 * `POST /api/band/pin`: pin an agent or a group to the end of the row, or unpin it (`on: false`). In effect at once;
 * answers with the band as it is after. Refused when `band.json` is one the daemon does not read (a link, too big, not
 * JSON of its schema), so such a file is never overwritten. From a client below API 2, `pin` is the string
 * `BandViewBelow2` names it by.
 */
export type BandPin = { readonly pin: Pin; readonly on: boolean };

/**
 * `POST /api/band`: centre the pinned tiles or not. In effect at once; answers with the band as it is after. Refused as
 * a pin is.
 */
export type BandAppearance = { readonly centred: boolean };

/** The band, pushed on the shell stream whenever it changes. */
export type BandShellEvent = { readonly type: "band"; readonly band: BandView };
