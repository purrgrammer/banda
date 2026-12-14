/**
 * A change an agent makes to a "before" file (DESIGN.md "The workspace") asks the owner the same way whatever the
 * change: made, rewritten or removed, a routine, a watch or the agent's own file. Each draws its card in the chat that
 * made it, makes the agent's row wait on the owner, and so gets the device notice any ask gets.
 */
import { describe, expect, it } from "vitest";
import { defaultAvatarFace } from "../src/core/avatar-face.ts";
import type { AgentView, ChatRow, Item, RoutineView, WatchView } from "../src/server/api.ts";
import { askNotices, bandRows } from "../web/src/app/band.ts";
import { changesWaiting } from "../web/src/app/waiting.ts";
import { type Live, view } from "../web/src/lib/chat.ts";
import { changeWords } from "../web/src/lib/segments/changes.ts";
import type { ViewContext } from "../web/src/lib/segments/types.ts";

const IDLE: Live = { busy: false, running: [], thinking: false };
const NOW = Date.parse("2026-12-14T12:00:00");
const SHA = "a".repeat(64);
const OTHER = "b".repeat(64);
const mara = { id: "mara", name: "Mara", face: defaultAvatarFace() };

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
		notes: [{ severity: "info", code: "awaits-acceptance", text: `${path} takes effect only once the owner…` }],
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

/** What the chat draws of the command, what Mara's row asks, and the device notice that ask gets. */
function asked(path: string, context: { watches?: WatchView[]; routines?: RoutineView[]; agents?: AgentView[] }) {
	const ctx: ViewContext = { watches: [], routines: [], agents: [], ...context };
	const lines = view(ran(path), [], IDLE, ctx).flatMap((segment) =>
		segment.kind === "change" ? [[segment.state, changeWords(segment)]] : [],
	);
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
	const waiting = changesWaiting(ctx.routines ?? [], ctx.watches ?? [], ctx.agents ?? []);
	const rows = bandRows([mara], [row], [], false, NOW, waiting);
	const notices = askNotices(new Map(), rows).map(({ title, body }) => [title, body]);
	return { lines, ask: rows[0]?.ask, notices };
}

describe("a change to a before file asks the owner, a removal as a write", () => {
	it("an agent removing its watch: a card in the chat, the agent waits on the owner, and the device says so", () => {
		const path = "agents/mara/watches/pr-142.md";
		expect(asked(path, { watches: [watch({ kind: "removed" })] })).toEqual({
			lines: [["pending", "Allow this change? The watch banda#142"]],
			ask: "stop following banda#142?",
			notices: [["Mara is waiting on you", "stop following banda#142?"]],
		});
		// the same as a write to it
		expect(asked(path, { watches: [watch({ kind: "changed", sha: OTHER, watch: summary })] })).toEqual({
			lines: [["pending", "Allow this change? The watch banda#142"]],
			ask: "change how it follows banda#142?",
			notices: [["Mara is waiting on you", "change how it follows banda#142?"]],
		});
	});
	it("a shared watch is found by its folder, never an agent's of the same name", () => {
		const shared = { ...watch({ kind: "removed" }), id: "w2", shared: true as const, path: "watches/pr-142.md" };
		const theirs = { ...watch(undefined), state: "active" as const };
		expect(asked("watches/pr-142.md", { watches: [theirs, shared] }).lines).toEqual([
			["pending", "Allow this change? The watch banda#142"],
		]);
	});
	it("an agent removing its routine or its own file asks the same way", () => {
		expect(asked("agents/mara/routines/tea.md", { routines: [routine({ kind: "removed" })] })).toEqual({
			lines: [["pending", "Allow this change? The routine Tea at nine"]],
			ask: "stop Tea?",
			notices: [["Mara is waiting on you", "stop Tea?"]],
		});
		expect(asked("agents/mara.md", { agents: [own({ kind: "removed" })] })).toEqual({
			lines: [["pending", "Allow this change? The agent Mara"]],
			ask: "remove its own file?",
			notices: [["Mara is waiting on you", "remove its own file?"]],
		});
	});
	it("once answered, nothing waits and nothing is notified", () => {
		const answered = asked("agents/mara/watches/pr-142.md", { watches: [{ ...watch(undefined), state: "active" }] });
		expect(answered).toEqual({ lines: [["done", "Allowed: the watch banda#142"]], ask: undefined, notices: [] });
	});
});
