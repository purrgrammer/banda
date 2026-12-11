/**
 * The step to format 8: the record of a routine or a watch the owner took out of effect before records said so is
 * marked `gone`, so a file written again at its path is another routine or watch, with an id of its own.
 *
 * Until then a removal left the record as it was, and only some removals left a mark elsewhere: allowing the box's
 * removal wrote `Accepted.removed[path]`, the owner's own Remove did not. What every removal left is a record with a
 * `sha` and nothing in effect at its path. Reconcile writes `sha` only on the record of a file in effect (it is the
 * hash of the accepted file a task runs), and every accept reconciles before it returns; nothing else writes it. So a
 * record that has a `sha` while nothing is in effect at its path was accepted once and is no longer: it is gone. A
 * record with no `sha` is a file the box proposed and the owner never allowed, left as it is: a later file at its path
 * is still that proposal.
 *
 * `gone` is the removal's time when the store kept one (`Accepted.removed[path]`), and this step's otherwise. Only
 * whether a record has `gone` decides anything; its time only says when, beside the chat's lines.
 *
 * One commit, so a kill leaves the home before it or after it, and a second run finds every such record marked. The
 * docs are defined here as format 7 stored them: a released step never changes, whatever the build's own definitions
 * become.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createSession, defineDoc, type JsonObject, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

type Held = { path: string; sha?: string; gone?: number };

// doc-shapes: a frozen view of a released version, not a document of this build
const Routines = defineDoc<{ routines: { [id: string]: Held } }>({
	kind: "banda.routines",
	version: 1,
	scope: "session",
	initial: () => ({ routines: {} }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 64,
});

// doc-shapes: a frozen view of a released version, not a document of this build
const Watches = defineDoc<{ watches: { [id: string]: Held } }>({
	kind: "banda.watches",
	version: 1,
	scope: "session",
	initial: () => ({ watches: {} }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 64,
});

// doc-shapes: a frozen view of a released version, not a document of this build
const Accepted = defineDoc<{ files: { [path: string]: JsonObject }; removed?: { [path: string]: number } }>({
	kind: "banda.accepted",
	version: 1,
	scope: "session",
	initial: () => ({ files: {} }),
	checkpointWhen: () => true,
});

/** `wrap` wraps the storage the step commits through: fault injection in tests crashes around its commit. */
export async function markGone(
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
	const now = Date.now();
	try {
		const { files, removed = {} } = (await store.snapshot(Accepted, BACKGROUND_CONTEXT)) ?? { files: {} };
		const mark = (records: { [id: string]: Held }) => {
			for (const record of Object.values(records))
				if (record.gone === undefined && record.sha !== undefined && files[record.path] === undefined)
					record.gone = removed[record.path] ?? now;
		};
		await store.commit(async (tx) => {
			// reads first: a transaction reads tables only until its first write
			const { routines } = await tx.doc(Routines);
			const { watches } = await tx.doc(Watches);
			mark(routines);
			mark(watches);
		}, BACKGROUND_CONTEXT);
	} finally {
		await store.close(BACKGROUND_CONTEXT);
	}
}
