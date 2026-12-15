/**
 * The API's shapes for groups (DESIGN.md "Groups"): a chat with several agents as equal participants, whose one log
 * is what they read. A message asks only the agents it mentions to work. Re-exported by `../api.ts`.
 */
import type { ShownWait } from "../api.ts";

/** Who wrote a group message: the owner, or a member agent by its id. */
export type GroupAuthorView = { readonly owner: true } | { readonly agent: string };

/** A message in a group's log: its entry, who wrote it, its words, and the agents it asked to work. */
export type GroupMessageView = {
	readonly entry: number;
	readonly author: GroupAuthorView;
	/** The model entry that issued this message's durable tool task, in the member's execution. */
	readonly activity?: number;
	readonly objects?: readonly string[];
	readonly text: string;
	readonly mentions: readonly string[];
	/** Skills actually loaded by a member for this owner's message, not just requested. */
	readonly loaded?: readonly string[];
	readonly at: number;
	/**
	 * A member's message's artifacts, each its card, opened beside the room: what its call published, then those it
	 * showed again, each at its version then, less one a publish of its own run already drew at that version; one removed
	 * from the Library since is left out.
	 */
	readonly artifacts?: readonly {
		readonly id: string;
		readonly n: number;
		readonly title: string;
		readonly kind: import("../../core/artifacts.ts").ArtifactKind;
	}[];
	/** A member's emoji on the owner's message at entry `on`: shown on that message; alone, the whole answer. */
	readonly reaction?: { readonly emoji: string; readonly on: number };
	/** The files it carries, each a blob fetched by its `sha`. */
	readonly files?: readonly {
		readonly sha: string;
		readonly name: string;
		readonly mimeType: string;
		readonly size: number;
	}[];
};

/**
 * A group, as the shell lists it: its name, its members (agent ids), the members working now, and its newest message,
 * whose entry changes whenever the log grows.
 */
export type GroupRow = {
	readonly room: number;
	readonly name: string;
	readonly members: readonly string[];
	readonly working: readonly string[];
	/** The members whose newest run here failed, since the owner last wrote in it; absent when none. */
	readonly failed?: readonly string[];
	/** The members whose own ask here waits on the owner, and how: for a permission, or an answer; absent when none. */
	readonly waiting?: { readonly [agent: string]: "waiting" | "question" };
	readonly at: number;
	/** The newest entry of its log, message or notice: it changes whenever the log grows. */
	readonly latest: number;
	/** Its newest message with words, files or objects: a reaction alone is never the row's excerpt, nor moves it. */
	readonly last?: GroupMessageView;
	/** Each member's own chat in the group, by agent: where its work runs, its browser tab among it. */
	readonly executions: { readonly [agent: string]: number };
	/** The asks its members wait on the owner for, by key: they change whenever one opens or ends. */
	readonly asking: readonly string[];
	/** What waits on the owner in it: its members' open asks and their coding sessions' asks, as a chat's row counts them. */
	readonly asks: number;
	/**
	 * The newest entry the owner read (`POST /api/groups/:room/read`), the members' messages after it (a reaction alone is
	 * never one), and the members' reactions after it.
	 */
	readonly read: number;
	readonly unread: number;
	readonly reactions: number;
	/** When the owner archived it: it is out of the band, and Settings lists it to restore. */
	readonly archived?: number;
};

/** An ask a member waits on the owner for, answered in the room. */
export type GroupAskView = { readonly agent: string; readonly wait: ShownWait };

/**
 * What the daemon says in a group: an agent's run there ended without its answer (it failed, why, or was stopped); the
 * owner added or removed a member, or renamed it.
 */
export type GroupNoticeView = {
	readonly entry: number;
	readonly agent?: string;
	readonly at: number;
	readonly failed?: string;
	readonly stopped?: true;
	/** The owner asked it, and it posted nothing, even nudged. */
	readonly unanswered?: true;
	readonly added?: true;
	readonly removed?: true;
	readonly renamed?: string;
	readonly archived?: true;
	readonly restored?: true;
};

/** `GET /api/groups/:room`: the group and its whole log, oldest first: its messages, and the daemon's notices. */
export type GroupView = Omit<GroupRow, "asks"> & {
	readonly messages: readonly GroupMessageView[];
	readonly notices: readonly GroupNoticeView[];
	/** What its members ask the owner, open now: questions and approvals, oldest first. */
	readonly asks: readonly GroupAskView[];
};

/** `POST /api/groups`: a new group of these agents, named as given or after them. Answers `{ room }`. */
export type NewGroup = { readonly name?: string; readonly members: readonly string[] };

/**
 * `POST /api/groups/:room/messages`: the owner's message, once per `key` (the browser's id for it); `mentions` are
 * the members asked to work. Answers with the group.
 */
export type PostGroupMessage = {
	readonly key: string;
	readonly text: string;
	readonly mentions?: readonly string[];
	/** Uploaded blobs (`POST /api/blobs`), up to ten. */
	readonly files?: readonly { readonly sha: string; readonly name: string }[];
};

/** `PUT /api/groups/:room`: rename it, add members (active agents) or remove them. Answers with the group. */
export type ChangeGroup = {
	readonly name?: string;
	readonly add?: readonly string[];
	readonly remove?: readonly string[];
};

/** `POST /api/groups/:room/stop`: stop `agent`'s work in the group, or every member's. Answers with the group. */
export type StopGroup = { readonly agent?: string };

/** `POST /api/groups/:room/archive`: archive the group, or restore it (`archived: false`). Answers with the group. */
export type ArchiveGroup = { readonly archived: boolean };

/**
 * The owner's limits on every group (`GET`/`PUT /api/groups/limits`): how many agents a group holds, how deep agents
 * ask each other from the owner's message (1: never), and how many turns their asks start from one. A `PUT` sets some
 * and answers with all.
 */
export type GroupLimitsView = { readonly members: number; readonly depth: number; readonly chain: number };

/** The groups, pushed on the shell stream whenever one changes: newest message first; and the limits on them. */
export type GroupsShellEvent = {
	readonly type: "groups";
	readonly groups: readonly GroupRow[];
	readonly limits: GroupLimitsView;
};
