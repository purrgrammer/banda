/**
 * A transcript's items as pages arrive (older ones, live ones, a page read again), and what a read that did not happen
 * means. Pure: no DOM, so it is unit-tested.
 */
import type { Item } from "../../../src/server/api.ts";
import { Refused, Unauthorized } from "./refusals.ts";

/** The items read so far with `more`: each entry once, the newest reading of it, in the transcript's order. */
export function mergeItems(items: readonly Item[], more: readonly Item[]): Item[] {
	const byId = new Map(items.map((item) => [item.id, item]));
	for (const item of more) byId.set(item.id, item);
	return [...byId.values()].sort((a, b) => a.id - b.id);
}

/**
 * What a read that failed means: the sign-in lost (the page's to say), the thing gone (only the daemon's own 404 says
 * so), or a failure that may pass when read again.
 */
export function readOutcome(error: unknown): "signed-out" | "missing" | Error {
	if (error instanceof Unauthorized) return "signed-out";
	if (error instanceof Refused && error.status === 404) return "missing";
	return error instanceof Error ? error : new Error(String(error));
}
