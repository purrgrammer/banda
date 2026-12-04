/**
 * Which tools a script may call (DESIGN.md "Agents": least tools holds inside a script): pi resolves a nested call among
 * `agent.callable`, the enabled tools whose `callers` include "tools". banda's registry sets `callers` on every tool it
 * installs, so a script reaches exactly `SCRIPTABLE` and a connection's reads among what the agent's file enables:
 * nothing that speaks to the owner or asks them, no effect, no write, however the tool itself was registered.
 */
import type { ConversationId, ToolRegistration } from "@earendil-works/pi-durable";
import { AgentDoc, defineExtension, defineTool } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import { context } from "../src/core/store.ts";
import { scriptCallers, toolRegistry } from "../src/core/tool-discovery.ts";
import { isConnectionTool, SCRIPTABLE } from "../src/core/toolsets.ts";
import { connectionDefinition, define } from "./fixtures/connected.ts";
import { closeAll, fakes, open } from "./fixtures/connections-world.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";

afterEach(closeAll);

const tool = (name: string, callers?: ToolRegistration["callers"]): ToolRegistration =>
	defineTool({
		name,
		description: name,
		parameters: Type.Object({}),
		replay: "safe",
		...(callers === undefined ? {} : { callers }),
		execute: async () => ({ output: [{ type: "text", text: name }] }),
	});

/** Whether a tool's `callers` let a script (another tool) call it. */
const scriptable = (tool: ToolRegistration) => tool.callers === undefined || tool.callers.includes("tools");

describe("who may call a tool banda installs", () => {
	it("scripts reach SCRIPTABLE and what a connection registers as a read; the model alone reaches the rest", () => {
		const extension = scriptCallers(
			defineExtension({
				name: "test",
				tools: [
					tool("read"),
					tool("watch"),
					tool("message_user", ["model", "tools"]),
					tool("tool_search", ["model"]),
					tool("hidden", ["tools"]),
					tool("cal__list_events", ["model", "tools"]),
					tool("cal__create_event", ["model"]),
					tool("cal__whoami"),
				],
			}),
		);
		const callers = Object.fromEntries((extension.tools ?? []).map((each) => [each.name, each.callers ?? "any"]));
		expect(callers).toEqual({
			read: "any",
			watch: ["model"],
			// registered for both, narrowed: not in SCRIPTABLE
			message_user: ["model"],
			tool_search: ["model"],
			// registered for tools alone: no one, never widened to the model
			hidden: [],
			// a connection's tool says itself; unsaid, the model's alone
			cal__list_events: ["model", "tools"],
			cal__create_event: ["model"],
			cal__whoami: ["model"],
		});
		expect([...SCRIPTABLE].some(isConnectionTool)).toBe(false);
	});

	it("the registry applies it to every install, together with what is deferred", () => {
		const registry = toolRegistry();
		registry.install(defineExtension({ name: "test", tools: [tool("bash"), tool("schedule"), tool("cal__get")] }));
		const installed = Object.fromEntries(
			registry
				.snapshot()
				.tools()
				.map(({ tool }) => [tool.name, { callers: tool.callers ?? "any", deferred: tool.deferred ?? false }]),
		);
		expect(installed).toEqual({
			bash: { callers: "any", deferred: false },
			schedule: { callers: ["model"], deferred: false },
			cal__get: { callers: ["model"], deferred: true },
		});
	});
});

describe("what a script may call in an agent's chat", () => {
	it("is exactly SCRIPTABLE and the connection's reads among the enabled tools; no write or effect", async () => {
		const fake = await startFakeMcp();
		fakes.push(fake);
		const s = await open(fake, undefined, true);
		await define(
			s,
			"cal",
			connectionDefinition({ url: fake.url, reads: ["list_events", "whoami"], money: ["send_payment"] }),
		);
		expect(s.offered()).toEqual(["cal__create_event", "cal__list_events", "cal__send_payment", "cal__whoami"]);
		const said = await s.say("hello");
		await s.done(said.turn);
		const chat = said.chat as ConversationId;
		const enabled = (await s.harness.snapshot(AgentDoc, chat, context))?.tools;
		if (!Array.isArray(enabled)) throw new Error("the chat's enabled tools are not listed");
		const agent = await (await s.harness.conversation(chat, context))!.agent(context);
		const callable = agent.callable.map((each) => each.name).sort();
		// the lead's file enables every connection, so a read of each is enabled; every scriptable tool is too
		expect(enabled).toEqual(expect.arrayContaining([...SCRIPTABLE, "cal__list_events", "cal__create_event"]));
		const reads = ["cal__list_events", "cal__whoami"];
		// this world installs the box's tools and the connections', not the daemon's whole set
		const installed = new Set(
			s.registry
				.snapshot()
				.tools()
				.map(({ tool }) => tool.name),
		);
		expect([...installed].filter((name) => SCRIPTABLE.has(name)).sort()).toEqual(["bash", "edit", "read", "write"]);
		expect(callable).toEqual(
			enabled.filter((name) => installed.has(name) && (SCRIPTABLE.has(name) || reads.includes(name))).sort(),
		);
		// the connection's writes are effects: enabled for the model, never for a script
		expect(callable).not.toContain("cal__create_event");
		expect(callable).not.toContain("cal__send_payment");
		// and so is every tool installed that is not scriptable, whatever it registered
		for (const { tool } of s.registry.snapshot().tools())
			expect(scriptable(tool), tool.name).toBe(SCRIPTABLE.has(tool.name) || reads.includes(tool.name));
		// the reads are deferred for the model (loaded on demand), and a script reaches them all the same
		expect(agent.deferred.map((each) => each.name)).toEqual(expect.arrayContaining(reads));
		expect(agent.tools.map((each) => each.name)).not.toContain("cal__list_events");
		// the connections' tools are one group for scripts, named before any is loaded
		expect(s.registry.snapshot().extension("banda.capabilities")?.namespace?.name).toBe("connections");
	});
});
