/** The daemon's chat rows, split for the shell: each chat's tier kept apart from the rest. Pure: no DOM. */
import type { Tier } from "../../../src/core/tiers.ts";
import type { ChatRow } from "../../../src/server/api.ts";

/** How hard a chat thinks: the tier it runs on, and whether its agent's file names a model of its own instead. */
export type ChatTierView = { readonly tier: Tier | undefined; readonly custom: boolean };

/** The rows without their tiers: what every screen but the tier selector reads. */
export type BareRows = readonly Omit<ChatRow, "tier" | "custom">[];

/**
 * Split the daemon's rows: the tiers kept apart (a tier unchanged keeps its view, so its selector does not render), and
 * the rows only if something other than a tier changed, so a tier's change renders no other screen.
 */
export function splitRows(
	rows: readonly ChatRow[],
	was: { readonly tiers: ReadonlyMap<number, ChatTierView>; readonly rows: BareRows },
): { readonly tiers: ReadonlyMap<number, ChatTierView>; readonly rows?: BareRows } {
	const tiers = new Map(
		rows.flatMap((row): [number, ChatTierView][] => {
			if (row.tier === undefined) return [];
			const prior = was.tiers.get(row.chat);
			const custom = row.custom === true;
			return [[row.chat, prior?.tier === row.tier && prior.custom === custom ? prior : { tier: row.tier, custom }]];
		}),
	);
	const bare = rows.map(({ tier: _tier, custom: _custom, ...row }) => row);
	return JSON.stringify(bare) === JSON.stringify(was.rows) ? { tiers } : { tiers, rows: bare };
}
