/** A coding session that waits on the owner counts as a wait in its chat: the chat says so, and counts it once. */
import { createRegistry } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { Harnesses, type HarnessSession } from "../src/core/harness.ts";
import { status } from "../src/core/status.ts";
import { context, openStore } from "../src/core/store.ts";
import { Routes } from "../src/core/turn.ts";
import { echoModels } from "./fixtures/models.ts";
import { tempHome } from "./helpers.ts";

const CHAT = 7;
const ASK = { id: "a1", kind: "execute", command: "npm test" };

const session = (more: Partial<HarnessSession> = {}): HarnessSession => ({
	chat: CHAT,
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

async function store() {
	const harness = await openStore(await tempHome(), { models: echoModels().models, registry: createRegistry() });
	await harness.commit(async (tx) => {
		(await tx.doc(Routes)).chats[CHAT] = {
			origin: { gateway: "web", peer: "owner", thread: "main" },
			agent: "sancho",
		};
		return undefined;
	}, context);
	const put = (sessions: { [task: string]: HarnessSession }) =>
		harness.commit(async (tx) => {
			(await tx.doc(Harnesses)).sessions = sessions;
			return undefined;
		}, context);
	const row = async () => (await status(harness)).chats.find((chat) => chat.chat === CHAT);
	return { harness, put, row };
}

describe("a coding session waiting on the owner", () => {
	it("counts once while it asks, and no more once answered, stopped or ended", async () => {
		const s = await store();
		// only working: nothing waits on the owner
		await s.put({ 1: session() });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		// it asks: the chat waits on the owner, one ask
		await s.put({ 1: session({ state: "waiting", asks: [ASK] }) });
		expect(await s.row()).toMatchObject({ state: "waiting", asks: 1 });
		// two sessions, one asking twice, one working: three asks, the working one counts nothing
		await s.put({
			1: session({ state: "waiting", asks: [ASK, { ...ASK, id: "a2" }] }),
			2: session({ state: "waiting", asks: [ASK] }),
			3: session(),
		});
		expect(await s.row()).toMatchObject({ state: "waiting", asks: 3 });
		// answered, before the session hands the answer on: it no longer waits on the owner
		await s.put({ 1: session({ state: "waiting", asks: [ASK], answers: { a1: true } }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		// stopped by the owner, before it ends
		await s.put({ 1: session({ state: "waiting", asks: [ASK], stop: true }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		// ended
		await s.put({ 1: session({ state: "stopped", asks: [ASK], ended: 2 }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		// a session in another chat says nothing of this one
		await s.put({ 1: session({ chat: CHAT + 1, state: "waiting", asks: [ASK] }) });
		expect(await s.row()).toMatchObject({ state: "idle", asks: 0 });
		await s.harness.close(context);
	});
});
