/**
 * Changes to "before" files in the chat's feed: a `write`, `edit` or `bash` call the daemon marked as touching a file
 * that takes effect only once the owner accepts it (its note `awaits-acceptance`, naming the file as the daemon resolved
 * it; a command is told of each file it changed, made, rewritten or removed) is one line per file where the chat last
 * changed that file: an agent, a routine, a watch. How it stands
 * is read from what the daemon reports for that file now: waiting ("Allow this change?", its card inline), allowed, not
 * allowed, or removed since. Never the call's arguments; a write to any other file draws nothing.
 */
import type { AgentView, Item, RoutineView, WatchView } from "../../../../src/server/api.ts";
import type { Segment } from "../chat.ts";
import type { FeedState } from "../feed.ts";
import type { Segmenter } from "./types.ts";

export type ChangeFolder = "agents" | "routines" | "watches";

/** What the line's file is, as the daemon reports it now; one field, by folder. */
export type ChangeSubject = {
	readonly agent?: AgentView | undefined;
	readonly routine?: RoutineView | undefined;
	readonly watch?: WatchView | undefined;
};

export type ChangeSegment = {
	readonly kind: "change";
	readonly key: string;
	readonly state: FeedState;
	readonly folder: ChangeFolder;
	/** The file's name, without its folder or `.md`. */
	readonly name: string;
	/** For a routine or watch in an agent's folder: that agent. A shared one, and an agent's file, have none. */
	readonly agent?: string;
	/** The file's path in the workspace, as the daemon's note names it. */
	readonly path: string;
	readonly subject?: ChangeSubject;
	readonly at?: number;
};

declare module "./types.ts" {
	interface AreaSegments {
		change: ChangeSegment;
	}
	interface ViewContext {
		/** The agents, each with the change its file in the box holds, as the daemon last said. */
		readonly agents?: readonly AgentView[];
		/** The "before" files the owner took out of effect after accepting them, by path: when. */
		readonly removed?: { readonly [path: string]: number };
	}
}

const FOLDERS: readonly ChangeFolder[] = ["agents", "routines", "watches"];
const NOTED = /^((agents|routines|watches)\/([a-z0-9][a-z0-9-]*)\.md) takes effect only once/;
/** An agent's own routine or watch: `agents/<agent>/routines/<name>.md`, `agents/<agent>/watches/<name>.md`. */
const OWN = /^(agents\/([a-z0-9][a-z0-9-]*)\/(routines|watches)\/([a-z0-9][a-z0-9-]*)\.md) takes effect only once/;

/**
 * The "before" files a call's result says it changed, from the daemon's own notes. A write or edit that failed wrote
 * nothing; a command that failed may still have changed files, and the daemon told of each it found changed.
 */
export function changedFiles(result: Extract<Item, { role: "tool" }> | undefined) {
	if (result === undefined || (result.error && result.name !== "bash")) return [];
	return (result.notes ?? []).flatMap((note) => {
		if (note.code !== "awaits-acceptance") return [];

		const own = OWN.exec(note.text);
		if (own !== null)
			return [
				{ folder: own[3] as ChangeFolder, name: own[4] as string, agent: own[2] as string, path: own[1] as string },
			];
		const found = NOTED.exec(note.text);
		return found !== null && FOLDERS.includes(found[2] as ChangeFolder)
			? [{ folder: found[2] as ChangeFolder, name: found[3] as string, path: found[1] as string }]
			: [];
	});
}

type Known = {
	readonly change?: unknown;
	readonly accepted?: unknown;
};

/**
 * The file's subject in what the daemon reports, by folder; undefined while that part is not known yet. A routine or a
 * watch is found by what the note's path says of it and its view says too: its name, and whose folder it is in, or shared.
 */
function subjectOf(segment: ChangeSegment, context: Parameters<NonNullable<Segmenter["after"]>>[1]["context"]) {
	const { folder, name, agent } = segment;
	if (folder === "agents")
		return context.agents === undefined ? undefined : { agent: context.agents.find((each) => each.name === name) };
	const mine = (each: { name: string; shared?: true; agent: string }) =>
		each.name === name && (agent === undefined ? each.shared === true : !each.shared && each.agent === agent);
	if (folder === "watches") return context.watches === undefined ? undefined : { watch: context.watches.find(mine) };
	if (context.routines === undefined) return undefined;
	return { routine: context.routines.find(mine) };
}

