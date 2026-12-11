/**
 * The step to format 5: every routine's record says where its file is (`path`). Until then a routine's id was that
 * place, `<agent>/<name>` for `agents/<agent>/routines/<name>.md` and `<name>` for a shared `routines/<name>.md`, and
 * this is the one reader of an id as a place: each record gets the path its id named, and keeps the id. An accepted
 * routine file with no record gets one, under the id it had. A record whose id named no place was no routine's, and
 * goes: nothing could reach it.
 *
 * One commit, so a kill leaves the home before it or after it, and a second run finds every record with its path. The
 * docs are defined here as format 4 stored them: a released step never changes, whatever the build's own definitions
 * become.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createSession, defineDoc, type JsonObject, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

// doc-shapes: a frozen view of a released version, not a document of this build
const Routines = defineDoc<{ routines: { [id: string]: { path?: string } } }>({
	kind: "banda.routines",
	version: 1,
	scope: "session",
	initial: () => ({ routines: {} }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 64,
});

// doc-shapes: a frozen view of a released version, not a document of this build
const Accepted = defineDoc<{ files: { [path: string]: JsonObject } }>({
	kind: "banda.accepted",
	version: 1,
	scope: "session",
	initial: () => ({ files: {} }),
	checkpointWhen: () => true,
});

const NAME = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";
const ID = new RegExp(`^(?:(${NAME})/)?(${NAME})$`);
const PATH = new RegExp(`^(?:agents/(${NAME})/)?routines/(${NAME})\\.md$`);

/** The file the id `id` named; undefined when it named none. */
function pathOf(id: string): string | undefined {
	const [, agent, name] = ID.exec(id) ?? [];
	if (name === undefined) return undefined;
	return agent === undefined ? `routines/${name}.md` : `agents/${agent}/routines/${name}.md`;
}

/** The id the routine file `path` had; undefined when it is no routine's file. */
function idOf(path: string): string | undefined {
	const [, agent, name] = PATH.exec(path) ?? [];
	if (name === undefined) return undefined;
	return agent === undefined ? name : `${agent}/${name}`;
}

/** `wrap` wraps the storage the step commits through: fault injection in tests crashes around its commit. */
export async function routinePaths(
	home: string,
	wrap: (storage: Storage) => Storage = (storage) => storage,
): Promise<void> {
	const file = join(home, "durable.db");
	// a home marked and never opened stores nothing yet
	if (!existsSync(file)) return;
	const storage = wrap(await openNodeSqliteStorage(file));
	// the store's documents alone, with no scheduler: a Harness would take every task a crash left running as cut off,
	// and an upgrade is no restart of them
	const store = createSession(storage);
	try {
		const accepted = Object.keys((await store.snapshot(Accepted, BACKGROUND_CONTEXT))?.files ?? {});
		await store.commit(async (tx) => {
			const { routines } = await tx.doc(Routines);
			for (const [id, record] of Object.entries(routines)) {
				if (record.path !== undefined) continue;
				const path = pathOf(id);
				if (path === undefined) delete routines[id];
				else record.path = path;
			}
			for (const path of accepted) {
				const id = idOf(path);
				if (id !== undefined) routines[id] ??= { path };
			}
		}, BACKGROUND_CONTEXT);
	} finally {
		await store.close(BACKGROUND_CONTEXT);
	}
}
