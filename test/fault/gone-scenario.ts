/**
 * A home as a build from before records said a removal left it, for the step that marks the routines and watches the
 * owner removed `gone` (`src/core/format-gone.ts`), and what must hold wherever a run of it stopped: the records are
 * all as that build stored them or all marked, never some of each, and the mark says the build's format only over
 * marked ones.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, defineDoc, Harness, type JsonObject, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { Accepted, shaOf } from "../../src/core/agents.ts";
import { FORMAT_FLOOR, type FormatPoint, HOME_FORMAT, MIGRATIONS, migrateHome } from "../../src/core/format.ts";
import { markGone } from "../../src/core/format-gone.ts";
import { Routines } from "../../src/core/routines.ts";
import { context, openStore } from "../../src/core/store.ts";
import { Watches } from "../../src/core/watches.ts";

/** The format the step starts from. */
const FROM = 7;

const TEXT = "---\ndescription: Tea\nevery: 1d\n---\nTea.\n";
const FILE = { sha: shaOf(TEXT), text: TEXT, at: 1 };

/** As stored before the step, of `kind`: one removed by the owner, one whose removal was allowed, one live, one proposed. */
const seeded = (kind: "routines" | "watches") => ({
	removed: { path: `${kind}/removed.md`, since: 1, sha: FILE.sha },
	allowed: { path: `${kind}/allowed.md`, since: 1, sha: FILE.sha },
	live: { path: `${kind}/live.md`, since: 1, sha: FILE.sha },
	proposed: { path: `${kind}/allowed.md` },
});
const REMOVED = { "routines/allowed.md": 5, "watches/allowed.md": 6 };
const IN_EFFECT = ["routines/live.md", "watches/live.md"];

/** Watches as a build at format 7 stored them: version 1. */
const Stored = defineDoc<{ watches: { [id: string]: JsonObject } }>({
	kind: "banda.watches",
	version: 1,
	scope: "session",
	initial: () => ({ watches: {} }),
	checkpointWhen: () => true,
});

/** A home in format 7 holding routines and watches as that build stored them. */
export async function seed(home: string): Promise<void> {
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	await store.commit(async (tx) => {
		Object.assign((await tx.doc(Routines)).routines, seeded("routines"));
		Object.assign((await tx.doc(Stored)).watches, seeded("watches"));
		const accepted = await tx.doc(Accepted);
		for (const path of IN_EFFECT) accepted.files[path] = FILE;
		accepted.removed = { ...REMOVED };
	}, context);
	await store.close(context);
	await writeFile(join(home, "format"), `${FROM}\n`);
}

/** The build's own steps, this one (from format 7) committing through `wrap`. */
export const migrate = (home: string, hit: (point: FormatPoint) => void, wrap: (storage: Storage) => Storage) =>
	migrateHome(home, {
		migrations: MIGRATIONS.map((step, i) =>
			i === FROM - FORMAT_FLOOR ? { ...step, run: (at: string) => markGone(at, wrap) } : step,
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
			routines: (await store.snapshot(Routines, context))?.routines,
			watches: (await store.snapshot(Watches, context))?.watches,
			accepted: await store.snapshot(Accepted, context),
		};
	} finally {
		await store.close(context);
	}
}

/** Whether `records` are `kind`'s as seeded, each removed one marked: when its removal was kept, or at the step's time. */
function marked(kind: "routines" | "watches", records: unknown): boolean {
	const all = records as { [id: string]: { gone?: number } } | undefined;
	const at = all?.removed?.gone;
	if (at === undefined || at < 1_700_000_000_000) return false;
	const allowed = REMOVED[`${kind}/allowed.md`];
	const expected = seeded(kind);
	return same(all, {
		...expected,
		removed: { ...expected.removed, gone: at },
		allowed: { ...expected.allowed, gone: allowed },
	});
}

/** Wherever a run stopped: all as seeded or all marked, the accepted files untouched, the mark never ahead. */
export async function checkStopped(home: string): Promise<void> {
	const mark = (await readFile(join(home, "format"), "utf8")).trim();
	const { routines, watches, accepted } = await stored(home);
	const files = Object.keys(accepted?.files ?? {}).filter((path) => /^(routines|watches)\//.test(path));
	if (!same(files.sort(), [...IN_EFFECT].sort()) || !same(accepted?.removed, REMOVED))
		throw new Error(`what is accepted changed: ${JSON.stringify(accepted)}`);
	const done = marked("routines", routines) && marked("watches", watches);
	const untouched = same(routines, seeded("routines")) && same(watches, seeded("watches"));
	if (!done && !untouched)
		throw new Error(`the records are neither as stored nor marked: ${JSON.stringify({ routines, watches })}`);
	if (mark === `${HOME_FORMAT}` && !done) throw new Error("the mark says the build's format over unmarked records");
	if (mark === `${FROM}` && done) throw new Error("the records are marked under the earlier format's mark");
}

/** Once it finished: the build's format, every removed record marked and no other. */
export async function checkSettled(home: string): Promise<void> {
	const mark = await readFile(join(home, "format"), "utf8");
	if (mark !== `${HOME_FORMAT}\n`) throw new Error(`the mark is ${JSON.stringify(mark)}`);
	const { routines, watches } = await stored(home);
	if (!marked("routines", routines) || !marked("watches", watches))
		throw new Error(`the records are ${JSON.stringify({ routines, watches })}`);
	await checkStopped(home);
}
