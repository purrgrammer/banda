/** Navigation is derived from content; a revealed destination remains stable for the current visit. */
import type { Agent, AgentView, ChatRow, CompanionView } from "../../../src/server/api.ts";
import { agentMainOf } from "./chats.ts";

/**
 * An agent as a chat names it; `since`, when its file was last accepted, orders it in the band before it has said
 * anything. The lead's has no `tools`: it gets every one.
 */
export type ChatAgent = Pick<Agent, "id" | "name" | "face"> &
	Partial<Pick<Agent, "tools" | "description">> & { readonly since?: number };

/**
 * Only accepted, active agents can start conversations; the first agent, by the companion's name, unless it is
 * archived. None until the daemon said who the companion is: only it knows which agent is the lead.
 */
export function chatAgents(agents: readonly AgentView[], companion: CompanionView | undefined): ChatAgent[] {
	if (companion === undefined) return [];
	const lead = agents.find(({ accepted }) => accepted?.agent?.id === companion.id)?.accepted?.agent;
	return [
		...(lead?.state === "archived"
			? []
			: [
					{
						id: companion.id,
						name: companion.name ?? "Sancho",
						face: lead?.face ?? companion.face,
						...(lead === undefined ? {} : { description: lead.description }),
					},
				]),
		...agents.flatMap(({ accepted }) =>
			accepted?.agent?.state === "active" && accepted.agent.id !== companion.id
				? [{ ...accepted.agent, ...(accepted.at === undefined ? {} : { since: accepted.at }) }]
				: [],
		),
	];
}

/** An archived agent, as Settings lists it to restore: its face, its name, and when it was archived. */
export type ArchivedAgent = ChatAgent & { readonly at?: number };

/** The archived agents, the most recently archived first; the first agent by the companion's name. */
export function archivedAgents(agents: readonly AgentView[], companion: CompanionView | undefined): ArchivedAgent[] {
	if (companion === undefined) return [];
	return agents
		.flatMap(({ accepted }): ArchivedAgent[] =>
			accepted?.agent?.state !== "archived"
				? []
				: [
						{
							...(accepted.agent.id === companion.id
								? { id: companion.id, name: companion.name ?? "Sancho", face: accepted.agent.face }
								: { id: accepted.agent.id, name: accepted.agent.name, face: accepted.agent.face }),
							...(accepted.at === undefined ? {} : { at: accepted.at }),
						},
					],
		)
		.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

const stateOf = (chat: ChatRow | undefined) =>
	chat?.state === "waiting"
		? ("waiting" as const)
		: chat?.state === "running"
			? ("working" as const)
			: ("idle" as const);

/** One row per agent, the companion first: each opens the agent's main chat; its unread and state are that chat's. */
export function agentNavigation(
	agents: readonly AgentView[],
	rows: readonly ChatRow[],
	companion: CompanionView | undefined,
) {
	return chatAgents(agents, companion).map((agent) => {
		const main = agentMainOf(rows, agent.id);
		return { agent, main, unread: main?.unread ?? 0, state: stateOf(main) };
	});
}
