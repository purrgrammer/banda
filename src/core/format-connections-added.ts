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
 * accepted files stay. A file of another name was a server: by its address (`url:`), or a command an agent wrote
 * (`command:`). Neither is converted, nor is an entry that is not a file as those builds kept one: each is left out and
 * said in the log, as what it was; the app shows each server so, to add again or forget (`earlierServers`).
 *
 * One commit, so a kill leaves the home before it or after it. The docs are defined here as format 9 stored them, and
 * a doc it writes is in Connected's version 4 as that version was, its shape and its conversion copied here: a released
 * step never changes, whatever the build's own definitions become.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createSession, defineDoc, type JsonObject, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

/** Every connection banda shipped as a file, 0.1.0-alpha.1 to 0.1.0-alpha.8; each still ships. */
export const SHIPPED_AS_FILES: ReadonlySet<string> = new Set(["calendar", "contacts", "drive", "github", "gmail"]);

// doc-shapes: a frozen view of a released version, not a document of this build
const Accepted = defineDoc<{ files: { [path: string]: JsonObject } }>({
	kind: "banda.accepted",
	version: 1,
	scope: "session",
	initial: () => ({ files: {} }),
	checkpointWhen: () => true,
});

/** Connected version 4 with nothing connected. */
const EMPTY_V4 = (): JsonObject => ({
	epoch: 0,
	connections: {},
	off: {},
	accounts: {},
	on: {},
	public: {},
	added: {},
	servers: {},
	reads: {},
	versions: 0,
});

/**
 * A version 1 to 3 doc in version 4: each field it lacks as `EMPTY_V4` has it, a listing's `sha` as its `version`, and
 * a tool switched off as `true` as the owner's.
 */
function inVersion4(old: JsonObject): JsonObject {
	const connections: JsonObject = {};
	for (const [name, listing] of Object.entries((old.connections ?? {}) as { [name: string]: JsonObject })) {
		if ("sha" in listing) {
			const { sha, ...rest } = listing;
			connections[name] = { ...rest, version: sha };
		} else connections[name] = listing;
	}
	const off: JsonObject = {};
	for (const [tool, why] of Object.entries((old.off ?? {}) as JsonObject)) off[tool] = why === true ? "owner" : why;
	return { ...EMPTY_V4(), ...old, connections, off };
}

const NAME = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";
const PATH = new RegExp(`^connections/(${NAME})\\.md$`);
/** A file's frontmatter giving `command:`: a server the agent wrote, run on the owner's computer, not one at an address. */
const COMMAND = /^---\r?\n(?:(?!---)[^\n]*\n)*?command:[ \t]*\S/;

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
	// doc-shapes: a frozen view of a released version, not a document of this build
	const Connected = defineDoc<{ added: { [connection: string]: { at: number } } }>({
		kind: "banda.connections",
		version: 4,
		scope: "session",
		initial: EMPTY_V4 as () => { added: { [connection: string]: { at: number } } },
		migrate: (value) => {
			stored = value as JsonObject;
			return inVersion4(stored) as { added: { [connection: string]: { at: number } } };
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
					typeof entry?.text === "string" && COMMAND.test(entry.text)
						? `home: ${path} was a server an agent wrote, run by its command, in an earlier build; it is not carried over: banda no longer runs one`
						: `home: ${path} was a server added by its address in an earlier build; it is not carried over: add it again`,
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
