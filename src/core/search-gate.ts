/**
 * What stands between `web_search` and a search engine (docs/web.md): an engine that needs no key serves people, and
 * answers a burst from one address with a bot check. So the daemon asks it as one patient person would:
 * - one request at a time, and a pause between the end of one and the start of the next;
 * - after a challenge, none at all for a while (longer each time it challenges again, until it answers), and a call
 *   in that while is told so without anything leaving;
 * - the same question asked again soon is answered from what was just read.
 *
 * All of it is this process's memory and nothing else's: derived, never stored, gone at a restart, which only means the
 * next search goes out as a first one would.
 */
import type { Searched } from "./web-search.ts";
import type { SearchResult } from "./web-search-text.ts";

/** The time, and a way to wait: the real ones, or a test's. */
export type GateClock = {
	readonly now: () => number;
	readonly sleep: (ms: number) => Promise<void>;
};

const REAL: GateClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

export type GateOptions = {
	readonly clock?: GateClock;
	/** The pause between one request's end and the next one's start. */
	readonly gapMs?: number;
	/** How long nothing is asked after a challenge, the first time; doubled each time in a row, up to `maxCooldownMs`. */
	readonly cooldownMs?: number;
	readonly maxCooldownMs?: number;
	/** How long results answer the same question again, and how many questions are kept. */
	readonly cacheMs?: number;
	readonly cacheSize?: number;
};

export const GAP_MS = 1_500;
export const COOLDOWN_MS = 2 * 60_000;
export const MAX_COOLDOWN_MS = 15 * 60_000;
export const CACHE_MS = 10 * 60_000;
export const CACHE_SIZE = 100;

/** How a call through the gate ended. */
export type Gated =
	/** The engine was asked; after a challenge, `cooldownMs` is how long it will not be asked again. */
	| { readonly from: "network"; readonly searched: Searched; readonly cooldownMs?: number }
	/** Answered from results read a moment ago; nothing left. */
	| { readonly from: "cache"; readonly searched: { readonly results: readonly SearchResult[] } }
	/** Inside a challenge's cooldown: nothing left, and how long is left of it. */
	| { readonly from: "cooldown"; readonly remainingMs: number };

export type SearchGate = {
	/** Run `search` for the question `key` when its turn comes, unless the cache or a cooldown answers first. */
	readonly run: (key: string, search: () => Promise<Searched>) => Promise<Gated>;
};

/** A gate for one engine's host. */
export function searchGate(options: GateOptions = {}): SearchGate {
	const clock = options.clock ?? REAL;
	const gapMs = options.gapMs ?? GAP_MS;
	const cooldownMs = options.cooldownMs ?? COOLDOWN_MS;
	const maxCooldownMs = options.maxCooldownMs ?? MAX_COOLDOWN_MS;
	const cacheMs = options.cacheMs ?? CACHE_MS;
	const cacheSize = options.cacheSize ?? CACHE_SIZE;

	let tail: Promise<unknown> = Promise.resolve();
	let lastEnded: number | undefined;
	/** Challenges in a row, and until when nothing is asked. */
	let strikes = 0;
	let coolUntil = 0;
	const cache = new Map<string, { readonly at: number; readonly results: readonly SearchResult[] }>();

	/** What answers `key` without asking: results still fresh, or a cooldown still on. */
	const unasked = (key: string): Gated | undefined => {
		const hit = cache.get(key);
		if (hit !== undefined) {
			if (clock.now() - hit.at < cacheMs) return { from: "cache", searched: { results: hit.results } };
			cache.delete(key);
		}
		const remainingMs = coolUntil - clock.now();
		return remainingMs > 0 ? { from: "cooldown", remainingMs } : undefined;
	};

	return {
		run(key, search) {
			const turn = tail.then(async (): Promise<Gated> => {
				// what an earlier turn read or met answers this one too
				const first = unasked(key);
				if (first !== undefined) return first;
				if (lastEnded !== undefined) {
					const wait = lastEnded + gapMs - clock.now();
					if (wait > 0) await clock.sleep(wait);
				}
				let searched: Searched;
				try {
					searched = await search();
				} finally {
					lastEnded = clock.now();
				}
				if ("challenge" in searched) {
					strikes += 1;
					const cooldown = Math.min(cooldownMs * 2 ** (strikes - 1), maxCooldownMs);
					coolUntil = clock.now() + cooldown;
					return { from: "network", searched, cooldownMs: cooldown };
				}
				if ("results" in searched) {
					strikes = 0;
					// an empty page is not kept: it may be the engine's bad moment, not the question's answer
					if (searched.results.length > 0) {
						cache.delete(key);
						cache.set(key, { at: clock.now(), results: searched.results });
						while (cache.size > cacheSize) cache.delete(cache.keys().next().value as string);
					}
				}
				return { from: "network", searched };
			});
			tail = turn.catch(() => undefined);
			return turn;
		},
	};
}
