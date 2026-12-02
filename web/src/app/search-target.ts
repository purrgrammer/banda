/**
 * Where a pick in the search palette goes, and which of its results may be picked: hits answered for an older query
 * stay shown while the next search runs, but are inert until it answers. Pure: no DOM, so it is unit-tested.
 */
import type { SearchHit } from "../../../src/server/api.ts";
import type { Where } from "./where.ts";

/** The newest answer the palette holds, and the query it answered. */
export type Found = { readonly hits: readonly SearchHit[]; readonly for: string };

/** The hits answer an older query than the one typed now: shown, dimmed, never picked. */
export const staleOf = (found: Found | undefined, query: string): boolean => found !== undefined && found.for !== query;

/**
 * Where picking `value` goes (`recent:<row>`, `agent:<id>`, `skill:<name>`, `page:<name>`, `hit:<n>`), or undefined
 * when it goes nowhere: a row or hit no longer there, or a hit of an answer gone stale.
 */
export function targetOf(
	value: string,
	rows: readonly { readonly id: string; readonly to: Where }[],
	found: Found | undefined,
	query: string,
): Where | undefined {
	const [kind = "", rest = ""] = value.split(/:(.*)/s);
	if (kind === "recent") return rows.find((each) => each.id === rest)?.to;
	if (kind === "agent") return { name: "agent", id: rest };
	if (kind === "skill") return { name: "skill", id: rest };
	if (kind === "page") return { name: rest as "skills" | "connections" | "settings" };
	if (staleOf(found, query)) return undefined;
	const hit = found?.hits[Number(rest)];
	if (hit === undefined) return undefined;
	if (hit.kind === "chat") return { name: "agent", id: hit.agent, at: hit.entry };
	if (hit.kind === "group") return { name: "group", room: hit.room, at: hit.entry };
	return { name: "artifact", id: hit.id };
}

/** A new agent's name another agent has already, whatever its case or blanks at its ends. */
export const nameTaken = (names: readonly string[], typed: string): boolean =>
	names.some((name) => name.trim().toLowerCase() === typed.trim().toLowerCase());
