/**
 * Citations in a message (DESIGN.md "Messages"): the notes its text numbers, `[^1]` with `[^1]: <address>`, checked
 * before it is sent against what the chat read (`citations.ts`). The notes are read as the app reads the text
 * (`markdown-links.ts`), so what is checked is what is drawn. The reads are the chat's own stored results of
 * `web_search` and `web_fetch`, read back from its newest entry: no record is kept of them but those results. What
 * passed is kept in the call's result, so an old message keeps the citations it was sent with.
 */
import type { ConversationId, JsonObject, Tx } from "@earendil-works/pi-durable";
import { type Cited, checked, citedNotes, type Read, readKeys, readsOf } from "../citations.ts";
import type { MessagePart } from "./part.ts";

/**
 * How far back a chat is read for what it read, in entries: the run that answers and the few before it. A page read
 * longer ago than that is cited as any link is.
 */
export const MAX_ENTRIES_READ = 200;

/**
 * The chat's reads of the pages `cited` names, newest first: its entries are read back a page at a time until every
 * page is found or `MAX_ENTRIES_READ` entries were read, so a message that cites what its run just read reads no
 * further than that run.
 */
export async function chatReads(tx: Tx, chat: number, cited: readonly Cited[]): Promise<readonly Read[]> {
	const missing = new Set(cited.map(({ key }) => key));
	const reads: Read[] = [];
	let scanned = 0;
	let cursor: Parameters<Tx["scanEntries"]>[2];
	do {
		const page = await tx.scanEntries(
			{ conversationId: chat as ConversationId, order: "descending" },
			Math.min(50, MAX_ENTRIES_READ - scanned),
			cursor,
		);
		for (const entry of page.items) {
			scanned++;
			const message = entry.model?.[0];
			if (message?.role !== "toolResult") continue;
			const text = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
			for (const read of readsOf({ ...message, text })) {
				const keys = readKeys(read).filter((key) => missing.has(key));
				if (keys.length === 0) continue;
				reads.push(read);
				for (const key of keys) missing.delete(key);
			}
		}
		cursor = page.next;
	} while (cursor !== undefined && missing.size > 0 && scanned < MAX_ENTRIES_READ);
	return reads;
}

export const citations: MessagePart = {
	describe:
		"In `text`, cite a page web_search or web_fetch gave you as `[^1]` after the claim and `[^1]: <address>` on " +
		"its own line, the address exactly as the tool gave it.",
	prepare: async (args, api, ctx) => {
		// a text with no note in it loads no parser and reads no entry
		if (typeof args.text !== "string" || !args.text.includes("[^")) return undefined;
		const { markdownFootnotes } = await import("../markdown-links.ts");
		const cited = citedNotes(markdownFootnotes(args.text));
		if (cited.length === 0) return undefined;
		const reads = await api.commit((tx) => chatReads(tx, Number(api.conversationId), cited), ctx);
		const found = checked(cited, reads);
		return found.length === 0 ? undefined : { details: { citations: found as unknown as JsonObject[] } };
	},
};
