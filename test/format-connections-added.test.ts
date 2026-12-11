/**
 * The step to format 10 (`src/core/format-connections-added.ts`): the connections banda ships that a home made by
 * 0.1.0-alpha.8 or earlier had in effect, as accepted files, are added; nothing else in the home changes.
 */
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, defineDoc, type JsonObject } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { Accepted, LEAD } from "../src/core/agents.ts";
import { Connected } from "../src/core/connections.ts";
import { connectionsAdded } from "../src/core/format-connections-added.ts";
import { context, openStore } from "../src/core/store.ts";
import { tempHome } from "./helpers.ts";

const open = (home: string) => openStore(home, { models: createModels(), registry: createRegistry() });

const FILE = { sha: "f".repeat(64), text: "---\nservice: GitHub\n---\nGitHub.\n", at: 1_700_000_000_000 };
/**
 * What 0.1.0-alpha.8 accepted: GitHub, a server by its address, one the agent wrote run by its command (its body names
 * an address, which is not its frontmatter), and an entry no build kept so.
 */
const FILES = {
	"connections/github.md": FILE,
	"connections/tides.md": { ...FILE, text: "---\nservice: Tides\nurl: https://tides.example/mcp\n---\n" },
	"connections/almanac.md": {
		...FILE,
		text: "---\nservice: Almanac\ncommand: almanac-mcp --port Vigo\n---\nOnce at https://almanac.example/mcp.\n",
	},
	"connections/gmail.md": { sha: "e".repeat(64) },
	"agents/sancho.md": FILE,
};
/** Connected as 0.1.0-alpha.8 stored it. */
const OLD = {
	epoch: 1,
	connections: { github: { sha: FILE.sha, tools: {}, at: 5 } },
	off: { github__merge_pull_request: true },
	accounts: { github: { ana: { id: "ana", at: 6 } } },
	on: { [LEAD]: { github: ["ana"] } },
	public: {},
};

/** A home holding `files` accepted and, unless undefined, `connections` as a doc of `version`. */
async function seed(files: JsonObject, connections?: JsonObject, version = 2): Promise<string> {
	const home = await tempHome();
	const doc = defineDoc<JsonObject>({
		kind: "banda.connections",
		version,
		scope: "session",
		initial: () => ({}),
		checkpointWhen: () => true,
	});
	const store = await open(home);
	await store.commit(async (tx) => {
		Object.assign((await tx.doc(Accepted)).files, files);
		if (connections !== undefined) Object.assign(await tx.doc(doc), connections);
	}, context);
	await store.close(context);
	return home;
}

async function read(home: string) {
	const store = await open(home);
	try {
		return {
			connected: await store.snapshot(Connected, context),
			files: (await store.snapshot(Accepted, context))?.files,
		};
	} finally {
		await store.close(context);
	}
}

describe("the connections a home made by 0.1.0-alpha.8 or earlier had in effect", () => {
	for (const version of [2, 3])
		it(`are added, from a doc stored as version ${version} without \`added\`; the rest is kept and said`, async () => {
			const home = await seed(FILES, OLD, version);
			const said: string[] = [];
			await connectionsAdded(home, (line) => said.push(line));
			const { connected, files } = await read(home);
			expect(connected?.added).toEqual({ github: { at: FILE.at } });
			// accounts, switches and listings as they were, in today's shape
			expect(connected).toMatchObject({
				epoch: 1,
				accounts: OLD.accounts,
				on: OLD.on,
				off: { github__merge_pull_request: "owner" },
				connections: { github: { version: FILE.sha, tools: {}, at: 5 } },
			});
			// the accepted files stay
			expect(files).toEqual(FILES);
			expect(said).toEqual([
				expect.stringMatching(/^home: connections\/tides\.md was a server added by its address/),
				"home: connections/almanac.md was a server an agent wrote, run by its command, in an earlier build; it is not carried over: banda no longer runs one",
				expect.stringMatching(/^home: connections\/gmail\.md is not an accepted file .* gmail is not added/),
			]);

			// a second run, as after a kill once the commit is in: nothing changes and nothing is said
			said.length = 0;
			await connectionsAdded(home, (line) => said.push(line));
			expect(await read(home)).toEqual({ connected, files });
			expect(said).toEqual([]);
		});

	it("are written in Connected's version 4 exactly as it was, which today's definition reads on to its own", async () => {
		const home = await seed(FILES, OLD, 2);
		await connectionsAdded(home);
		// the version and the value the step wrote, as stored: a view of the doc that converts nothing
		const db = new DatabaseSync(join(home, "durable.db"), { readOnly: true });
		const { version } = db
			.prepare(
				"SELECT r.version FROM documents d JOIN document_revisions r ON r.document_id = d.id WHERE d.kind IN (?, ?) ORDER BY r.seq DESC LIMIT 1",
			)
			.get("banda.connections", JSON.stringify("banda.connections")) as { version: number };
		db.close();
		expect(version).toBe(4);
		const asStored = defineDoc<JsonObject>({
			kind: "banda.connections",
			version: 4,
			scope: "session",
			initial: () => ({}),
			checkpointWhen: () => true,
		});
		const v4 = {
			epoch: 1,
			connections: { github: { version: FILE.sha, tools: {}, at: 5 } },
			off: { github__merge_pull_request: "owner" },
			accounts: OLD.accounts,
			on: OLD.on,
			public: {},
			added: { github: { at: FILE.at } },
			servers: {},
			reads: {},
			versions: 0,
		};
		const store = await open(home);
		try {
			expect(await store.snapshot(asStored, context)).toEqual(v4);
			// and today's definition reads it on: in version 4 as the step wrote it, until a later version converts it
			expect(await store.snapshot(Connected, context)).toEqual(
				Connected.definition.version === 4 ? v4 : Connected.definition.migrate?.(v4 as never, 4),
			);
		} finally {
			await store.close(context);
		}
	});

	it("are added into a new doc when the home stored none", async () => {
		const home = await seed(FILES);
		await connectionsAdded(home);
		expect((await read(home)).connected?.added).toEqual({ github: { at: FILE.at } });
	});

	it("are left as they are once a build since 0.1.0-alpha.9 wrote the doc: the owner chose since", async () => {
		const since = { ...OLD, off: {}, connections: {}, added: {}, servers: {}, reads: {}, versions: 0 };
		const home = await seed(FILES, since, 3);
		const before = await read(home);
		await connectionsAdded(home);
		expect(await read(home)).toEqual(before);
		expect(before.connected?.added).toEqual({});
	});

	it("leave a home with no store as it is", async () => {
		await connectionsAdded(await tempHome());
	});
});
