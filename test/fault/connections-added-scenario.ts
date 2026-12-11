/**
 * A home as 0.1.0-alpha.8 left its connections, in format 9 as later builds that failed on it left it, for the step that
 * adds the connections it had in effect (`src/core/format-connections-added.ts`), and what must hold wherever a run
 * of it stopped: the doc is as stored or converted with them added, never anything between, the accepted files never
 * change, and the mark says the build's format only over a converted doc.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, defineDoc, Harness, type JsonObject, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { Accepted, LEAD } from "../../src/core/agents.ts";
import { FORMAT_FLOOR, type FormatPoint, HOME_FORMAT, MIGRATIONS, migrateHome } from "../../src/core/format.ts";
import { connectionsAdded } from "../../src/core/format-connections-added.ts";
import { context, openStore } from "../../src/core/store.ts";

/** The format the step starts from. */
const FROM = 9;

const FILE = { sha: "f".repeat(64), text: "---\nservice: GitHub\n---\nGitHub.\n", at: 1_700_000_000_000 };
const FILES = { "connections/github.md": FILE, "connections/gmail.md": { ...FILE, at: 1_700_000_000_001 } };
/** Connected as 0.1.0-alpha.8 stored it, written back as version 3 by a start that failed on it. */
const OLD = {
	epoch: 1,
	connections: { github: { sha: FILE.sha, tools: {}, at: 5 } },
	off: { github__merge_pull_request: true },
	accounts: { github: { ana: { id: "ana", at: 6 } } },
	on: { [LEAD]: { github: ["ana"] } },
	public: {},
};
const ADDED = { github: { at: FILE.at }, gmail: { at: FILE.at + 1 } };

/** A home in format 9 holding connections as 0.1.0-alpha.8 stored them. */
export async function seed(home: string): Promise<void> {
	const stored = defineDoc<JsonObject>({
		kind: "banda.connections",
		version: 3,
		scope: "session",
		initial: () => ({}),
		checkpointWhen: () => true,
	});
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	await store.commit(async (tx) => {
		Object.assign((await tx.doc(Accepted)).files, FILES);
		Object.assign(await tx.doc(stored), OLD);
	}, context);
	await store.close(context);
	await writeFile(join(home, "format"), `${FROM}\n`);
}

/** The build's own steps, this one (from format 9) committing through `wrap`. */
export const migrate = (home: string, hit: (point: FormatPoint) => void, wrap: (storage: Storage) => Storage) =>
	migrateHome(home, {
		migrations: MIGRATIONS.map((step, i) =>
			i === FROM - FORMAT_FLOOR ? { ...step, run: (at: string) => connectionsAdded(at, () => {}, wrap) } : step,
		),
		hit,
	});

/** What the home stores, read with no step run: the doc as stored (`old` when it is still in an earlier version). */
async function stored(home: string) {
	let old: unknown;
	const Raw = defineDoc<JsonObject>({
		kind: "banda.connections",
		version: 4,
		scope: "session",
		initial: () => ({}),
		migrate: (value) => {
			old = value;
			return value;
		},
		checkpointWhen: () => true,
	});
	const store = await Harness.open(
		await openNodeSqliteStorage(join(home, "durable.db")),
		{ models: createModels(), registry: createRegistry() },
		context,
	);
	try {
		const doc = await store.snapshot(Raw, context);
		return { old, now: old === undefined ? doc : undefined, files: (await store.snapshot(Accepted, context))?.files };
	} finally {
		await store.close(context);
	}
}

/** Converted: in version 4, both added, the accounts and switches kept. */
const converted = (doc: unknown) => {
	const now = doc as { [field: string]: unknown } | undefined;
	return (
		now !== undefined &&
		same(now.added, ADDED) &&
		same(now.accounts, OLD.accounts) &&
		same(now.on, OLD.on) &&
		same(now.off, { github__merge_pull_request: "owner" })
	);
};

/** Wherever a run stopped: as stored or converted, the accepted files untouched, the mark never ahead. */
export async function checkStopped(home: string): Promise<void> {
	const mark = (await readFile(join(home, "format"), "utf8")).trim();
	const { old, now, files } = await stored(home);
	const filesNow = Object.fromEntries(Object.entries(files ?? {}).filter(([path]) => path.startsWith("connections/")));
	if (!same(filesNow, FILES)) throw new Error(`what is accepted changed: ${JSON.stringify(files)}`);
	const done = converted(now);
	if (!done && !same(old, OLD))
		throw new Error(`the doc is neither as stored nor converted: ${JSON.stringify({ old, now })}`);
	if (mark === `${HOME_FORMAT}` && !done) throw new Error("the mark says the build's format over a doc not converted");
	if (mark === `${FROM}` && done) throw new Error("the doc is converted under the earlier format's mark");
}

/** Once it finished: the build's format, the doc converted. */
export async function checkSettled(home: string): Promise<void> {
	const mark = await readFile(join(home, "format"), "utf8");
	if (mark !== `${HOME_FORMAT}\n`) throw new Error(`the mark is ${JSON.stringify(mark)}`);
	if (!converted((await stored(home)).now)) throw new Error(`the doc is ${JSON.stringify(await stored(home))}`);
	await checkStopped(home);
}
