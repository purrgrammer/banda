/** A coding session that waits on the owner counts as a wait in the chat that shows it: the chat says so, and counts it once. */
import { type ConversationId, createRegistry, type TaskId } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { Accepted, AgentChats, agentPath, LEAD_TEXT } from "../src/core/agents.ts";
import { Harnesses, type HarnessSession } from "../src/core/harness.ts";
import { RoutineRuns } from "../src/core/routines.ts";
import { sessionShownIn, status } from "../src/core/status.ts";
import { context, openStore } from "../src/core/store.ts";
import { Routes } from "../src/core/turn.ts";
import { Watches } from "../src/core/watches.ts";
import { groupRows } from "../src/server/routes/groups.ts";
import { sessionView } from "../src/server/routes/harnesses.ts";
import { Faults } from "./fault/faults.ts";
import { watchScenario } from "./fault/watch-scenario.ts";
import { echoModels } from "./fixtures/models.ts";
import { tempHome } from "./helpers.ts";

const ASK = { id: "a1", kind: "execute", command: "npm test" };
const BASE: HarnessSession = {
	chat: 1,
	agent: "sancho",
	harness: "fake",
	folder: "/tmp/project",
	prompt: "fix it",
	state: "working",
	at: 1,
	steps: [],
	dropped: 0,
	notes: [],
};

