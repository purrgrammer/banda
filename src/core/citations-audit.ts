/**
 * How a home's real messages cited what their chats read (`scripts/citations-audit.ts`): counts alone, worked out
 * with the check a message goes through as it is sent (`citations.ts`), so it reads history written before citations
 * as it reads history written after. It says how often a model that used a page said so with a note, and how often a
 * note named a page the chat read; it holds no message text.
 */
import { addressKey, checked, citedNotes, type Read, readKeys } from "./citations.ts";
import { markdownFootnotes, markdownLinks } from "./markdown-links.ts";

/** One entry of a chat, in order: reads a tool result holds, a message that was sent, or anything else. */
export type CitationRow =
	| { readonly type: "reads"; readonly reads: readonly Read[] }
	| { readonly type: "message"; readonly text: string }
	| { readonly type: "other" };

export type CitationAudit = {
	/** Messages sent while their chat had read something within `window` entries: the only ones counted. */
	readonly messages: number;
	/** Of them, those with at least one numbered note that names an address. */
	readonly withNotes: number;
	/** Of them, those with no such note that link a page the chat read: a source used and not cited. */
	readonly linkedOnly: number;
	/** Of them, those that write `[^` and draw no numbered note with an address: the syntax, gone wrong. */
	readonly malformed: number;
	/** Numbered notes with an address, in all, and how many of them name a page the chat read. */
	readonly notes: number;
	readonly verified: number;
};

/** The audit of `chats`, each its rows in order, reading back `window` entries for what a chat read. */
export function auditCitations(chats: readonly (readonly CitationRow[])[], window: number): CitationAudit {
	const audit = { messages: 0, withNotes: 0, linkedOnly: 0, malformed: 0, notes: 0, verified: 0 };
	for (const rows of chats) {
		rows.forEach((row, at) => {
			if (row.type !== "message") return;
			const reads = rows
				.slice(Math.max(0, at - window), at)
				.flatMap((before) => (before.type === "reads" ? before.reads : []))
				.reverse();
			if (reads.length === 0) return;
			audit.messages++;
			const cited = citedNotes(markdownFootnotes(row.text));
			audit.notes += cited.length;
			audit.verified += checked(cited, reads).length;
			if (cited.length > 0) {
				audit.withNotes++;
				return;
			}
			if (row.text.includes("[^")) audit.malformed++;
			const read = new Set(reads.flatMap(readKeys));
			if (markdownLinks(row.text).links.some((href) => read.has(addressKey(href) ?? ""))) audit.linkedOnly++;
		});
	}
	return audit;
}
