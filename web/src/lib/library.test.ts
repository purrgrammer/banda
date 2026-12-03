import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import type { ArtifactView } from "./api.ts";
import { libraryOf } from "./library.ts";

const CHATS = [1, 2, 3, 4];

/** An artifact as the daemon sends it: an id from a small set (so several views may share one), 1..4 versions. */
const artifact: fc.Arbitrary<ArtifactView> = fc
	.record({
		id: fc.constantFrom("a", "b", "c", "d", "e", "f"),
		chat: fc.constantFrom(...CHATS),
		at: fc.nat(1000),
		versions: fc.array(fc.option(fc.constantFrom(...CHATS), { nil: undefined }), { minLength: 1, maxLength: 4 }),
	})
	.map(({ id, chat, at, versions }) => ({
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
			...(by === undefined ? {} : { chat: by }),
		})),
		published: {},
		chat,
		at,
	}));

const input = fc.record({
	artifacts: fc.array(artifact, { maxLength: 12 }),
	chats: fc.uniqueArray(fc.constantFrom(...CHATS), { maxLength: CHATS.length }),
	limit: fc.integer({ min: 0, max: 8 }),
});

const theAgents = (view: ArtifactView, chats: ReadonlySet<number>) =>
	chats.has(view.chat) || view.versions.some((version) => version.chat !== undefined && chats.has(version.chat));

describe("an agent's Library", () => {
	it("lists each artifact once, at its latest version, only the agent's, newest first, at most the limit", () => {
		fc.assert(
			fc.property(input, ({ artifacts, chats, limit }) => {
				const own = new Set(chats);
				const rows = libraryOf(artifacts, own, limit);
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
				const all = libraryOf(artifacts, own);
				expect(all.slice(0, limit)).toEqual(rows);
				// every artifact of the agent is in the whole list
				const ids = new Set(artifacts.filter((view) => theAgents(view, own)).map((view) => view.id));
				expect(new Set(all.map((row) => row.id))).toEqual(ids);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