/** A store with the lead's chat, and a routine's run that speaks in it: each its own conversation, as the daemon makes them. */
async function store() {
	const harness = await openStore(await tempHome(), { models: echoModels().models, registry: createRegistry() });
	const { chat, run } = await harness.commit(async (tx) => {
		const made = async () => Number((await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
		const chat = await made();
		const run = await made();
		(await tx.doc(Accepted)).files[agentPath("sancho")] = { sha: "s", text: LEAD_TEXT, at: 1 };
		(await tx.doc(AgentChats)).chats[chat] = "sancho";
		(await tx.doc(Routes)).chats[chat] = { origin: { gateway: "web", peer: "owner", thread: "main" }, agent: "sancho" };
		(await tx.doc(RoutineRuns)).runs[run] = {
			agent: "sancho",
			routine: "ci",
			chat,
			wake: { routine: "ci", due: 1, description: "Watch CI" },
		};
		return { chat, run };
	}, context);
	expect(await harness.conversation(run as ConversationId, context)).toBeDefined();
	const session = (more: Partial<HarnessSession> = {}): HarnessSession => ({
		chat,
		agent: "sancho",
		harness: "fake",
		folder: "/tmp/project",
		prompt: "fix the tests",
		state: "working",
		at: 1,
		steps: [],
		dropped: 0,
		notes: [],
		...more,
	});
	const put = (sessions: { [task: string]: HarnessSession }) =>
		harness.commit(async (tx) => {
			(await tx.doc(Harnesses)).sessions = sessions;
			return undefined;
		}, context);
	const row = async () => (await status(harness)).chats.find((one) => one.chat === chat);
	/** Where the app is told the session of conversation `at` is shown. */
	const shownIn = (at: number) => harness.commit((tx) => sessionShownIn(tx, { chat: at }), context);
	return { harness, chat, run, session, put, row, shownIn };
}

describe("a coding session waiting on the owner", () => {
	it("counts once while it asks, and no more once answered, stopped or ended", async () => {
		const s = await store();
		// only working: nothing waits on the owner
		await s.put({ 1: s.session() });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		// it asks: the chat waits on the owner, one ask
		await s.put({ 1: s.session({ state: "waiting", asks: [ASK] }) });
		expect(await s.row()).toMatchObject({ state: "waiting", asks: 1 });
		// two sessions, one asking twice, one working: three asks, the working one counts nothing
		await s.put({
			1: s.session({ state: "waiting", asks: [ASK, { ...ASK, id: "a2" }] }),
			2: s.session({ state: "waiting", asks: [ASK] }),
			3: s.session(),
		});
		expect(await s.row()).toMatchObject({ state: "waiting", asks: 3 });
		// answered, before the session hands the answer on: it no longer waits on the owner
		await s.put({ 1: s.session({ state: "waiting", asks: [ASK], answers: { a1: true } }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		// stopped by the owner, before it ends
		await s.put({ 1: s.session({ state: "waiting", asks: [ASK], stop: true }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		// ended
		await s.put({ 1: s.session({ state: "stopped", asks: [ASK], ended: 2 }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		// a session in a conversation no row shows says nothing of this one
		await s.put({ 1: s.session({ chat: s.run + 1, state: "waiting", asks: [ASK] }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		await s.harness.close(context);
	});

	it("started by a routine's run, counts in the chat the run speaks in, as the run's approvals do", async () => {
		const s = await store();
		await s.put({ 1: s.session({ chat: s.run, state: "waiting", asks: [ASK] }) });
		expect(await s.row()).toMatchObject({ state: "waiting", asks: 1 });
		expect((await status(s.harness)).asks).toEqual({ [s.chat]: 1 });
		// the app is told the same chat: its cards are drawn where its ask is counted
		expect(await s.shownIn(s.run)).toBe(s.chat);
		expect(await s.shownIn(s.chat)).toBe(s.chat);
		await s.put({ 1: s.session({ chat: s.run, state: "waiting", asks: [ASK], answers: { a1: false } }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		await s.put({ 1: s.session({ chat: s.run, state: "done", asks: [ASK], ended: 2 }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		await s.harness.close(context);
	});

	it("started in a run's conversation that is not the routine's agent's, stays in its own conversation", async () => {
		const s = await store();
		// the run's conversation is another agent's: nothing of it is shown in the routine's agent's chat
		await s.harness.commit(async (tx) => {
			(await tx.doc(AgentChats)).chats[s.run] = "mara";
			return undefined;
		}, context);
		await s.put({ 1: s.session({ chat: s.run, state: "waiting", asks: [ASK] }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		expect((await status(s.harness)).asks).toEqual({ [s.run]: 1 });
		expect(await s.shownIn(s.run)).toBe(s.run);
		await s.harness.close(context);
	});

	it("started in a watch's wake, is shown and counted in the chat the wake runs in: its agent's own, which has a row", async () => {
		const seen: { conversation: number; shownIn: number; row: unknown }[] = [];
		await watchScenario(await tempHome(), new Faults(), {
			act: async (_step, { harness }) => {
				const turn = (await harness.snapshot(Watches, context))?.watches["banda-142"]?.turn;
				if (turn === undefined || seen.length > 0) return;
				const graph = await harness.watchTaskGraph(context);
				const conversation = Number(graph.value.tasks[turn as TaskId]?.conversationId);
				await graph.stop();
				// the wake's turn made a call that started a session, and the session asks
				await harness.commit(async (tx) => {
					(await tx.doc(Harnesses)).sessions[1] = { ...BASE, chat: conversation, state: "waiting", asks: [ASK] };
				}, context);
				seen.push({
					conversation,
					shownIn: await harness.commit((tx) => sessionShownIn(tx, { chat: conversation }), context),
					row: (await status(harness)).chats.find((one) => one.chat === conversation),
				});
			},
		});
		expect(seen).toHaveLength(1);
		expect(seen[0]?.shownIn).toBe(seen[0]?.conversation);
		expect(seen[0]?.row).toMatchObject({ agent: "mara", asks: 1 });
	});

	it("in a group, one member's asking session counts once, another's working one not at all", async () => {
		const s = await store();
		const [sancho, mara] = await s.harness.commit(async (tx) => {
			const made = async () => Number((await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
			return [await made(), await made()];
		}, context);
		const room = {
			room: 1,
			name: "Trip",
			at: 1,
			members: ["sancho", "mara"],
			working: [],
			executions: { sancho, mara },
		};
		const groups = { rooms: async () => [room], log: async () => [] } as unknown as Parameters<typeof groupRows>[0];
		await s.put({
			1: s.session({ chat: sancho ?? 0, state: "waiting", asks: [ASK] }),
			2: s.session({ chat: mara ?? 0, agent: "mara" }),
		});
		expect(await groupRows(groups, s.harness)).toMatchObject([{ room: 1, asks: 1, asking: [] }]);
		await s.put({ 1: s.session({ chat: sancho ?? 0, state: "waiting", asks: [ASK], answers: { a1: true } }) });
		expect(await groupRows(groups, s.harness)).toMatchObject([{ room: 1, asks: 0 }]);
		await s.harness.close(context);
	});

	it("is offered to the app only while its asks still wait: an answered one is not", () => {
		const view = (more: Partial<HarnessSession>) => sessionView(1, { ...BASE, ...more }, new Map(), 7).asks;
		expect(view({ state: "waiting", asks: [ASK, { ...ASK, id: "a2" }] })).toEqual([ASK, { ...ASK, id: "a2" }]);
		expect(view({ state: "waiting", asks: [ASK, { ...ASK, id: "a2" }], answers: { a1: true } })).toEqual([
			{ ...ASK, id: "a2" },
		]);
		expect(view({ state: "waiting", asks: [ASK], answers: { a1: false } })).toBeUndefined();
		expect(view({ state: "waiting", asks: [ASK], stop: true })).toBeUndefined();
		expect(view({ state: "failed", asks: [ASK], ended: 2 })).toBeUndefined();
		// where it is shown is what it is given, beside the conversation it started in
		expect(sessionView(1, BASE, new Map(), 7)).toMatchObject({ chat: 1, shownIn: 7 });
	});
});
