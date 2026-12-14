/**
 * Changes to "before" files in the chat's feed: a `write`, `edit` or `bash` call the daemon marked as touching a file
 * that takes effect only once the owner accepts it (its note `awaits-acceptance`, naming the file as the daemon resolved
 * it; a command is told of each file it changed, made, rewritten or removed) is one line per file where the chat last
 * changed that file: an agent, a routine, a watch. How it stands
 * is read from what the daemon reports for that file now: waiting ("Allow this change?", its card inline), allowed, not
 * allowed, or removed since. Never the call's arguments; a write to any other file draws nothing.
 */

import { BEFORE, type BeforeFolder, OWN } from "../../../../src/core/before-folders.ts";
import { routineTitle } from "../../../../src/core/routine-title.ts";
import type { AgentView, Item, RoutineView, WatchView } from "../../../../src/server/api.ts";
import type { Segment } from "../chat.ts";
import type { FeedState } from "../feed.ts";
import { movedAway, type RoutineSegment } from "./routines.ts";
import type { Segmenter } from "./types.ts";
import { type WatchCallSegment, watchObject } from "./watches.ts";

export type ChangeFolder = BeforeFolder;

/** The view the daemon reports of a file in each before folder. */
type ViewOf = { agents: AgentView; routines: RoutineView; watches: WatchView };
/** Each folder's field in a line's subject. */
type SubjectKey = { agents: "agent"; routines: "routine"; watches: "watch" };

/** What the line's file is, as the daemon reports it now; one field, by folder. */
export type ChangeSubject = { readonly [F in ChangeFolder as SubjectKey[F]]?: ViewOf[F] | undefined };

/** The views of every before folder, by folder, as the daemon last said them: undefined while not known yet. */
export type ChangeViews = { readonly [F in ChangeFolder]?: readonly ViewOf[F][] | undefined };

/** The card a change waiting for the owner takes in the feed: the one each kind of file's own tool draws. */
export type ChangeCard =
	| { readonly kind: "agent"; readonly file: AgentView; readonly change: NonNullable<AgentView["change"]> }
	| { readonly kind: "routine"; readonly segment: RoutineSegment }
	| { readonly kind: "watch"; readonly segment: WatchCallSegment };

/** A change waiting for the owner, as its agent's row asks it: whose (an agent's id), and in what words. */
export type ChangeAsk = { readonly agent: string; readonly words: string };

/**
 * One before folder, as the app reads it: how a file's view is found from its path, what it is called, the card its
 * change waiting takes, and what its agent's row asks of it. A removal is a change like any other.
 */
type Folder<F extends ChangeFolder> = {
	readonly subject: SubjectKey[F];
	readonly find: (
		views: readonly ViewOf[F][],
		file: { name: string; agent?: string | undefined },
	) => ViewOf[F] | undefined;
	readonly noun: (view: ViewOf[F] | undefined, name: string) => string;
	readonly card: (view: ViewOf[F], line: { key: string; state: FeedState }) => ChangeCard | undefined;
	/** Undefined when nothing of it waits, or another view asks it (a routine moved is asked as the moved file). */
	readonly ask: (view: ViewOf[F], all: readonly ViewOf[F][]) => ChangeAsk | undefined;
};

/** A routine's or watch's view is found by its name and whose folder the path says it is in, or shared. */
const inFolder = <V extends { name: string; shared?: true; agent: string }>(
	views: readonly V[],
	file: { name: string; agent?: string | undefined },
) =>
	views.find(
		(each) =>
			each.name === file.name &&
			(file.agent === undefined ? each.shared === true : !each.shared && each.agent === file.agent),
	);

/**
 * Every before folder the daemon tells of (`BEFORE`, src/core/before-folders.ts), keyed by it: a folder added there
 * does not compile until it is here, so the feed's card and the row's ask never miss one.
 */
