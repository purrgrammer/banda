import { join } from "node:path";
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import fc from "fast-check";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { Accepted, shaOf } from "../src/core/agents.ts";
import { type MemoryFiles, MemoryLock, memoryExtension } from "../src/core/memory.ts";
import { nowLine } from "../src/core/now.ts";
import { Search } from "../src/core/search.ts";
import { SKILL_FILE, skillsExtension } from "../src/core/skills.ts";
import { context } from "../src/core/store.ts";
import { TIERS } from "../src/core/tiers.ts";
import { toolDiscoveryExtension, toolSearchExtension } from "../src/core/tool-discovery.ts";
import { blocksOf, fauxChat, simulate, wirePayload } from "./fixtures/cache-prefix.ts";
import { pbtRuns, pbtTimeout } from "./pbt.ts";

/** The chat's requests so far, in order, as Anthropic's cache would serve them. */
async function predicted(s: ReturnType<typeof fauxChat>) {
	return simulate(await Promise.all(s.requests.map(wirePayload)));
}

describe("what the provider's cache can reuse of banda's requests", () => {
	it("a later request of a turn reads what came before it", async () => {
		const s = fauxChat();
		const harness = await s.open();
		try {
			await s.say(harness, "hi");
			const [first, later] = await predicted(s);
			expect(first?.written).toBeGreaterThan(0);
			expect(later?.read).toBe((first?.read ?? 0) + (first?.written ?? 0));
		} finally {
			await harness.close(context);
		}
	});

	it("the first request of turn 2 reads the previous turn's history", async () => {
		const s = fauxChat();
		const harness = await s.open();
		try {
			await s.say(harness, "hi");
			const ended = s.requests.length - 1;
			await s.say(harness, "again");
			const predictions = await predicted(s);
			expect(predictions[ended + 1]?.read).toBeGreaterThanOrEqual(predictions[ended]?.history ?? 0);
		} finally {
			await harness.close(context);
		}
	});

	it("when the hour changes between turns, the next request still reads the earlier history", async () => {
		let at = 1_800_000_000_000;
		const s = fauxChat(() => at);
		const harness = await s.open();
		try {
			await s.say(harness, "hi");
			const ended = s.requests.length - 1;
			at += 3_600_000;
			await s.say(harness, "again");
			const predictions = await predicted(s);
			expect(JSON.stringify(s.requests[ended + 1]?.context)).toContain(nowLine(at).split(" (")[0]);
			expect(predictions[ended + 1]?.read).toBeGreaterThanOrEqual(predictions[ended]?.history ?? 0);
		} finally {
			await harness.close(context);
		}
	});
});

/** What the agent of the property below has: memory, a skill, and tools it loads on demand. */
const LOADED = ["weather", "trains"];
function equipped(clock: () => number) {
	const kept = new Map<string, string>();
	const files: MemoryFiles = {
		read: async (path) => kept.get(path),
		write: async (path, text) => void kept.set(path, text),
		list: async () => [...kept.keys()],
	};
	return fauxChat(clock, (registry, home) => {
		registry.install(toolSearchExtension);
		registry.install(skillsExtension);
		registry.install(memoryExtension({ files, search: new Search(join(home, "search.db")), lock: new MemoryLock() }));
		registry.install(
			defineExtension({
				name: "test.on-demand",
				tools: LOADED.map((name) =>
					defineTool({
						name,
						description: `Look up ${name}`,
						parameters: Type.Object({}),
						execute: async () => ({ output: [{ type: "text", text: `${name} looked up` }] }),
					}),
				),
			}),
		);
		registry.install(toolDiscoveryExtension);
	});
}