/** How the file stands: waiting for the owner, in effect, never in effect, or taken out of effect after the call. */
export function changeState(
	subject: ChangeSubject,
	path: string,
	removed: { readonly [path: string]: number } | undefined,
	since = 0,
): FeedState {
	const known: Known | undefined = subject.agent ?? subject.routine ?? subject.watch;
	if (known?.change !== undefined) return "pending";
	if (known?.accepted !== undefined) return "done";
	const gone = removed?.[path];
	return gone !== undefined && gone >= since ? "removed" : "declined";
}

/** What the file is, in a few words: "the agent Mara", "the routine Morning briefing", "the watch banda#142". */
export function changeNoun(segment: Pick<ChangeSegment, "folder" | "name" | "subject">): string {
	const { subject, name } = segment;
	switch (segment.folder) {
		case "agents": {
			const change = subject?.agent?.change;
			const shown =
				subject?.agent?.accepted?.agent?.name ??
				(change !== undefined && "agent" in change ? change.agent?.name : undefined);
			return `the agent ${shown ?? name}`;
		}

		case "routines": {
			const change = subject?.routine?.change;
			const shown =
				subject?.routine?.accepted?.routine?.description ??
				(change !== undefined && "routine" in change ? change.routine?.description : undefined);
			return `the routine ${shown ?? name}`;
		}

		case "watches": {
			const watch = subject?.watch;
			const change = watch?.change;
			const shown =
				watch?.object?.name ??
				watch?.accepted?.watch?.object ??
				(change !== undefined && "watch" in change ? change.watch?.object : undefined);
			return `the watch ${shown ?? name}`;
		}
	}
}

/** The line's words, by state. */
export function changeWords(segment: Pick<ChangeSegment, "state" | "folder" | "name" | "subject">): string {
	const noun = changeNoun(segment);
	switch (segment.state) {
		case "pending":
			return `Allow this change? ${noun[0]?.toUpperCase()}${noun.slice(1)}`;
		case "done":
			return `Allowed: ${noun}`;
		case "removed":
			return `Removed since: ${noun}`;
		case "declined":
			return `Not allowed: ${noun}`;
		case "stopped":
			return `Didn't finish changing ${noun}`;
		default:
			return `Changing ${noun}…`;
	}
}

const TOOLS = new Set(["write", "edit", "bash"]);

/**
 * One line per "before" file the call's result says it changed, under the call's key: the first takes the key itself
 * unless `own` says it is taken (another line of the same call comes first).
 */
export function changeLines(
	key: string,
	result: Extract<Item, { role: "tool" }> | undefined,
	own = true,
): ChangeSegment[] {
	return changedFiles(result).map(
		(file, i): ChangeSegment => ({
			kind: "change",
			key: own && i === 0 ? key : `${key}:file:${i}`,
			state: "working",
			...file,
			...(result?.at === undefined ? {} : { at: result.at }),
		}),
	);
}

export const changes: Segmenter = {
	call: (call, key, at) => {
		if (!TOOLS.has(call.name)) return undefined;
		const lines = changeLines(key, at.result);
		if (lines.length === 0) return undefined;
		return [...lines, ...at.asks()];
	},
	after: (segments, input) => {
		const { context } = input;
		// one line per file: where the chat last changed it
		const last = new Map<string, number>();
		segments.forEach((segment, i) => {
			if (segment.kind === "change") last.set(segment.path, i);
		});
		return segments.flatMap((segment, i): Segment[] => {
			if (segment.kind !== "change") return [segment];

			if (last.get(segment.path) !== i) return [];
			const subject = subjectOf(segment, context);
			if (subject === undefined) return [segment];
			const state = changeState(subject, segment.path, context.removed, segment.at);
			return [{ ...segment, subject, state }];
		});
	},
	shown: (segment) => (segment.kind === "change" ? [changeWords(segment)] : undefined),
};
