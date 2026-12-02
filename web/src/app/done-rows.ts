/**
 * What a settled card folds into (chat/Done.tsx), in words: an approval's verb in the past, what kind of row it is, and
 * what an ask the owner did not answer did not do. And which cards were seen open on this page: one answered here folds
 * as the owner watches, one already answered when the chat opened is the row from the start. Pure: no DOM.
 */
import type { DoneKind } from "../chat/Done.tsx";
import type { Ended } from "../lib/chat.ts";
import { notDoneKind } from "./settled-states.ts";

const IRREGULAR: Record<string, string> = {
	buy: "bought",
	do: "did",
	make: "made",
	pay: "paid",
	put: "put",
	run: "ran",
	send: "sent",
	set: "set",
	write: "wrote",
	label: "labelled",
};

/** An effect's verb, done: Comment → commented, Merge → merged, Send → sent, Stop → stopped. */
export function past(verb: string): string {
	const word = verb.toLowerCase();
	const irregular = IRREGULAR[word];
	if (irregular !== undefined) return irregular;
	if (word.endsWith("e")) return `${word}d`;
	if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ied`;
	// one short syllable ending consonant-vowel-consonant doubles: stop, ship, tag, plan, submit
	if (/^(?:[^aeiou]*[aeiou][^aeiouwxy]|submit|commit|omit)$/.test(word)) return `${word}${word.at(-1)}ed`;
	return `${word}ed`;
}

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** What an approved effect did, from its card's words: "Comment on banda #34" → "commented on banda #34". */
export function didWords(label: string, verb: string): string {
	const [first = "", ...rest] = label.split(" ");
	if (first.toLowerCase() === verb.toLowerCase()) return [past(verb), ...rest].join(" ");
	return `${past(verb)}: ${lower(label)}`;
}

/** What a declined or unanswered effect did not do: "Comment on banda #34" → "didn't comment on banda #34". */
export function didNotWords(label: string, outcome: "declined" | "expired" | "cancelled"): string {
	if (outcome === "expired") return `not done, no answer in time: ${lower(label)}`;
	if (outcome === "cancelled") return `stopped before it ran: ${lower(label)}`;
	return `didn't ${lower(label)}`;
}

/** The row's kind, by the effect's verb and words: its icon. Anything else is a permission used. */
export function approvalKind(verb: string, label: string): DoneKind {
	const word = verb.toLowerCase();
	const words = label.toLowerCase();
	if (word === "comment" || word === "reply") return "comment";
	if (word === "merge") return "merge";
	if (word === "push" || word === "commit") return "push";
	if (word === "label") return "label";
	if (word === "close") return "close";
	if (word === "review" || word === "approve") return "review";
	if (word === "send" || word === "email" || word === "post") return "send";
	if (word === "book" || word === "buy" || word === "pay" || word === "order") return "book";
	if (word === "create" || word === "open")
		return words.includes("pull request") ? "pull-request" : words.includes("issue") ? "issue" : "permission";
	return "permission";
}

/** A settled row's words: its mark, what was done (or not), and how, past the yes itself. */
export type DoneRow = { readonly kind: DoneKind; readonly action: string; readonly note?: string | undefined };

/**
 * A settled approval's row: what it did, in the past, only when the owner approved it; otherwise what it did not do,
 * and why. `note` is how it was approved past the yes ("as you edited it", "allowed for this task").
 */
export function approvalRow(verb: string | undefined, label: string, ended: Ended | undefined): DoneRow {
	const effect = verb ?? "Allow";
	if (ended?.outcome === "answered" && ended.answer === "approve") {
		const how = ended.said.replace(/^Approved,?\s*(?:and\s+)?/, "");
		return { kind: approvalKind(effect, label), action: didWords(label, effect), note: how === "" ? undefined : how };
	}
	const outcome = ended?.outcome === "expired" || ended?.outcome === "cancelled" ? ended.outcome : "declined";
	return { kind: notDoneKind(ended), action: didNotWords(label, outcome) };
}

/**
 * A settled question's row: answered on the card (`where` is the answer), answered in the chat, or not answered, in
 * the card's own words.
 */
export function questionRow(
	question: string,
	ended: Ended | undefined,
): DoneRow & { readonly where: string; readonly title?: string } {
	const answered = ended?.outcome === "answered";
	if (answered && ended.inChat !== true)
		return { kind: "answer", action: "answered", where: ended.said, title: question };
	return {
		kind: answered ? "answer" : notDoneKind(ended),
		action: answered ? "answered in the chat" : (ended?.said ?? "dismissed").toLowerCase(),
		where: question,
	};
}

/**
 * Which cards were seen open: one drawn open may settle as the owner watches, and folds; once folded, drawn again (the
 * chat left and come back to), it is the row from the start. One app holds one (`Settled.tsx`).
 */
export function openCards() {
	const seen = new Set<string>();
	return {
		/** A card drawn open: it may settle here. */
		sawOpen: (key: string): void => void seen.add(key),
		/** It was open on this page: its settling is seen, so it folds rather than appearing folded. */
		wasOpen: (key: string): boolean => seen.has(key),
		/** It folded as the owner watched: drawn again, it is the row from the start. */
		sawFold: (key: string): void => void seen.delete(key),
	};
}

/** A settled card mounts as its row when it was not seen open: only a card seen open folds as the owner watches. */
export const foldedAtFirst = (settled: boolean, fresh: boolean): boolean => settled && !fresh;
