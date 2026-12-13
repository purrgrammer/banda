/**
 * A provider's key as its check found it, in banda's words (DESIGN.md "Copy"): plain data, so the daemon and the web
 * say the same. What the provider said is the log's, never these.
 */

/**
 * How a key's check ended: the provider `answered`; it `refused` the key; it took the key but `declined` the request
 * (no credit, a rate limit, a model the account lacks: banda does not know which, so it names none); or banda could
 * not reach it (`unreachable`: no network, or no answer in time), so the key is saved unchecked.
 */
export type KeyCheck = "answered" | "refused" | "declined" | "unreachable";

/** How long a check waits for an answer. */
export const CHECK_MS = 30_000;

/** A check that got no answer in `ms`, in the words every check says it: whole seconds, else milliseconds. */
export const noAnswerIn = (ms: number): string => `no answer in ${ms % 1000 === 0 ? `${ms / 1000} s` : `${ms} ms`}`;

/** While a key is checked, before it is saved. */
export const checkingWords = (name: string): string => `Checking the key with ${name}…`;

/** How the check of a key for provider `name` ended, as the owner reads it where they saved or checked it. */
export function keyCheckWords(name: string, check: KeyCheck): string {
	if (check === "answered") return `Saved. ${name} answered.`;
	if (check === "refused") return `${name} refused this key. Copy it whole, or make a new one.`;
	if (check === "declined") return `Saved. ${name} took the key but refused the request.`;
	return `Saved without checking: banda couldn't reach ${name}.`;
}
