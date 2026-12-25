/**
 * A home in format 12 whose coding sessions are as every build through it stored them (`banda.harnesses` version 1, a
 * report cut with no blob named), for the step to the format in which a long report names the blob that holds it whole
 * (`src/core/format.ts`), and what must hold wherever a run of it stopped: the step converts nothing, so every session
 * reads back through today's definition exactly as it was stored, and the mark says the build's format once it settled.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, defineDoc, Harness, type JsonObject } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { type FormatPoint, HOME_FORMAT, migrateHome } from "../../src/core/format.ts";
import { Harnesses } from "../../src/core/harness.ts";
import { context, openStore } from "../../src/core/store.ts";

/** The format the step starts from. */
export const FROM = 12;

/** As format 12 stored them: an account, and an ended session whose report was cut at 4,000 characters. */
const SEEDED = {
	accounts: { fake: { folder: "~/code", agents: ["sancho"] } },
	sessions: {
		"7": {
			chat: 1,
			agent: "sancho",
			harness: "fake",
			folder: "~/code",
			prompt: "fix",
			state: "closed",
			at: 1,
			ended: 2,
			steps: [
				{ kind: "asked", text: "fix" },
				{ kind: "said", text: `${"x".repeat(4000)}\n… (cut)` },
			],
			dropped: 0,
			notes: [],
		},
	},
};

/** A home in format 12 holding coding sessions as format 12 stored them. */
export async function seed(home: string): Promise<void> {
	const stored = defineDoc<{ accounts: { [harness: string]: JsonObject }; sessions: { [task: string]: JsonObject } }>({
		kind: "banda.harnesses",
		version: 1,
		scope: "session",
		initial: () => ({ accounts: {}, sessions: {} }),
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

/** Wherever a run stopped: every session as it was stored, read through today's definition with no step run. */
export async function checkStopped(home: string): Promise<void> {
	const store = await Harness.open(
		await openNodeSqliteStorage(join(home, "durable.db")),
		{ models: createModels(), registry: createRegistry() },
		context,
	);
	try {
		const harnesses = await store.snapshot(Harnesses, context);
		if (!same(harnesses, SEEDED)) throw new Error(`the sessions changed: ${JSON.stringify(harnesses)}`);
	} finally {
		await store.close(context);
	}
}

/** Once it finished: the build's format, over the sessions as they were. */
export async function checkSettled(home: string): Promise<void> {
	const mark = await readFile(join(home, "format"), "utf8");
	if (mark !== `${HOME_FORMAT}\n`) throw new Error(`the mark is ${JSON.stringify(mark)}`);
	await checkStopped(home);
}
