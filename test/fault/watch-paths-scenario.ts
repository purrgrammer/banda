/**
 * A home as a build from before watch ids were minted left it, for the step that gives every watch's record its file's
 * path (`src/core/format-watch-paths.ts`), and what must hold wherever a run of it stopped: the records are all as
 * that build stored them or all converted, never some of each, and the mark says the build's format only over
 * converted ones.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, defineDoc, Harness, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { Accepted, shaOf } from "../../src/core/agents.ts";
import { FORMAT_FLOOR, type FormatPoint, HOME_FORMAT, MIGRATIONS, migrateHome } from "../../src/core/format.ts";
import { watchPaths } from "../../src/core/format-watch-paths.ts";
import { context, openStore } from "../../src/core/store.ts";

/** The format the step starts from. */
const FROM = 5;

/** The watches' records as format 5 stored them: by their file's place, with no path. */
const Placed = defineDoc<{ watches: { [id: string]: { path?: string; agent?: string; since?: number } } }>({
	kind: "banda.watches",
	version: 1,
	scope: "session",
	initial: () => ({ watches: {} }),
	checkpointWhen: () => true,
});

const TEXT = "---\nobject: https://github.com/o/r/pull/1\n---\nTell me.\n";
const FILE = { sha: shaOf(TEXT), text: TEXT, at: 1 };
const ACCEPTED = ["agents/mara/watches/pr.md", "watches/pr.md", "agents/mara/watches/issue.md"];

/** As stored before the step: two watches with records, one a key that named no place, one accepted file with none. */
const SEEDED = { "mara/pr": { agent: "mara", since: 5 }, pr: { since: 2 }, "a/b/c": {} };
const CONVERTED = {
	"mara/pr": { path: "agents/mara/watches/pr.md", agent: "mara", since: 5 },
	pr: { path: "watches/pr.md", since: 2 },
	"mara/issue": { path: "agents/mara/watches/issue.md" },
};

/** A home in format 5 holding watches as that build stored them. */
export async function seed(home: string): Promise<void> {
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	await store.commit(async (tx) => {
		Object.assign((await tx.doc(Placed)).watches, structuredClone(SEEDED));
		const { files } = await tx.doc(Accepted);
		for (const path of ACCEPTED) files[path] = FILE;
	}, context);
	await store.close(context);
	await writeFile(join(home, "format"), `${FROM}\n`);
}

/** The build's own steps, the watches' one (from format 5) committing through `wrap`. */
export const migrate = (home: string, hit: (point: FormatPoint) => void, wrap: (storage: Storage) => Storage) =>
	migrateHome(home, {
		migrations: MIGRATIONS.map((step, i) =>
			i === FROM - FORMAT_FLOOR ? { ...step, run: (at: string) => watchPaths(at, wrap) } : step,
		),
		hit,
	});

/** What the home stores, read with no step run: the store opened as it is. */
async function stored(home: string) {
	const store = await Harness.open(
		await openNodeSqliteStorage(join(home, "durable.db")),
		{ models: createModels(), registry: createRegistry() },
		context,
	);
	try {
		return {
			watches: (await store.snapshot(Placed, context))?.watches,
			accepted: Object.keys((await store.snapshot(Accepted, context))?.files ?? {}).filter((path) =>
				path.includes("watches/"),
			),
		};
	} finally {
		await store.close(context);
	}
}

/** Wherever a run stopped: all as seeded or all converted, the accepted files untouched, the mark never ahead. */
export async function checkStopped(home: string): Promise<void> {
	const mark = (await readFile(join(home, "format"), "utf8")).trim();
	const { watches, accepted } = await stored(home);
	if (!same(accepted.sort(), [...ACCEPTED].sort())) throw new Error(`the accepted files are ${accepted.join()}`);
	const converted = same(watches, CONVERTED);
	if (!converted && !same(watches, SEEDED))
		throw new Error(`the records are neither as stored nor converted: ${JSON.stringify(watches)}`);
	if (mark === `${HOME_FORMAT}` && !converted)
		throw new Error("the mark says the build's format over unconverted records");
	if (mark === `${FROM}` && converted) throw new Error("the records are converted under the earlier format's mark");
}

/** Once it finished: the build's format, every record with its path under the id it had. */
export async function checkSettled(home: string): Promise<void> {
	const mark = await readFile(join(home, "format"), "utf8");
	if (mark !== `${HOME_FORMAT}\n`) throw new Error(`the mark is ${JSON.stringify(mark)}`);
	const { watches } = await stored(home);
	if (!same(watches, CONVERTED)) throw new Error(`the records are ${JSON.stringify(watches)}`);
	await checkStopped(home);
}
