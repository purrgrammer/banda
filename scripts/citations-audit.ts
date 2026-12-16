#!/usr/bin/env node
/**
 * How a home's messages cited what their chats read, from a fork of it (`npm run home:fork -- --no-volumes`), never
 * the live home: of the messages sent after a search or a page read, how many carried numbered notes, how many only
 * linked a page they had read, and how many notes named a page the chat read. Counts, and no message text.
 *
 * It is how the model's citing is measured: use the app with the real model for a while, then run this on a fork that
 * the owner makes.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createModels } from "@earendil-works/pi-ai";
import { type ConversationId, createRegistry, type Tx } from "@earendil-works/pi-durable";
import { readsOf } from "../src/core/citations.ts";
import { auditCitations, type CitationAudit, type CitationRow } from "../src/core/citations-audit.ts";
import { MAX_ENTRIES_READ } from "../src/core/parts/citations.ts";
import { context, openStore } from "../src/core/store.ts";
import { MESSAGE_GROUP, MESSAGE_USER } from "../src/core/toolsets.ts";
import { conversations, refuseLive } from "./cache-audit.ts";

async function rowsOf(harness: Awaited<ReturnType<typeof openStore>>, id: ConversationId): Promise<CitationRow[]> {
	const rows: CitationRow[] = [];
	// what each message call said, by its id, until its result says it was sent
	const said = new Map<string, string>();
	let cursor: Parameters<Tx["scanEntries"]>[2];
	do {
		const page = await harness.commit(
			(tx) => tx.scanEntries({ conversationId: id, order: "ascending" }, 200, cursor),
			context,
		);
		for (const entry of page.items) {
			// a fork's scan includes what it inherited
			if (entry.conversationId !== id) continue;
			const message = entry.model?.[0];
			if (message?.role === "assistant")
				for (const block of message.content)
					if (
						block.type === "toolCall" &&
						(block.name === MESSAGE_USER || block.name === MESSAGE_GROUP) &&
						typeof block.arguments.text === "string"
					)
						said.set(block.id, block.arguments.text);
			if (message?.role !== "toolResult") {
				rows.push({ type: "other" });
				continue;
			}
			const text = said.get(message.toolCallId);
			const reads = readsOf({
				...message,
				text: message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(""),
			});
			if (text !== undefined && !message.isError) rows.push({ type: "message", text });
			else rows.push(reads.length === 0 ? { type: "other" } : { type: "reads", reads });
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return rows;
}

/** The audit of the store at `home`, which must be a fork, not the live home. */
export async function auditHome(home: string): Promise<CitationAudit> {
	await refuseLive(home);
	if (!existsSync(join(home, "durable.db"))) throw new Error(`${home} holds no store`);
	const harness = await openStore(home, { models: createModels(), registry: createRegistry() });
	try {
		const chats: CitationRow[][] = [];
		for (const chat of await conversations(harness)) chats.push(await rowsOf(harness, chat));
		return auditCitations(chats, MAX_ENTRIES_READ);
	} finally {
		await harness.close(context);
	}
}

const share = (part: number, whole: number) => (whole === 0 ? "n/a" : `${((100 * part) / whole).toFixed(0)}%`);

function report(audit: CitationAudit): string {
	const used = audit.withNotes + audit.linkedOnly;
	return [
		`Messages sent after their chat read the web: ${audit.messages}`,
		`  with numbered notes:                      ${audit.withNotes}`,
		`  linking a page they read, with no note:   ${audit.linkedOnly}`,
		`  writing [^ that draws no note:            ${audit.malformed}`,
		`Cited when a source was used:               ${share(audit.withNotes, used)} (${audit.withNotes} of ${used})`,
		`Notes that name a page the chat read:       ${share(audit.verified, audit.notes)} (${audit.verified} of ${audit.notes})`,
	].join("\n");
}

async function main(): Promise<void> {
	const { values } = parseArgs({ options: { home: { type: "string" }, json: { type: "boolean" } } });
	if (values.home === undefined)
		throw new Error("usage: npm run citations:audit -- --home <a fork that the owner makes> [--json]");
	const audit = await auditHome(values.home);
	console.log(values.json === true ? JSON.stringify(audit, null, 2) : report(audit));
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main().catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
}
