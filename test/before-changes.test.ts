/**
 * A change an agent makes to a "before" file (DESIGN.md "The workspace") asks the owner the same way whatever the
 * change: made, rewritten or removed, a routine, a watch or the agent's own file. Each draws its card in the chat that
 * made it, makes the agent's row wait on the owner, and so gets the device notice any ask gets.
 */
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { awaiting, beforeFileAt } from "../src/box/tools.ts";
import { defaultAvatarFace } from "../src/core/avatar-face.ts";
import { BEFORE, type BeforeFile, beforeFile, OWN } from "../src/core/before-folders.ts";
import type { AgentView, ChatRow, Item, RoutineView, WatchView } from "../src/server/api.ts";
import { askNotices, bandRows, openAsks } from "../web/src/app/band.ts";
import { type Live, view } from "../web/src/lib/chat.ts";
import {
	CHANGE_FOLDERS,
	type ChangeSegment,
	changeAsks,
	changeCard,
	changedFiles,
	changeWords,
} from "../web/src/lib/segments/changes.ts";
import type { ViewContext } from "../web/src/lib/segments/types.ts";

const IDLE: Live = { busy: false, running: [], thinking: false };
const NOW = Date.parse("2026-12-14T12:00:00");
const SHA = "a".repeat(64);
const OTHER = "b".repeat(64);
const mara = { id: "mara", name: "Mara", face: defaultAvatarFace() };

/** The daemon's note on a call that changed `path`, a "before" file: its own words, never a copy of them. */
const note = (path: string) => {
	const { severity, code, message } = awaiting(path);
	return { severity, code, text: message };
};

/** A command the daemon told of changing `path`, a "before" file, as `bash` tells of each it changed. */
const ran = (path: string): Item[] => [
	{ id: 1, role: "assistant", text: "", calls: [{ id: "b1", name: "bash", args: { command: "the model's words" } }] },
	{
		id: 2,
		role: "tool",
		call: "b1",
		name: "bash",
		text: "",
		error: false,
		at: NOW,
		notes: [note(path)],
	},
];

const summary = { object: "https://github.com/purrgrammer/banda/pull/142", ask: "Say when it merges." };
const watch = (change: WatchView["change"]): WatchView => ({
	id: "w1",
	name: "pr-142",
	path: "agents/mara/watches/pr-142.md",
	agent: "mara",
	state: "allow",
	object: { key: "k", ref: "r", name: "banda#142", connection: "github", service: "GitHub" },
	accepted: { sha: SHA, watch: summary },
	change,
});
const routine = (change: RoutineView["change"]): RoutineView => ({
	id: "r1",
	name: "tea",
	agent: "mara",
	state: "allow",
	accepted: {
		sha: SHA,
		routine: { description: "Tea at nine", when: "Every day", schedule: "every 1d", runsADay: 1, ask: "Tea." },
	},
	change,
});
const own = (change: AgentView["change"]): AgentView => ({
	name: "mara",
	accepted: { sha: SHA, text: "", agent: mara as never },
	change,
});

/**
 * What the chat draws of the command (its line's words, and the card it takes: which, and for which view), what Mara's
 * row asks, the device notice that ask gets, and what a second look at the same rows notifies.
 */
function asked(path: string, context: { watches?: WatchView[]; routines?: RoutineView[]; agents?: AgentView[] }) {
	const ctx: ViewContext = { watches: [], routines: [], agents: [], ...context };
	const changes = view(ran(path), [], IDLE, ctx).filter(
		(segment): segment is ChangeSegment => segment.kind === "change",
	);
	const lines = changes.map((segment) => [segment.state, changeWords(segment)]);
	const cards = changes.flatMap((segment) => {
		const card = changeCard(segment);
		if (card === undefined) return [];
		return [[card.kind, card.kind === "agent" ? card.file.name : card.segment.id]];
	});
	const row: ChatRow = {
		chat: 2,
		origin: { gateway: "web", peer: "owner", thread: "agent:mara" },
		main: true,
		agent: "mara",
		title: "",
		state: "idle",
		asks: 0,
		unanswered: 0,
		unread: 0,
		reactions: 0,
		read: 0,
		at: NOW,
	};
	const rows = bandRows([mara], [row], [], false, NOW, changeAsks(ctx));
	const notices = askNotices(new Map(), rows).map(({ title, body }) => [title, body]);
	// the same ask, seen again (the next push of the same rows), is not said again
	const again = askNotices(openAsks(rows), rows).length;
	return { lines, cards, ask: rows[0]?.ask, notices, again };
}

