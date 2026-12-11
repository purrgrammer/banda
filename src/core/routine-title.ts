/**
 * A routine's title and the line a run that ended it draws, in words the daemon's excerpts and the app share. Pure, no
 * dependencies, so both import it.
 */

/**
 * A routine's file name (lowercase words joined by `-`, `RoutineView.name`) as words, each word as its description
 * writes it, so a name keeps its capital (call-ana and "remind you to call Ana" read Call Ana); the first word
 * capitalised. Never given an id: that says nothing of a routine's name.
 */
export function routineTitle(name: string, description?: string): string {
	// a word's casing where a sentence does not start with it; all lowercase anywhere wins
	const said = new Map<string, string>();
	for (const match of description?.matchAll(/[\p{L}\p{N}]+/gu) ?? []) {
		const word = match[0];
		const key = word.toLowerCase();
		const opening = /(^|[.!?:])\s*$/.test((description ?? "").slice(0, match.index));
		const known = said.get(key);
		if (word === key) said.set(key, word);
		else if (!opening && known !== key) said.set(key, word);
	}
	const words = name.split("-").map((word) => said.get(word) ?? word);
	const [first = "", ...rest] = words;
	return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ");
}

/**
 * The line of a routine a run ended, as a watch that ends says it ("<title> · done: <why>"): the owner's one word of
 * it, in the chat and as the chat's excerpt.
 */
export const endedWords = (title: string, why: string): string => `${title} · done: ${why}`;
