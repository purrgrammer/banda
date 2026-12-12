import { describe, expect, it } from "vitest";
import { defaultAvatarFace } from "../src/core/avatar-face.ts";
import type { AgentView, ChatRow, CompanionView } from "../src/server/api.ts";
import { agentNavigation, archivedAgents, chatAgents } from "../web/src/lib/navigation.ts";

// the lead is whichever agent the daemon names: the app has no id of its own for it
const companion: CompanionView = {
	id: "lead",
	name: "Rucio",
	face: defaultAvatarFace(),
};
const researcherFace = { ...defaultAvatarFace(), color: "#67a98c" };
const agent = (id: string, state: "active" | "archived" = "active"): AgentView => ({
	name: id,
	accepted: {
		sha: "a".repeat(64),
		text: "",
		agent: {
			id,
			name: id,
			face: researcherFace,
			state,
			description: "Research",
			instructions: "Be exact",
			tools: [],
		},
	},
});
const row = (chat: number, agent: string, at: number, more: Partial<ChatRow> = {}): ChatRow => ({
	chat,
	agent,
	at,
	title: `Chat ${chat}`,
	origin: { gateway: "web", peer: "owner", thread: `thread-${chat}` },
	state: "idle",
	unread: 0,
	reactions: 0,
	read: 0,
	asks: 0,
	unanswered: 0,
	...more,
});

describe("agent navigation", () => {
	it("lists no agent before the daemon said who the companion is", () => {
		expect(chatAgents([agent("lead"), agent("researcher")], undefined)).toEqual([]);
		expect(archivedAgents([agent("lead", "archived")], undefined)).toEqual([]);
	});
	it("always includes the companion once with its current identity, and only accepted active agents", () => {
		const pending = { name: "pending", change: { kind: "added" as const, agent: agent("pending").accepted!.agent! } };
		expect(
			chatAgents([agent("lead"), agent("researcher"), agent("archived", "archived"), pending], companion).map(
				({ id, name }) => ({ id, name }),
			),
		).toEqual([
			{ id: "lead", name: "Rucio" },
			{ id: "researcher", name: "researcher" },
		]);
	});
	it("leaves an archived agent out of the band, the first one too, and lists it to restore, newest first", () => {
		const at = (view: AgentView, when: number): AgentView => ({
			...view,
			accepted: { ...view.accepted!, at: when },
		});
		const views = [at(agent("lead", "archived"), 5), agent("researcher"), at(agent("atlas", "archived"), 9)];
		expect(chatAgents(views, companion).map(({ id }) => id)).toEqual(["researcher"]);
		expect(archivedAgents(views, companion)).toEqual([
			{ id: "atlas", name: "atlas", face: researcherFace, at: 9 },
			{ id: "lead", name: "Rucio", face: researcherFace, at: 5 },
		]);
		expect(archivedAgents([agent("researcher")], companion)).toEqual([]);
	});
	it("has one entry per agent opening its main chat, its unread and state that chat's alone", () => {
		const rows = [
			row(1, "lead", 10, { origin: { gateway: "web", peer: "owner", thread: "main" }, main: true, unread: 1 }),
			row(2, "researcher", 20, { origin: { gateway: "web", peer: "owner", thread: "agent:researcher" }, main: true }),
			row(3, "researcher", 30, { unread: 2, state: "waiting" }),
		];
		const entries = agentNavigation([agent("researcher"), agent("empty")], rows, companion);
		expect(entries.map(({ agent }) => agent.id)).toEqual(["lead", "researcher", "empty"]);
		expect(entries.map(({ main }) => main?.chat)).toEqual([1, 2, undefined]);
		expect(entries.map(({ unread }) => unread)).toEqual([1, 0, 0]);
		expect(entries[1]?.state).toBe("idle");
	});
});