describe("a change to a before file asks the owner, a removal as a write", () => {
	it("an agent removing its watch: a card in the chat, the agent waits on the owner, and the device says so", () => {
		const path = "agents/mara/watches/pr-142.md";
		expect(asked(path, { watches: [watch({ kind: "removed" })] })).toEqual({
			lines: [["pending", "Allow this change? The watch banda#142"]],
			cards: [["watch", "w1"]],
			ask: "stop following banda#142?",
			notices: [["Mara is waiting on you", "stop following banda#142?"]],
			again: 0,
		});
		// the same as a write to it
		expect(asked(path, { watches: [watch({ kind: "changed", sha: OTHER, watch: summary })] })).toEqual({
			lines: [["pending", "Allow this change? The watch banda#142"]],
			cards: [["watch", "w1"]],
			ask: "change how it follows banda#142?",
			notices: [["Mara is waiting on you", "change how it follows banda#142?"]],
			again: 0,
		});
	});
	it("a shared watch is found by its folder, never an agent's of the same name", () => {
		const shared = { ...watch({ kind: "removed" }), id: "w2", shared: true as const, path: "watches/pr-142.md" };
		const theirs = { ...watch(undefined), state: "active" as const };
		expect(asked("watches/pr-142.md", { watches: [theirs, shared] })).toEqual({
			lines: [["pending", "Allow this change? The watch banda#142"]],
			cards: [["watch", "w2"]],
			// a shared watch runs as its agent, whose row asks it
			ask: "stop following banda#142?",
			notices: [["Mara is waiting on you", "stop following banda#142?"]],
			again: 0,
		});
	});
	it("an agent removing its routine or its own file asks the same way", () => {
		expect(asked("agents/mara/routines/tea.md", { routines: [routine({ kind: "removed" })] })).toEqual({
			lines: [["pending", "Allow this change? The routine Tea at nine"]],
			cards: [["routine", "r1"]],
			ask: "stop Tea?",
			notices: [["Mara is waiting on you", "stop Tea?"]],
			again: 0,
		});
		expect(asked("agents/mara.md", { agents: [own({ kind: "removed" })] })).toEqual({
			lines: [["pending", "Allow this change? The agent Mara"]],
			cards: [["agent", "mara"]],
			ask: "remove its own file?",
			notices: [["Mara is waiting on you", "remove its own file?"]],
			again: 0,
		});
	});
	it("once answered, nothing waits and nothing is notified", () => {
		const answered = asked("agents/mara/watches/pr-142.md", { watches: [{ ...watch(undefined), state: "active" }] });
		expect(answered).toEqual({
			lines: [["done", "Allowed: the watch banda#142"]],
			cards: [],
			ask: undefined,
			notices: [],
			again: 0,
		});
	});
});

describe("the app reads every before folder the daemon tells of", () => {
	it("its table is keyed by the daemon's folders, no more and no fewer", () => {
		expect(Object.keys(CHANGE_FOLDERS).sort()).toEqual([...BEFORE].sort());
	});
	it("a path is a before file for the daemon exactly when the app reads it as one, and as the same file", () => {
		const good: [string, BeforeFile][] = [
			...BEFORE.map((folder): [string, BeforeFile] => [`${folder}/x-1.md`, { folder, name: "x-1" }]),
			...OWN.map((folder): [string, BeforeFile] => [
				`agents/mara/${folder}/x-1.md`,
				{ folder, name: "x-1", agent: "mara" },
			]),
		];
		const bad = [
			"agents/x/memory/y.md",
			"agents/x/routines/sub/y.md",
			"a.b.md",
			"agents/X/watches/y.md",
			"agents/x/watches/../routines/y.md",
			"agents/x.txt",
			"memory/y.md",
			"agents/x/y.md",
			"watches/Y.md",
		];
		const told = (path: string) => changedFiles(ran(path)[1] as Extract<Item, { role: "tool" }>);
		for (const [path, file] of [...good, ...bad.map((path) => [path, undefined] as const)]) {
			// the parser both sides call, on the path as given
			expect(beforeFile(path), path).toEqual(file);
			// the daemon normalises the path first (`..` resolved), then asks the same parser: a file it tells of is
			// one the app reads as the same file, and one it does not is none to the app either
			const daemon = beforeFileAt("/workspace", `/workspace/${path}`);
			const normal = posix.normalize(path);
			const read = beforeFile(normal);
			expect(daemon, path).toBe(read === undefined ? undefined : normal);
			expect(told(normal), path).toEqual(read === undefined ? [] : [{ ...read, path: normal }]);
		}
		// `..` is resolved before the parser: the file it names is a before file, read as that file
		expect(beforeFileAt("/workspace", "/workspace/agents/x/watches/../routines/y.md")).toBe("agents/x/routines/y.md");
	});
});
