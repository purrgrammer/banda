/**
 * A home as a build from before routine ids were minted left it, for the step that gives every routine's record its
 * file's path (`src/core/format-routine-paths.ts`), and what must hold wherever a run of it stopped: the records are
 * all as that build stored them or all converted, never some of each, and the mark says the build's format only over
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
import { routinePaths } from "../../src/core/format-routine-paths.ts";
import { context, openStore } from "../../src/core/store.ts";

/** The routines' records as format 4 stored them: by their file's place, with no path. */
const Placed = defineDoc<{ routines: { [id: string]: { path?: string; agent?: string; since?: number } } }>({
	kind: "banda.routines",
	version: 1,
	scope: "session",
	initial: () => ({ routines: {} }),
	checkpointWhen: () => true,
});

const TEXT = "---\ndescription: Tea\nevery: 1d\n---\nTea.\n";
const FILE = { sha: shaOf(TEXT), text: TEXT, at: 1 };
const ACCEPTED = ["agents/mara/routines/tea.md", "routines/tea.md", "agents/mara/routines/brief.md"];

/** As stored before the step: two routines with records, one a key that named no place, one accepted file with none. */
const SEEDED = { "mara/tea": { agent: "mara", since: 5 }, tea: { since: 2 }, "a/b/c": {} };
const CONVERTED = {
	"mara/tea": { path: "agents/mara/routines/tea.md", agent: "mara", since: 5 },
	tea: { path: "routines/tea.md", since: 2 },
	"mara/brief": { path: "agents/mara/routines/brief.md" },
};

/** A home in the floor's format holding routines as that build stored them. */
export async function seed(home: string): Promise<void> {
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	await store.commit(async (tx) => {
		Object.assign((await tx.doc(Placed)).routines, structuredClone(SEEDED));
		const { files } = await tx.doc(Accepted);
		for (const path of ACCEPTED) files[path] = FILE;
	}, context);
	await store.close(context);
	await writeFile(join(home, "format"), `${FORMAT_FLOOR}\n`);
}

/** The build's own steps, the routines' one (from format 4) committing through `wrap`. */
export const migrate = (home: string, hit: (point: FormatPoint) => void, wrap: (storage: Storage) => Storage) =>
	migrateHome(home, {
		migrations: MIGRATIONS.map((step, i) =>
			i === 4 - FORMAT_FLOOR ? { ...step, run: (at: string) => routinePaths(at, wrap) } : step,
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
			routines: (await store.snapshot(Placed, context))?.routines,
			accepted: Object.keys((await store.snapshot(Accepted, context))?.files ?? {}).filter((path) =>
				path.includes("routines/"),
			),
		};
	} finally {
		await store.close(context);
	}
}

/** Wherever a run stopped: all as seeded or all converted, the accepted files untouched, the mark never ahead. */
export async function checkStopped(home: string): Promise<void> {
	const mark = (await readFile(join(home, "format"), "utf8")).trim();
	const { routines, accepted } = await stored(home);
	if (!same(accepted.sort(), [...ACCEPTED].sort())) throw new Error(`the accepted files are ${accepted.join()}`);
	const converted = same(routines, CONVERTED);
	if (!converted && !same(routines, SEEDED))
		throw new Error(`the records are neither as stored nor converted: ${JSON.stringify(routines)}`);
	if (mark === `${HOME_FORMAT}` && !converted)
		throw new Error("the mark says the build's format over unconverted records");
	if (mark === `${FORMAT_FLOOR}` && converted) throw new Error("the records are converted under the floor's mark");
}

/** Once it finished: the build's format, every record with its path under the id it had. */
export async function checkSettled(home: string): Promise<void> {
	const mark = await readFile(join(home, "format"), "utf8");
	if (mark !== `${HOME_FORMAT}\n`) throw new Error(`the mark is ${JSON.stringify(mark)}`);
	const { routines } = await stored(home);
	if (!same(routines, CONVERTED)) throw new Error(`the records are ${JSON.stringify(routines)}`);
	await checkStopped(home);
}
