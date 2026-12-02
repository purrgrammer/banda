/**
 * The composer's decisions, apart from its field: whether there is a message to send, one send at a time, and what
 * picking a skill or an agent from its list writes and where the caret goes. Pure: no DOM, so it is unit-tested.
 */
import { slashQuery } from "../../../src/core/skill-tokens.ts";
import { mentionQuery } from "./mentions.ts";

/** A message to send: words that are not all blanks, or a file. */
export const sendable = (text: string, files: number): boolean => text.trim() !== "" || files > 0;

/**
 * One send at a time: `start` says whether this submit may go (none is on its way), and takes the turn; `done` gives it
 * back. A second tap while the first is on its way is the same message again, so it is refused.
 */
export function oneAtATime(): { readonly start: () => boolean; readonly done: () => void } {
	let busy = false;
	return {
		start: () => {
			if (busy) return false;
			busy = true;
			return true;
		},
		done: () => {
			busy = false;
		},
	};
}

/** The text after a pick, and where the caret goes: right after the inserted word and its one space. */
export type Picked = { readonly text: string; readonly caret: number };

/** The skills a `/query` offers: every one whose name holds it, the ones it starts first, then by name. */
export function skillChoices<T extends { readonly name: string }>(skills: readonly T[], query: string): T[] {
	return skills
		.filter((skill) => skill.name.includes(query))
		.sort(
			(a, b) => Number(b.name.startsWith(query)) - Number(a.name.startsWith(query)) || a.name.localeCompare(b.name),
		);
}

/** `/name ` in place of the `/word` at the caret, with one space after it; undefined when the caret is in none. */
export function insertSkill(text: string, caret: number, name: string): Picked | undefined {
	const found = slashQuery(text, caret);
	if (found === undefined) return undefined;
	const before = text.slice(0, found.start);
	const after = text.slice(found.end).replace(/^\s/, "");
	return { text: `${before}/${name} ${after}`, caret: before.length + name.length + 2 };
}

/** `@Name ` in place of the `@word` before the caret, with one space after it; undefined when there is none. */
export function applyMention(text: string, caret: number, name: string): Picked | undefined {
	const found = mentionQuery(text, caret);
	if (found === undefined) return undefined;
	const before = text.slice(0, found.start);
	const after = text.slice(caret);
	return { text: `${before}@${name} ${after.replace(/^\s/, "")}`, caret: before.length + name.length + 2 };
}
