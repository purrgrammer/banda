/**
 * How the feed keys what it draws, so an open ask keeps its card (and what the owner typed or ticked on it) while the
 * transcript around it changes: history arriving above it, a page replaced, the entry it sits at renumbered. Pure:
 * no DOM.
 */
import type { Segment } from "../lib/chat.ts";

/**
 * An item's key, and whether it stands in a run of its own. An open ask is keyed by its wait, never by the entry it
 * sits at, and stands alone, so its run's key is its own too: what is around it never remounts it. Anything else is
 * keyed by its segment and joins the run of its side.
 */
export function itemKeyOf(segment: Segment): { readonly key: string; readonly alone: boolean } {
	const wait = segment.kind === "approval" || segment.kind === "question" ? segment.open?.wait : undefined;
	return wait === undefined ? { key: segment.key, alone: false } : { key: `wait:${wait}`, alone: true };
}
