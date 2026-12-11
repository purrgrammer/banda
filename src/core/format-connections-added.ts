/**
 * The step to format 10: the connections banda ships that a home made by 0.1.0-alpha.8 or earlier had in effect are
 * added. Until 0.1.0-alpha.9 a connection was in effect while its file, `connections/<name>.md`, was accepted; since
 * then a connection banda ships is in effect while `Connected.added` names it, and nothing carried the one into the
 * other, so such a home opened with every connection off.
 *
 * Only a home no later build wrote connections in is converted: its `banda.connections` doc lacks `added` (version 2,
 * or a version 3 a start that failed on it wrote back), or there is none. A doc that has `added` holds what the owner
 * chose since, and stays as it is; so does a home this step converted, which makes running it again do nothing.
 * Each accepted file of a connection banda shipped as a file (`SHIPPED_AS_FILES`) is added from when it was accepted;
 * its accounts, switches and listing stay as the doc holds them, read in today's shape. Nothing is removed: the
 * accepted files stay. A file of another name was a server the owner added by its address; that is not converted, and
 * neither is an entry that is not a file as those builds kept one: each is left out and said in the log.
 *
 * One commit, so a kill leaves the home before it or after it. The docs are defined here as format 9 stored them: a
 * released step never changes, whatever the build's own definitions become.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createSession, defineDoc, type JsonObject, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { connectedBefore4, emptyConnected } from "./connected-before-4.ts";

/** Every connection banda shipped as a file, 0.1.0-alpha.1 to 0.1.0-alpha.8; each still ships. */
export const SHIPPED_AS_FILES: ReadonlySet<string> = new Set(["calendar", "contacts", "drive", "github", "gmail"]);

const Accepted = defineDoc<{ files: { [path: string]: JsonObject } }>({
	kind: "banda.accepted",
	version: 1,
	scope: "session",
	initial: () => ({ files: {} }),
	checkpointWhen: () => true,
});

const NAME = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";
const PATH = new RegExp(`^connections/(${NAME})\\.md$`);

/** `wrap` wraps the storage the step commits through: fault injection in tests crashes around its commit. */
export async function connectionsAdded(
	home: string,
	log: (line: string) => void = () => {},
	wrap: (storage: Storage) => Storage = (storage) => storage,
): Promise<void> {
	const file = join(home, "durable.db");
	// a home marked and never opened stores nothing yet
	if (!existsSync(file)) return;
	// the doc as stored, before it is read in today's shape: whether any build since 0.1.0-alpha.9 wrote it
	let stored: JsonObject | undefined;
	const Connected = defineDoc<{ added: { [connection: string]: { at: number } } }>({
		kind: "banda.connections",
		version: 4,
		scope: "session",
		initial: emptyConnected,
		migrate: (value) => {
			stored = value as JsonObject;
			return connectedBefore4(value as never);
		},
		checkpointWhen: () => true,
	});
	const store = createSession(wrap(await openNodeSqliteStorage(file)));
	try {
		const there = (await store.snapshot(Connected, BACKGROUND_CONTEXT)) !== undefined;
		// none, or one no later build wrote: the step converts; one in version 4, or with `added`, holds the owner's since
		if (there && (stored === undefined || "added" in stored)) return;
		const { files } = (await store.snapshot(Accepted, BACKGROUND_CONTEXT)) ?? { files: {} };
		const added: { [connection: string]: { at: number } } = {};
		for (const [path, entry] of Object.entries(files)) {
			const name = PATH.exec(path)?.[1];
			if (name === undefined) continue;
			if (!SHIPPED_AS_FILES.has(name))
				log(
					`home: ${path} was a server added by its address in an earlier build; it is not carried over: add it again`,
				);
			else if (typeof entry?.text !== "string" || typeof entry.at !== "number" || !Number.isFinite(entry.at))
				log(`home: ${path} is not an accepted file as earlier builds kept one; ${name} is not added: add it again`);
			else added[name] = { at: entry.at };
		}
		if (Object.keys(added).length === 0) return;
		await store.commit(async (tx) => {
			const doc = await tx.doc(Connected);
			for (const [name, at] of Object.entries(added)) if (doc.added[name] === undefined) doc.added[name] = at;
		}, BACKGROUND_CONTEXT);
	} finally {
		await store.close(BACKGROUND_CONTEXT);
	}
}
