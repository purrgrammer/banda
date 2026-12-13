/**
 * A home in format 10 whose watches are as 0.2.0 (format 8) and every build since stored them (`banda.watches`
 * version 1), for the step to the format in which a watch's record may say `unreadable` (`src/core/format.ts`), and
 * what must hold wherever a run of it stopped: the step converts nothing, so every record reads back through today's
 * definition exactly as it was stored, and the mark says the build's format once it settled.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, defineDoc, Harness, type JsonObject } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { type FormatPoint, HOME_FORMAT, migrateHome } from "../../src/core/format.ts";
import { context, openStore } from "../../src/core/store.ts";
import { Watches } from "../../src/core/watches.ts";

/** The format the step starts from. */
export const FROM = 10;

/** As 0.2.0 stored them: one its connection could not read, said as a service it could not reach; one paused. */
const SEEDED = {
	wabcdefghjk: {
		path: "agents/mara/watches/run.md",
		agent: "mara",
		since: 5,
		looked: 9,
		next: 12,
		failed: { at: 9, why: "GitHub is not connected for Mara", since: 5, told: 8 },
	},
	wmnpqrstuvw: { path: "watches/pr.md", agent: "mara", since: 2, seen: 3, paused: "limit" },
};

/** A home in format 10 holding watches as 0.2.0 stored them. */
export async function seed(home: string): Promise<void> {
	const stored = defineDoc<{ watches: { [id: string]: JsonObject } }>({
		kind: "banda.watches",
		version: 1,
		scope: "session",
		initial: () => ({ watches: {} }),
		checkpointWhen: () => true,
	});
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	await store.commit(async (tx) => {
		(await tx.doc(stored)).watches = structuredClone(SEEDED);
	}, context);
	await store.close(context);
	await writeFile(join(home, "format"), `${FROM}\n`);
}

/** The build's own steps from the home's format. */
export const migrate = (home: string, hit: (point: FormatPoint) => void) => migrateHome(home, { hit });

/** Wherever a run stopped: every record as it was stored, read through today's definition with no step run. */
export async function checkStopped(home: string): Promise<void> {
	const store = await Harness.open(
		await openNodeSqliteStorage(join(home, "durable.db")),
		{ models: createModels(), registry: createRegistry() },
		context,
	);
	try {
		const watches = (await store.snapshot(Watches, context))?.watches;
		if (!same(watches, SEEDED)) throw new Error(`the records changed: ${JSON.stringify(watches)}`);
	} finally {
		await store.close(context);
	}
}

/** Once it finished: the build's format, over the records as they were. */
export async function checkSettled(home: string): Promise<void> {
	const mark = await readFile(join(home, "format"), "utf8");
	if (mark !== `${HOME_FORMAT}\n`) throw new Error(`the mark is ${JSON.stringify(mark)}`);
	await checkStopped(home);
}
