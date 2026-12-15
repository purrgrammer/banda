import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import type { ArtifactView } from "./api.ts";
import { libraryOf } from "./library.ts";

const CHATS = [1, 2, 3, 4];
const AGENTS = ["mara", "lead"];
const AGENT = "mara";
/** Who published a version or an artifact: an agent it says, or none (published before banda recorded it). */
const said = fc.option(fc.constantFrom(...AGENTS), { nil: undefined });

/** An artifact as the daemon sends it: an id from a small set (so several views may share one), 1..4 versions. */
const artifact: fc.Arbitrary<ArtifactView> = fc
	.record({
		id: fc.constantFrom("a", "b", "c", "d", "e", "f"),
		chat: fc.constantFrom(...CHATS),
		agent: said,
		at: fc.nat(1000),
		versions: fc.array(fc.record({ chat: fc.option(fc.constantFrom(...CHATS), { nil: undefined }), agent: said }), {
			minLength: 1,
			maxLength: 4,
		}),
	})
	.map(({ id, chat, agent, at, versions }) => ({
		id,
		title: `Title ${id}`,
		path: `/workspace/${id}.md`,
		mimeType: "text/markdown",
		kind: "markdown" as const,
		versions: versions.map((by, n) => ({
			n: n + 1,
			sha: "0".repeat(64),
			size: 1,
			at,
			by: "companion" as const,
			...(by.chat === undefined ? {} : { chat: by.chat }),
			...(by.agent === undefined ? {} : { agent: by.agent }),
		})),
		published: {},
		chat,
		...(agent === undefined ? {} : { agent }),
		at,
	}));

const input = fc.record({
	artifacts: fc.array(artifact, { maxLength: 12 }),
	chats: fc.uniqueArray(fc.constantFrom(...CHATS), { maxLength: CHATS.length }),
	limit: fc.integer({ min: 0, max: 8 }),
});

/** The agent's: one of them says the agent, or says none and was published from one of its chats. */
const theAgents = (view: ArtifactView, chats: ReadonlySet<number>) =>
	[view, ...view.versions].some((one) =>
		one.agent === undefined ? one.chat !== undefined && chats.has(one.chat) : one.agent === AGENT,
	);

describe("an agent's Library", () => {
	it("lists each artifact once, at its latest version, only the agent's, newest first, at most the limit", () => {
		fc.assert(
			fc.property(input, ({ artifacts, chats, limit }) => {
				const own = new Set(chats);
				const rows = libraryOf(artifacts, AGENT, own, limit);
				// once each: never another row for another version of the same artifact
				expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
				expect(rows.length).toBeLessThanOrEqual(limit);
				for (const row of rows) {
					const views = artifacts.filter((view) => view.id === row.id && theAgents(view, own));
					// published from one of the agent's chats, never another agent's
					expect(views.length).toBeGreaterThan(0);
					// the latest the agent has of it, and that one's current version
					const latest = Math.max(...views.map((view) => view.at));
					expect(row.at).toBe(latest);
					const shown = views.find((view) => view.at === row.at);
					expect(row.version).toBe(shown?.versions.at(-1)?.n);
				}
				// newest first, ties by id
				for (let n = 1; n < rows.length; n++) {
					const [before, after] = [rows[n - 1], rows[n]];
					if (before === undefined || after === undefined) continue;
					expect(before.at > after.at || (before.at === after.at && before.id < after.id)).toBe(true);
				}
				// a limit only cuts: what shows is the start of the whole list
				const all = libraryOf(artifacts, AGENT, own);
				expect(all.slice(0, limit)).toEqual(rows);
				// every artifact of the agent is in the whole list
				const ids = new Set(artifacts.filter((view) => theAgents(view, own)).map((view) => view.id));
				expect(new Set(all.map((row) => row.id))).toEqual(ids);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	// the agent's routed chats, as the shell's rows list them; a routine's run (7) and a room's conversation (8) are none
	const ROWS = new Set([1]);
	const view = (
		id: string,
		chat: number,
		agent?: string,
		versions: Partial<ArtifactView["versions"][number]>[] = [{}],
	) =>
		({
			id,
			title: id,
			path: `/workspace/${id}.md`,
			mimeType: "text/markdown",
			kind: "markdown",
			versions: versions.map((version, n) => ({
				n: n + 1,
				sha: "0".repeat(64),
				size: 1,
				at: n,
				by: "companion",
				chat,
				...(agent === undefined ? {} : { agent }),
				...version,
			})),
			published: {},
			chat,
			...(agent === undefined ? {} : { agent }),
			at: 1,
		}) as ArtifactView;

	it("lists what the agent published from a routine's run or a group's room, by the agent it says", () => {
		const rows = libraryOf([view("run", 7, AGENT), view("room", 8, AGENT)], AGENT, ROWS);
		expect(rows.map((row) => row.id).sort()).toEqual(["room", "run"]);
	});

	it("lists an artifact made before the agent was recorded by its chats, as before", () => {
		expect(libraryOf([view("old", 1), view("elsewhere", 7)], AGENT, ROWS).map((row) => row.id)).toEqual(["old"]);
	});

	it("never lists another agent's artifact, whatever chat it came from", () => {
		expect(libraryOf([view("theirs", 1, "lead"), view("theirs-run", 7, "lead")], AGENT, ROWS)).toEqual([]);
	});

	it("lists an artifact another agent made once the agent published a version of it", () => {
		const shared = view("shared", 9, "lead", [{}, { chat: 7, agent: AGENT }]);
		expect(libraryOf([shared], AGENT, ROWS).map((row) => row.id)).toEqual(["shared"]);
	});
});