export const CHANGE_FOLDERS: { readonly [F in ChangeFolder]: Folder<F> } = {
	agents: {
		subject: "agent",
		find: (views, file) => views.find((each) => each.name === file.name),
		noun: (view, name) => {
			const change = view?.change;
			const shown =
				view?.accepted?.agent?.name ?? (change !== undefined && "agent" in change ? change.agent?.name : undefined);
			return `the agent ${shown ?? name}`;
		},
		card: (file) => (file.change === undefined ? undefined : { kind: "agent", file, change: file.change }),
		// a file never accepted names no agent yet whose row could ask it
		ask: (view) =>
			view.change === undefined || view.accepted?.agent === undefined
				? undefined
				: {
						agent: view.accepted.agent.id,
						words: view.change.kind === "removed" ? "remove its own file?" : "a change to its own file?",
					},
	},
	routines: {
		subject: "routine",
		find: inFolder,
		noun: (view, name) => {
			const change = view?.change;
			const shown =
				view?.accepted?.routine?.description ??
				(change !== undefined && "routine" in change ? change.routine?.description : undefined);
			return `the routine ${shown ?? name}`;
		},
		card: (routine, { key, state }) => ({
			kind: "routine",
			segment: { kind: "routine", key, state, id: routine.id, name: routine.name, routine },
		}),
		ask: (routine, all) => {
			const change = routine.change;
			if (change === undefined || movedAway(all, routine)) return undefined;
			const title = (description?: string) => routineTitle(routine.name, description);
			const words =
				change.kind === "removed"
					? `stop ${title(routine.accepted?.routine?.description)}?`
					: routine.moves !== undefined
						? `move ${title(change.routine?.description)}?`
						: change.kind === "changed"
							? `change ${title(change.routine?.description)}?`
							: `set up ${title(change.routine?.description)}?`;
			return { agent: routine.agent, words };
		},
	},
	watches: {
		subject: "watch",
		find: inFolder,
		noun: (view, name) => `the watch ${view === undefined ? name : watchObject({ name, watch: view })}`,
		card: (watch, { key, state }) => ({
			kind: "watch",
			segment: { kind: "watchCall", key, state, id: watch.id, name: watch.name, watch },
		}),
		ask: (watch) => {
			const change = watch.change;
			if (change === undefined) return undefined;
			const what = watchObject({ name: watch.name, watch });
			const words =
				change.kind === "removed"
					? `stop following ${what}?`
					: change.kind === "changed"
						? `change how it follows ${what}?`
						: `follow ${what}?`;
			return { agent: watch.agent, words };
		},
	},
};

/** One folder's entry, typed for its own views (a mapped type's index loses that link). */
const folderOf = <F extends ChangeFolder>(folder: F): Folder<F> => CHANGE_FOLDERS[folder] as Folder<F>;

/** Every change waiting for the owner, by agent, in every before folder: what the band's rows ask, and notify. */
export function changeAsks(views: ChangeViews): ChangeAsk[] {
	const asks = <F extends ChangeFolder>(folder: F): ChangeAsk[] => {
		const all = (views[folder] ?? []) as readonly ViewOf[F][];
		return all.flatMap((view) => folderOf(folder).ask(view, all) ?? []);
	};
	return BEFORE.flatMap((folder) => asks(folder));
}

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

const NAME = "[a-z0-9][a-z0-9-]*";
const NOTED = new RegExp(`^((${BEFORE.join("|")})/(${NAME})\\.md) takes effect only once`);
/** An agent's own file in one of its own before folders: `agents/<agent>/<folder>/<name>.md`. */
const OWN_FILE = new RegExp(`^(agents/(${NAME})/(${OWN.join("|")})/(${NAME})\\.md) takes effect only once`);

/**
 * The "before" files a call's result says it changed, from the daemon's own notes. A write or edit that failed wrote
 * nothing; a command that failed may still have changed files, and the daemon told of each it found changed.
 */
export function changedFiles(result: Extract<Item, { role: "tool" }> | undefined) {
	if (result === undefined || (result.error && result.name !== "bash")) return [];
	return (result.notes ?? []).flatMap((note) => {
		if (note.code !== "awaits-acceptance") return [];
		const own = OWN_FILE.exec(note.text);
		if (own !== null)
			return [
				{ folder: own[3] as ChangeFolder, name: own[4] as string, agent: own[2] as string, path: own[1] as string },
			];
		const found = NOTED.exec(note.text);
		return found === null
			? []
			: [{ folder: found[2] as ChangeFolder, name: found[3] as string, path: found[1] as string }];
	});
}

type Known = {
	readonly change?: unknown;
	readonly accepted?: unknown;
};

/** The file's subject in what the daemon reports, by folder; undefined while that folder's views are not known yet. */
function subjectOf(segment: ChangeSegment, views: ChangeViews): ChangeSubject | undefined {
	const of = <F extends ChangeFolder>(folder: F): ChangeSubject | undefined => {
		const all = views[folder] as readonly ViewOf[F][] | undefined;
		const entry = folderOf(folder);
		return all === undefined ? undefined : { [entry.subject]: entry.find(all, segment) };
	};
	return of(segment.folder);
}

/** The view a line's subject holds, whichever its folder. */
const viewIn = <F extends ChangeFolder>(folder: F, subject: ChangeSubject | undefined): ViewOf[F] | undefined =>
	subject?.[folderOf(folder).subject] as ViewOf[F] | undefined;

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

/** The card a line takes while its change waits for the owner; none once answered, or while its view is not known. */
export function changeCard(
	segment: Pick<ChangeSegment, "key" | "state" | "folder" | "subject">,
): ChangeCard | undefined {
	const card = <F extends ChangeFolder>(folder: F) => {
		const view = viewIn(folder, segment.subject);
		return view === undefined ? undefined : folderOf(folder).card(view, segment);
	};
	return segment.state === "pending" ? card(segment.folder) : undefined;
}

/** What the file is, in a few words: "the agent Mara", "the routine Morning briefing", "the watch banda#142". */
export function changeNoun(segment: Pick<ChangeSegment, "folder" | "name" | "subject">): string {
	const noun = <F extends ChangeFolder>(folder: F) =>
		folderOf(folder).noun(viewIn(folder, segment.subject), segment.name);
	return noun(segment.folder);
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
