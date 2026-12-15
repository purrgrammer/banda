/**
 * The band as the sidebar lists it (DESIGN.md "The app"): one row per agent and one per group, newest first. An
 * agent's row is its one chat's; an agent that has said nothing yet still has its row. Pure, for the tests.
 */

import { defaultAvatarFace } from "../../../src/core/avatar-face.ts";
import type { ChatRow, GroupRow, HarnessSessionView } from "../../../src/server/api.ts";
import { asksIn, chipCount, facesOf } from "../chat/face-words.ts";
import type { FaceState, RowView, Seen, Who } from "../chat/types.ts";
import { agentMainOf } from "../lib/chats.ts";
import type { ChatAgent } from "../lib/navigation.ts";
import { askNotice, harnessActivity } from "./harness-activity.ts";

/** The time at a row's right: the hour today, the weekday this week, else the day and month. */
export function rowTime(at: number | undefined, now: number): string {
	if (at === undefined) return "";
	const when = new Date(at);
	const day = 24 * 60 * 60 * 1000;
	if (new Date(now).toDateString() === when.toDateString())
		return when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	if (new Date(now - day).toDateString() === when.toDateString()) return "Yesterday";
	if (now - at < 6 * day) return when.toLocaleDateString([], { weekday: "short" });
	return when.toLocaleDateString([], { day: "numeric", month: "short" });
}

/**
 * A chat's face, from its row: at work, then waiting on the owner, then stopped by a failure, then a routine's run that
 * spoke and is unread, else idle. Each says more than the ones after it, and one that ends gives way to the next.
 */
export const stateOf = (row: Pick<ChatRow, "state" | "look" | "question"> | undefined): FaceState | undefined =>
	row === undefined
		? undefined
		: row.state === "running"
			? "working"
			: row.state === "waiting"
				? row.question === true
					? "question"
					: "waiting"
				: row.look === "failed"
					? "failed"
					: row.look === "said"
						? "said"
						: "idle";

/** An agent's face and name, as the band shows it; a member no longer in the band keeps its id as its name. */
export const whoOf = (agents: readonly ChatAgent[], id: string): Who & { readonly id: string } => {
	const agent = agents.find((each) => each.id === id);
	return { id, face: agent?.face ?? defaultAvatarFace(), name: agent?.name ?? id };
};

/**
 * A group's members as their faces show them, in its row, its header and its panel. A member whose own ask is open
 * waits on the owner, though its turn has not ended: so says the group's working line, too.
 */
export const membersOf = (
	group: Pick<GroupRow, "room" | "members" | "working" | "failed" | "waiting"> & {
		/** A row's count of what waits on the owner, or a group view's open asks themselves. */
		readonly asks?: number | readonly unknown[];
	},
	known: readonly ChatAgent[],
	paused: (id: string) => boolean,
): readonly (Seen & { readonly id: string; readonly paused: boolean })[] => {
	const members = group.members.map((id) => {
		const state =
			group.waiting?.[id] ??
			(group.working.includes(id)
				? ("working" as const)
				: (group.failed ?? []).includes(id)
					? ("failed" as const)
					: undefined);
		return {
			...whoOf(known, id),
			paused: paused(id),
			place: `g:${group.room}:${id}`,
			...(state === undefined ? {} : { state }),
		};
	});
	// alone in it, a member also waits with whatever of its waits there (its coding session's ask), as an agent's row does
	const asks = typeof group.asks === "number" ? group.asks : (group.asks?.length ?? 0);
	return facesOf({
		id: `g:${group.room}`,
		faces: members,
		...(asks > 0 ? { ask: "its ask" } : {}),
	});
};

export type BandRow = RowView & {
	readonly at: number;
	readonly to: { name: "agent"; id: string } | { name: "group"; room: number };
	/** The device notification's body, when the ask needs different words there (a harness's: no command, no path). */
	readonly notice?: string;
};

/** A change an agent made that waits for the owner, as its row says it: its own file, or a routine it wrote. */
export type Waiting = { readonly agent: string; readonly words: string };

/**
 * What a row says of its coding sessions' asks: how many sessions ask, never what they ask (the device notice names the
 * harness and the kind of thing), with the daemon's count of the asks.
 */
function codingAsk(
	sessions: readonly HarnessSessionView[],
	asks: number,
): { readonly ask: string; readonly asks: number; readonly notice?: string } {
	const asking = Math.max(1, sessions.filter((session) => (session.asks?.length ?? 0) > 0).length);
	const notice = askNotice(sessions);
	return {
		ask: `${asking} coding session${asking === 1 ? "" : "s"}`,
		asks,
		...(notice === undefined ? {} : { notice }),
	};
}

