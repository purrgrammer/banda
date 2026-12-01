/**
 * Every call banda makes to a connection's server is counted, by connection, account, tool and what asked for it: an
 * agent's read, a write the owner approved, an object's card and a watch's look. A call refused before it goes counts
 * nothing, and Settings > Usage reads the counts back.
 */

import { createModels } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vitest";
import { AgentChats, LEAD } from "../src/core/agents.ts";
import { ConnectionCalls, callRecorder, readConnectionCalls } from "../src/core/connection-calls.ts";
import { objectAccess } from "../src/core/object-access.ts";
import type { ObjectRef } from "../src/core/objects.ts";
import { openWaits } from "../src/core/status.ts";
import { context, openStore } from "../src/core/store.ts";
import { readUsage, type UsagePage } from "../src/core/usage.ts";
import { answer } from "../src/core/wait.ts";
import { usage } from "../src/server/routes/usage.ts";
import { connectionDefinition, define, switchTool } from "./fixtures/connected.ts";
import { closeAll, fakes, open, web } from "./fixtures/connections-world.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { tempHome, until } from "./helpers.ts";

afterEach(closeAll);

const objects = {
	day: {
		card: "issue",
		name: "{day}",
		urls: ["https://cal.example/{day}"],
		ids: ["day:{day}"],
		fields: { title: "events.title" },
		reads: { events: { tool: "list_events", args: { day: "{day}" } } },
	},
};

async function calendar() {
	const fake = await startFakeMcp();
	fakes.push(fake);
	const s = await open(fake);
	await define(s, "cal", connectionDefinition({ url: fake.url, reads: ["list_events"], objects }));
	return { s, fake };
}

const counts = async (s: Awaited<ReturnType<typeof calendar>>["s"]) =>
	(await s.harness.snapshot(ConnectionCalls, context))?.connections ?? {};

describe("connection calls", () => {
	it("count an agent's read, an approved write, a card's read and a watch's read, each by its source", async () => {
		const { s, fake } = await calendar();
		s.model.plan(
			[{ tool: "cal__list_events", args: { day: "mon" } }],
			[{ tool: "cal__create_event", args: { title: "Tea", day: "mon" } }],
		);
		const ran = await s.say("what is on monday? and add tea");
		const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
		// drafted, not yet approved: only the read went out
		expect(await counts(s)).toEqual({ cal: { "": { list_events: { chat: 1 } } } });
		await answer(s.harness, wait.key, "approve", web, "bearer");
		await s.done(ran.turn);
		expect(await counts(s)).toEqual({ cal: { "": { list_events: { chat: 1 }, create_event: { approved: 1 } } } });

		const chat = ran.chat;
		expect((await s.harness.snapshot(AgentChats, context))?.chats[chat]).toBe(LEAD);
		const ref: ObjectRef = { connection: "cal", kind: "day", values: { day: "tue" } };
		const access = await s.harness.commit((tx) => objectAccess(tx, chat, ref, ""), context);
		if (access === undefined) throw new Error("the lead's chat has no access to the object");
		const authority = { chat, ref, stamp: access.stamp };
		expect(await s.capabilities.readFor("cal", undefined, "list_events", { day: "tue" }, authority, "card")).toEqual({
			text: expect.stringContaining("list_events ok"),
		});
		await s.capabilities.readFor("cal", undefined, "list_events", { day: "tue" }, authority, "watch");
		await s.capabilities.readFor("cal", undefined, "list_events", { day: "tue" }, authority, "watch");
		expect(fake.calls.map((call) => call.tool)).toEqual([
			"list_events",
			"create_event",
			"list_events",
			"list_events",
			"list_events",
		]);
		expect(await counts(s)).toEqual({
			cal: { "": { list_events: { chat: 1, card: 1, watch: 2 }, create_event: { approved: 1 } } },
		});
		expect(await readConnectionCalls(s.harness, context)).toEqual([
			{ connection: "cal", account: "", tool: "list_events", chat: 1, approved: 0, card: 1, watch: 2, total: 4 },
			{ connection: "cal", account: "", tool: "create_event", chat: 0, approved: 1, card: 0, watch: 0, total: 1 },
		]);
	});

	it("a call refused before it goes counts nothing", async () => {
		const { s, fake } = await calendar();
		await switchTool(s, "cal__list_events", false);
		s.model.plan([{ tool: "cal__list_events", args: { day: "mon" } }]);
		const ran = await s.say("what is on monday?");
		await s.done(ran.turn);
		expect((await s.results(ran.chat))[0]?.error).toBe(true);
		// a denied write does not go out either
		s.model.plan([{ tool: "cal__create_event", args: { title: "Tea", day: "mon" } }]);
		const write = await s.say("add tea");
		const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
		await answer(s.harness, wait.key, "deny", web, "bearer");
		await s.done(write.turn);
		expect(fake.calls).toEqual([]);
		expect(await counts(s)).toEqual({});
		expect(await readConnectionCalls(s.harness, context)).toEqual([]);
	});

	it("Settings > Usage reads them, most called first; the report without them is what read_usage answers", async () => {
		const harness = await openStore(await tempHome(), { models: createModels(), registry: createRegistry() });
		try {
			const record = callRecorder(harness);
			await record("x", "ana", "search", "watch");
			await record("x", "ana", "search", "watch");
			await record("x", "ana", "post", "approved");
			await record("cal", "", "list_events", "card");
			const started = (await usage.start?.({ harness } as never)) as {
				route: (request: { method: string; path: string }) => Promise<{ body: UsagePage }>;
			};
			const answered = await started.route({ method: "GET", path: "/usage" });
			expect(answered.body.connections).toEqual([
				{ connection: "x", account: "ana", tool: "search", chat: 0, approved: 0, card: 0, watch: 2, total: 2 },
				{ connection: "cal", account: "", tool: "list_events", chat: 0, approved: 0, card: 1, watch: 0, total: 1 },
				{ connection: "x", account: "ana", tool: "post", chat: 0, approved: 1, card: 0, watch: 0, total: 1 },
			]);
			expect(await readUsage(harness, context)).not.toHaveProperty("connections");
		} finally {
			await harness.close(context);
		}
	});

	it("a record that fails is logged, and never rejects", async () => {
		const lines: string[] = [];
		const record = callRecorder(
			{
				commit: async () => {
					throw new Error("disk full");
				},
			},
			(line) => lines.push(line),
		);
		await expect(record("x", "ana", "search", "chat")).resolves.toBeUndefined();
		expect(lines).toEqual(["call to x not recorded: disk full"]);
	});
});