it(
	"property: whatever changes in a chat, each request begins with the one before it, byte for byte",
	async () => {
		const call = (tool: string, args: object) => `call:${tool}:${JSON.stringify(args)}`;
		const step = fc.oneof(
			fc.record({ kind: fc.constant("say" as const), text: fc.constantFrom("hi", "and then?") }),
			fc.record({
				kind: fc.constant("say" as const),
				text: fc.oneof(
					fc.nat(20).map((n) => call("remember", { fact: `Likes number ${n}`, scope: "global" })),
					fc.constantFrom(...LOADED).map((name) => call("tool_search", { query: name, limit: 1 })),
					fc.constantFrom(...LOADED).map((name) => call(name, {})),
					fc.constant(call("skill", { name: "notes" })),
				),
			}),
			fc.record({ kind: fc.constant("tier" as const), tier: fc.constantFrom(...TIERS) }),
			fc.record({ kind: fc.constant("skill" as const), about: fc.constantFrom("Short notes.", "Long notes.") }),
			fc.record({ kind: fc.constant("hour" as const) }),
		);
		await fc.assert(
			fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 8 }), async (steps) => {
				let at = 1_800_000_000_000;
				const s = equipped(() => at);
				const harness = await s.open();
				try {
					const chat = await s.say(harness, "hi");
					for (const one of steps) {
						if (one.kind === "say") await s.say(harness, one.text);
						else if (one.kind === "hour") at += 3_600_000;
						else if (one.kind === "tier") await s.switchTier(harness, chat, one.tier);
						else
							await harness.commit(async (tx) => {
								const text = `---\nname: notes\ndescription: ${one.about}\n---\nKeep them.\n`;
								(await tx.doc(Accepted)).files[SKILL_FILE("notes")] = { text, sha: shaOf(text), at };
							}, context);
					}
					// a request after the last change
					await s.say(harness, "bye");
					const requests = (await Promise.all(s.requests.map(wirePayload))).map(blocksOf);
					for (const [n, request] of requests.entries())
						if (n > 0) expect(request.slice(0, requests[n - 1]!.length)).toEqual(requests[n - 1]);
				} finally {
					await harness.close(context);
				}
			}),
			{
				numRuns: pbtRuns(15),
				examples: [
					[
						[
							{ kind: "skill", about: "Short notes." },
							{ kind: "say", text: call("remember", { fact: "Likes tea", scope: "global" }) },
							{ kind: "say", text: call("tool_search", { query: "weather", limit: 1 }) },
							{ kind: "say", text: call("weather", {}) },
							{ kind: "say", text: call("skill", { name: "notes" }) },
							{ kind: "tier", tier: "deep" },
							{ kind: "say", text: "hi" },
							{ kind: "hour" },
							{ kind: "tier", tier: "quick" },
						],
					],
				],
			},
		);
	},
	pbtTimeout(60_000),
);

describe("the simulator's rule", () => {
	const text = (t: string, marked = false) => ({
		type: "text",
		text: t,
		...(marked ? { cache_control: { type: "ephemeral" } } : {}),
	});

	it("reads only up to a block an earlier request marked, and writes up to its own last mark", () => {
		const [one, two, three] = simulate([
			{ messages: [{ role: "user", content: [text("a"), text("b", true)] }] },
			{ messages: [{ role: "user", content: [text("a"), text("b"), text("c", true), text("d")] }] },
			{ messages: [{ role: "user", content: [text("a"), text("x", true)] }] },
		]);
		expect(one).toMatchObject({ read: 0, uncached: 0 });
		expect(two?.read).toBe(one?.written);
		expect(two?.uncached).toBeGreaterThan(0);
		// "a" alone was never marked, so a request that shares only it reads nothing
		expect(three?.read).toBe(0);
	});

	it("does not look further back than 20 blocks", () => {
		const blocks = Array.from({ length: 25 }, (_, i) => text(`block ${i}`));
		const [, far, near] = simulate([
			{ messages: [{ role: "user", content: [text("start", true)] }] },
			{
				messages: [
					{ role: "user", content: [text("start"), ...blocks.slice(0, -1), { ...text("end"), cache_control: {} }] },
				],
			},
			{ messages: [{ role: "user", content: [text("start"), { ...text("end"), cache_control: {} }] }] },
		]);
		expect(far?.read).toBe(0);
		expect(near?.read).toBeGreaterThan(0);
	});
});