export function bandRows(
	agents: readonly ChatAgent[],
	rows: readonly ChatRow[],
	groups: readonly GroupRow[],
	paused: boolean,
	now: number,
	waiting: readonly Waiting[] = [],
	/** Archived agents: no row of their own, but a group they were in still shows their faces. */
	archived: readonly ChatAgent[] = [],
	sessions: readonly HarnessSessionView[] = [],
): BandRow[] {
	const known = [...agents, ...archived];
	const agentRows = agents.map((agent): BandRow => {
		const main = agentMainOf(rows, agent.id);
		const delegated = harnessActivity(sessions, main === undefined ? [] : [main.chat]);
		// ordered and timed by the newest thing that reached the owner, never by a run's own steps; one that has said
		// nothing yet by when the owner made it (or last changed it), so a new agent comes first
		const at = main?.said ?? agent.since ?? 0;
		return {
			id: `a:${agent.id}`,
			to: { name: "agent", id: agent.id },
			name: agent.name,
			faces: [{ id: agent.id, face: agent.face, name: agent.name }],
			// before anything was said, who it is, as its chat shows it: never words it did not say
			excerpt: main?.excerpt ?? agent.description ?? "Nothing said yet",
			...(main?.by === "owner" ? { by: "You" } : {}),
			time: rowTime(main?.said, now),
			at,
			unread: main?.unread ?? 0,
			reactions: main?.reactions ?? 0,
			// how many asks wait is the daemon's count (its own asks and its coding sessions'); the sessions only word them
			...(main?.ask !== undefined
				? { ask: main.ask, asks: Math.max(1, main.asks) }
				: (() => {
						if (main !== undefined && main.asks > 0) return codingAsk(delegated.sessions, main.asks);
						const change = waiting.find((each) => each.agent === agent.id);
						return change === undefined ? {} : { ask: change.words, asks: 1 };
					})()),
			// the face says what the agent's own turn does, as the daemon says it: a coding session at work is not the
			// agent thinking, and one that asks waits on the owner beside whatever the agent does (the row's ask says so)
			state: stateOf(main),
			paused,
		};
	});
	// an archived group leaves the band; Settings lists it, to restore
	const groupRows = groups
		.filter((group) => group.archived === undefined)
		.map((group): BandRow => {
			const at = group.last?.at ?? group.at;
			const delegated = harnessActivity(sessions, Object.values(group.executions ?? {}));
			const last = group.last;
			const by = last === undefined ? undefined : "owner" in last.author ? "You" : whoOf(known, last.author.agent).name;
			return {
				id: `g:${group.room}`,
				to: { name: "group", room: group.room },
				name: group.name,
				faces: membersOf(group, known, (id) => paused || archived.some((agent) => agent.id === id)),
				// the daemon's `last` is its newest message with words: a reaction alone neither words nor moves the row
				excerpt: last === undefined ? "Say hello to everyone" : last.text.replace(/\s+/g, " ").slice(0, 160),
				...(by === undefined ? {} : { by }),
				time: rowTime(at, now),
				at,
				unread: group.unread,
				reactions: group.reactions,
				// how many asks wait is the daemon's count (its members' asks and their coding sessions'), as an agent's row
				...(group.asks === 0
					? {}
					: group.asking.length > 0
						? {
								ask: `${group.asking.length === 1 ? "a member asks" : `${group.asking.length} asks`}`,
								asks: group.asks,
							}
						: codingAsk(delegated.sessions, group.asks)),
			};
		});
	return [...agentRows, ...groupRows].sort((a, b) => b.at - a.at);
}

/** The asks each row has open now, by row id: what `askNotices` compares with what it saw before. */
export const openAsks = (rows: readonly BandRow[]): Map<string, string> =>
	new Map(rows.flatMap((row) => (row.ask === undefined ? [] : [[row.id, row.ask] as const])));

/** The device notices (`useAskNotifications`) for each ask in `rows` that is not as it was in `before`: who waits, and on what. */
export function askNotices(before: ReadonlyMap<string, string>, rows: readonly BandRow[]) {
	return [...openAsks(rows)].flatMap(([id, ask]) => {
		const row = rows.find((each) => each.id === id);
		if (before.get(id) === ask || row === undefined) return [];
		// a harness's ask carries its own body (harness, kind and project), never the command or the path
		return [{ row, title: `${row.name} is waiting on you`, body: row.notice ?? ask, tag: id }];
	});
}

/** What waits on the owner: chats with an open ask, and unread messages. */
export function attentionOf(rows: readonly BandRow[]): { asks: number; unread: number } {
	return {
		// the chats the ✋ chip marks, counted as the chip counts them
		asks: rows.filter((row) => asksIn(row) > 0).length,
		unread: rows.reduce((total, row) => total + (row.unread ?? 0), 0),
	};
}

/** The tab's title: asks first, then unread, then the app's name. */
export function titleOf(rows: readonly BandRow[]): string {
	const { asks, unread } = attentionOf(rows);
	const counts = [
		asks === 0 ? undefined : `${chipCount(asks)} waiting`,
		unread === 0 ? undefined : `${chipCount(unread)} unread`,
	].filter(Boolean);
	return counts.length === 0 ? "banda" : `(${counts.join(", ")}) banda`;
}
