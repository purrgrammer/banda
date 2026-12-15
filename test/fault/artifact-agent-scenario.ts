/**
 * A home in format 11 whose artifacts are as every build through it stored them (`banda.artifacts` version 1, no
 * `agent`), for the step to the format in which an artifact says which agent published it (`src/core/format.ts`), and
 * what must hold wherever a run of it stopped: the step converts nothing, so every artifact reads back through today's
 * definition exactly as it was stored, and the mark says the build's format once it settled.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, defineDoc, Harness, type JsonObject } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { Artifacts } from "../../src/core/artifacts.ts";
import { type FormatPoint, HOME_FORMAT, migrateHome } from "../../src/core/format.ts";
import { context, openStore } from "../../src/core/store.ts";

/** The format the step starts from. */
export const FROM = 11;

/** As format 11 stored them: one published from a chat twice, then edited by the owner. */
const SEEDED = {
	artifacts: {
		"0123456789abcdef": {
			gen: 1,
			title: "Tide tables",
			path: "/workspace/tides.md",
			mimeType: "text/markdown",
			kind: "markdown",
			chat: 3,
			at: 9,
			versions: [
				{ n: 1, sha: "a".repeat(64), size: 5, at: 7, by: "companion", chat: 3, call: "c1" },
				{ n: 2, sha: "b".repeat(64), size: 6, at: 8, by: "companion", chat: 5, call: "c2", change: "Friday" },
				{ n: 3, sha: "c".repeat(64), size: 7, at: 9, by: "owner", said: "a line", box: "written" },
			],
			published: { "3:c1": 1, "5:c2": 2 },
			held: "c".repeat(64),
		},
	},
	made: 1,
};

/** A home in format 11 holding artifacts as format 11 stored them. */
export async function seed(home: string): Promise<void> {
	const stored = defineDoc<{ artifacts: { [id: string]: JsonObject }; made: number }>({
		kind: "banda.artifacts",
		version: 1,
		scope: "session",
		initial: () => ({ artifacts: {}, made: 0 }),
		checkpointWhen: () => true,
	});
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	await store.commit(async (tx) => {
		Object.assign(await tx.doc(stored), structuredClone(SEEDED));
	}, context);
	await store.close(context);
	await writeFile(join(home, "format"), `${FROM}\n`);
}

/** The build's own steps from the home's format. */
export const migrate = (home: string, hit: (point: FormatPoint) => void) => migrateHome(home, { hit });

/** Wherever a run stopped: every artifact as it was stored, read through today's definition with no step run. */
export async function checkStopped(home: string): Promise<void> {
	const store = await Harness.open(
		await openNodeSqliteStorage(join(home, "durable.db")),
		{ models: createModels(), registry: createRegistry() },
		context,
	);
	try {
		const artifacts = await store.snapshot(Artifacts, context);
		if (!same(artifacts, SEEDED)) throw new Error(`the artifacts changed: ${JSON.stringify(artifacts)}`);
	} finally {
		await store.close(context);
	}
}

/** Once it finished: the build's format, over the artifacts as they were. */
export async function checkSettled(home: string): Promise<void> {
	const mark = await readFile(join(home, "format"), "utf8");
	if (mark !== `${HOME_FORMAT}\n`) throw new Error(`the mark is ${JSON.stringify(mark)}`);
	await checkStopped(home);
}
