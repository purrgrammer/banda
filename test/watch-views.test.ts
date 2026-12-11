import { describe, expect, it } from "vitest";
import type { Item, WatchView } from "../src/server/api.ts";
import { type Live, shown, view, watchWords } from "../web/src/lib/chat.ts";
import { watchCallWords } from "../web/src/lib/segments/watches.ts";
import { sawWords, watchRows } from "../web/src/lib/watches.ts";

const NOW = new Date(2026, 10, 2, 9, 0).getTime();
const SHA = "a".repeat(64);
const summary = {
	object: "https://github.com/acme/banda/pull/142",
	account: "bandarra",
	until: "merged",
	ask: "Tell me when it is approved.",
};
const object = {
	key: "github/bandarra/pull_request:acme/banda#142",
	ref: "github:pull_request:acme/banda#142",
	name: "acme/banda #142",
	connection: "github",
	service: "GitHub",
};

describe("watches in the app", () => {
	const idle: Live = { busy: false, running: [], thinking: false };
	const wrote = { kind: "watch" as const, id: "banda-142", name: "banda-142", sha: SHA, change: "added" as const };
	const call = (
		id: number,
		args: object,
		result?: { error: boolean; text: string; receipt?: Extract<Item, { role: "tool" }>["receipt"] },
	): Item[] => [
		{ id, role: "assistant", text: "", calls: [{ id: `c${id}`, name: "watch", args: args as never }] },
		...(result === undefined ? [] : [{ id: id + 1, role: "tool" as const, call: `c${id}`, name: "watch", ...result }]),
	];

	it("a watch call's line follows the watch: waiting, following, paused, done, not set up, removed since", () => {
		const items = call(
			2,
			{ object: summary.object, ask: summary.ask },
			{ error: false, text: "Wrote", receipt: wrote },
		);
		const line = (watches: WatchView[], watchesRemoved?: { [id: string]: number }) =>
			view(items, [], idle, { watches, ...(watchesRemoved === undefined ? {} : { watchesRemoved }) }).flatMap(shown);
		expect(
			line([
				{
					agent: "mara",
					id: "banda-142",
					name: "banda-142",
					path: "watches/banda-142.md",
					state: "allow",
					change: { kind: "added", sha: SHA, watch: summary },
				},
			]),
		).toEqual(["Wants to follow https://github.com/acme/banda/pull/142"]);
		const accepted = { sha: SHA, watch: summary };
		expect(
			line([
				{
					agent: "mara",
					id: "banda-142",
					name: "banda-142",
					path: "watches/banda-142.md",
					state: "active",
					accepted,
					object,
				},
			]),
		).toEqual(["Followed acme/banda #142"]);
		expect(
			line([
				{
					agent: "mara",
					id: "banda-142",
					name: "banda-142",
					path: "watches/banda-142.md",
					state: "paused",
					accepted,
					object,
					paused: "owner",
				},
			]),
		).toEqual(["Paused following acme/banda #142"]);
		expect(
			line([
				{
					agent: "mara",
					id: "banda-142",
					name: "banda-142",
					path: "watches/banda-142.md",
					state: "done",
					accepted,
					object,
					done: { at: NOW, why: "merged" },
				},
			]),
		).toEqual(["Finished following acme/banda #142: merged"]);
		expect(line([])).toEqual(["Isn't following banda-142"]);
		expect(line([], { "banda-142": NOW })).toEqual(["Stopped following banda-142"]);
		expect(
			view(
				call(2, {}, { error: true, text: "Not written: no connection can follow that link." }),
				[],
				idle,
				{},
			).flatMap(shown),
		).toEqual(["Couldn't follow it: no connection can follow that link"]);
	});

	it("a watch's change is a line in the chat, with the object beneath; the last says what ended it", () => {
		const items: Item[] = [
			{ id: 1, role: "watch", watch: "banda-142", object, changes: ["ana approved", "lint failed"], text: "", at: NOW },
			{ id: 2, role: "watch", watch: "banda-142", object, changes: ["merged"], text: "", ended: "merged", at: NOW },
			{ id: 3, role: "watch", watch: "banda-142", object, changes: ["checks finished"], text: "", tell: true, at: NOW },
		];
		const segments = view(items, [], idle, {});
		expect(segments.map((segment) => segment.kind)).toEqual(["watch", "watch", "watch"]);
		expect(segments.flatMap((segment) => shown(segment)[0])).toEqual([
			"acme/banda #142 · ana approved, lint failed",
			"acme/banda #142 · done: merged",
			"acme/banda #142 · checks finished",
		]);
		expect(watchWords({ object, changes: ["merged", "closed"], ended: "merged" })).toBe(
			"acme/banda #142 · closed · done: merged",
		);
		expect(watchWords({ object, changes: ["lint failed", "merged"], resumed: true })).toBe(
			"acme/banda #142 · while paused: lint failed, merged",
		);
		// what came together while its last run went names when the first of it came
		expect(watchWords({ object, changes: ["ana approved", "bob commented"], burst: NOW })).toMatch(
			/^acme\/banda #142 · since 09:00.*: ana approved, bob commented$/,
		);
		expect(watchWords({ object, changes: ["lint failed"], gap: true })).toBe(
			"acme/banda #142 · lint failed · some changes may be missing",
		);
	});

	it("a watch paused at its wakes a day is an error line that says so", () => {
		const items: Item[] = [
			{
				id: 4,
				role: "notice",
				text: "",
				watch: { watch: "banda-142", name: "acme/banda #142", why: "", since: NOW, at: NOW, wakesADay: 24 },
				at: NOW,
			},
		];
		const [line] = view(items, [], idle, {});
		expect(shown(line as Parameters<typeof shown>[0])[0]).toBe(
			"acme/banda #142 · paused: it woke 24 times today, the most it may. Resume it in the panel",
		);
	});

	it("a watch unable to look for an hour is an error line that opens the watch", () => {
		const items: Item[] = [
			{
				id: 4,
				role: "notice",
				text: "",
				watch: {
					watch: "banda-142",
					name: "acme/banda #142",
					service: "GitHub",
					why: "GitHub did not answer",
					since: NOW,
					at: NOW + 60 * 60_000,
				},
				at: NOW + 60 * 60_000,
			},
		];
		const [line] = view(items, [], idle, {});
		expect(line).toMatchObject({ kind: "notice", watch: "banda-142" });
		expect(shown(line as Parameters<typeof shown>[0])[0]).toMatch(
			/^acme\/banda #142 · can't reach GitHub since 09:00.* · GitHub did not answer$/,
		);
	});

	it("the panel's rows: what it follows, until what, what it last saw, and a change waiting for the owner", () => {
		const accepted = { sha: SHA, watch: summary };
		const rows = watchRows(
			[
				{
					agent: "mara",
					id: "banda-142",
					name: "banda-142",
					path: "watches/banda-142.md",
					state: "active",
					accepted,
					object,
					looked: NOW - 60_000,
					next: NOW + 29 * 60_000,
					saw: ["ana approved"],
					sawAt: NOW - 60_000,
				},
				{
					agent: "mara",
					id: "banda-150",
					name: "banda-150",
					path: "watches/banda-150.md",
					state: "allow",
					change: { kind: "added", sha: SHA, watch: summary },
				},
				{
					agent: "mara",
					id: "banda-98",
					name: "banda-98",
					path: "watches/banda-98.md",
					state: "failing",
					accepted,
					object,
					looked: NOW,
					failed: { at: NOW, why: "GitHub did not answer", since: NOW - 50 * 60_000 },
				},
				{
					agent: "mara",
					id: "banda-77",
					name: "banda-77",
					path: "watches/banda-77.md",
					state: "done",
					accepted,
					object,
					done: { at: NOW, why: "merged" },
				},
				{
					agent: "mara",
					id: "banda-60",
					name: "banda-60",
					path: "watches/banda-60.md",
					state: "done",
					accepted,
					object,
					failed: { at: NOW, why: "GitHub is not connected for Mara", since: NOW },
					done: { at: NOW, why: "GitHub as @bandarra was switched off for Mara", authority: true },
				},
				{ agent: "otto", id: "other", name: "other", path: "watches/other.md", state: "active", accepted, object },
				{
					agent: "mara",
					id: "banda-150b",
					name: "banda-150b",
					path: "watches/banda-150b.md",
					state: "active",
					accepted,
					object,
					saw: ["lint failed"],
					sawAt: NOW,
					behind: NOW,
				},
			],
			"mara",
			NOW,
		);
		expect(rows.map((row) => row.id)).toEqual([
			"banda-142",
			"banda-150",
			"banda-98",
			"banda-77",
			"banda-60",
			"banda-150b",
		]);
		expect(rows[0]).toMatchObject({ name: "acme/banda #142", service: "GitHub", until: "until merged", paused: false });
		// the clock's words are the locale's: "today 09:29", or "today 09:29 AM"
		expect(rows[0]?.next).toMatch(/^today 09:29/);
		expect(rows[0]?.saw).toMatch(/^Saw today 08:59.*: ana approved$/);
		expect(rows[1]).toMatchObject({ waiting: "set up", name: summary.object });
		// failing, it says since when it could not reach the service, never "nothing new"
		expect(rows[2]?.failing).toBe(true);
		expect(rows[2]?.saw).toMatch(/^Can't reach GitHub since today 08:10.*: GitHub did not answer$/);
		expect(rows[3]?.done).toBe(true);
		expect(rows[3]?.ended).toBe(false);
		expect(rows[3]?.saw).toMatch(/^Done today 09:00.*: merged$/);
		// ended by authority: it says why, and no longer says it fails
		expect(rows[4]).toMatchObject({ done: true, ended: true, failing: false });
		expect(rows[4]?.saw).toMatch(/^Ended today 09:00.*: GitHub as @bandarra was switched off for Mara$/);
		// paused alone at its wakes a day, it says so
		expect(
			sawWords(
				{
					agent: "mara",
					id: "x",
					name: "x",
					path: "watches/x.md",
					state: "paused",
					accepted: { sha: SHA, watch: { ...summary, wakesADay: 24 } },
					paused: "limit",
					saw: ["lint failed"],
					sawAt: NOW,
				},
				NOW,
			),
		).toBe("Paused itself: it woke 24 times today, the most it may");
		// behind: its newest wake had a gap, and the row says so until one without
		expect(rows[0]?.behind).toBe(false);
		expect(rows[5]?.behind).toBe(true);
		expect(rows[5]?.saw).toMatch(/^Saw today 09:00.*: lint failed; some changes may be missing$/);
		expect(
			sawWords({ agent: "mara", id: "x", name: "x", path: "watches/x.md", state: "active", looked: NOW }, NOW),
		).toMatch(/^Looked today 09:00.*, nothing new$/);
		// stopped by the owner's switch: it says so in those words, never "can't reach"
		expect(
			sawWords(
				{
					agent: "mara",
					id: "x",
					name: "x",
					path: "watches/x.md",
					state: "failing",
					failed: { at: NOW, since: NOW, off: true, why: 'You turned off "issue read" for GitHub.' },
				},
				NOW,
			),
		).toBe('Stopped: You turned off "issue read" for GitHub.');
		// its account to sign in again: the owner's to renew, in Connections' words, never "can't reach", never in red
		const signIn = {
			agent: "mara",
			id: "x",
			name: "x",
			path: "watches/x.md",
			state: "failing" as const,
			object,
			failed: {
				at: NOW,
				since: NOW,
				signIn: true as const,
				why: "GitHub needs a new sign-in: sign in again in Connections.",
			},
		};
		expect(sawWords(signIn, NOW)).toBe("GitHub needs a new sign-in: sign in again in Connections.");
		expect(watchCallWords({ state: "done", name: "x", watch: signIn }, "Mara")).toBe(
			"Mara can't follow acme/banda #142: GitHub needs a new sign-in",
		);
		expect(watchRows([{ ...signIn, accepted: { sha: SHA, watch: summary } }], "mara", NOW)[0]).toMatchObject({
			failing: true,
			stopped: true,
			behind: false,
		});
		// reading behind: a walk of pages is open, and the row says since when until it reaches what it kept
		const walking = {
			agent: "mara",
			id: "x",
			name: "x",
			path: "watches/x.md",
			state: "active" as const,
			looked: NOW,
			pages: { since: NOW },
		};
		expect(sawWords(walking, NOW)).toMatch(/^Behind since today 09:00.*: more came than a page holds/);
		expect(watchRows([{ ...walking, accepted: { sha: SHA, watch: summary } }], "mara", NOW)[0]?.behind).toBe(true);
	});
});
