/**
 * An agent's routines in its panel, on the daemon's data: the rows (`routineRows`, pure, for the tests), a routine's
 * detail with its runs (`RoutineHistory`; its lines from `../lib/routine-runs.ts`) and the owner's own editor (`EditRoutine`),
 * which saves at once as the owner's file. A row's next run is read from the time the daemon last pushed its routines,
 * so it never ticks on its own: the daemon pushes again when a routine fires.
 */

import { useEffect, useRef, useState } from "react";
import { hostZone, parseSchedule, pickOf } from "../../../src/core/schedule.ts";
import type { RoutineRunView, RoutineView } from "../../../src/server/api.ts";
import { actOnRoutine, clickKey, makeRoutine, routineRuns } from "../areas/routines.ts";
import type { RoutineRowView } from "../chat/Panel.tsx";
import { RoutineDetail } from "../chat/RoutineDetail.tsx";
import { type RoutineDraft, RoutineEditor } from "../chat/RoutineEditor.tsx";
import { attempt } from "../lib/attempt.ts";
import { gladOnYes } from "../lib/glad.ts";
import { runRows } from "../lib/routine-runs.ts";
import { movedAway, movedFrom } from "../lib/segments/routines.ts";
import { showControl } from "../lib/shell.ts";
import { nearTime, routineTitle } from "./titles.ts";

/**
 * The owner's one-click actions on a routine, from the panel's rows and its detail: run it now, pause or resume it,
 * remove it. Each answers with the control view, which the shell shows; a refusal (a routine gone since, a run still
 * going, an archived agent) is said as a note with Try again, and the rows stay as the daemon last pushed them, so no
 * click goes quiet and nothing reads as done that was not.
 */
export const runRoutineNow = (id: string) =>
	attempt("run it now", () => actOnRoutine(id, { action: "run", key: clickKey() }).then(showControl));
export const pauseRoutine = (id: string, paused: boolean) =>
	attempt(paused ? "pause it" : "resume it", () =>
		actOnRoutine(id, { action: paused ? "pause" : "resume" }).then(showControl),
	);
export const removeRoutine = (id: string, done?: () => void) =>
	attempt("remove it", () =>
		actOnRoutine(id, { action: "remove" }).then((control) => {
			showControl(control);
			done?.();
		}),
	);

/** A time near `now`, lowercase where a sentence goes on: "today 09:00", "Fri 09:00". */
const near = (at: number, now: number) =>
	nearTime(at, now).replace(/^(Today|Tomorrow|Yesterday)/, (word) => word.toLowerCase());

/** How its newest run went, in words: "Last ran today 08:00", "Last run failed today 08:00". */
export function lastWords(last: RoutineView["last"], now: number): string | undefined {
	if (last === undefined) return undefined;
	return last.result === "failed" ? `Last run failed ${near(last.at, now)}` : `Last ran ${near(last.at, now)}`;
}

/**
 * Agent `agent`'s routines as its panel's rows, by name: each with when it runs in words, its next run and last run
 * read at `now`, and a change the agent made waiting for the owner, as it would be.
 */
export function routineRows(all: readonly RoutineView[], agent: string, now: number): RoutineRowView[] {
	const mine = all.filter((routine) => routine.agent === agent);
	// a shared routine that runs as this agent beside one of its own of the same name says which it is
	const twin = (routine: RoutineView) => routine.shared === true && (routine.twins?.length ?? 0) > 0;
	return mine.flatMap((routine): RoutineRowView[] => {
		const change = routine.change;
		// its file moved: the moved file's row asks it
		if (movedAway(all, routine)) return [];
		const was = movedFrom(all, routine);
		// a change waiting for the owner shows as it would be; a removal as the routine it stops
		const file =
			(change !== undefined && change.kind !== "removed" ? change.routine : undefined) ?? routine.accepted?.routine;
		if (file === undefined) return [];
		const waiting =
			change === undefined
				? undefined
				: change.kind === "removed"
					? ("stop" as const)
					: was !== undefined
						? ("move" as const)
						: routine.accepted === undefined
							? ("set up" as const)
							: ("change" as const);
		const last = lastWords(routine.last, now);
		return [
			{
				id: routine.id,
				// its file's name as words: portugal-fun-fact reads Portugal fun fact
				name:
					`${routineTitle(routine.name, file.description)}${twin(routine) ? " (shared)" : ""}` +
					(was === undefined ? "" : ` (was ${routineTitle(was.name, was.accepted?.routine?.description)})`),
				when: file.when,
				...(change === undefined
					? {}
					: {
							waiting,
							// a refusal says why, as a note: the row has no place of its own for it
							onAllow: () =>
								void attempt(
									change.kind === "removed"
										? "stop it"
										: waiting === "change"
											? "change it"
											: waiting === "move"
												? "move it"
												: "set it up",
									() =>
										(was !== undefined && change.kind !== "removed" && change.sha !== undefined
											? actOnRoutine(was.id, { action: "move", to: routine.id, sha: change.sha })
											: actOnRoutine(routine.id, {
													action: "accept",
													sha: change.kind === "removed" ? null : (change.sha ?? null),
												})
										)
											.then(gladOnYes(agent))
											.then(showControl),
								),
							onDecline: () =>
								void attempt("decline it", () => actOnRoutine(routine.id, { action: "decline" }).then(showControl)),
						}),
				...(routine.next === undefined ? {} : { next: near(routine.next, now) }),
				...(last === undefined ? {} : { last }),
				paused: routine.paused !== undefined,
				...(routine.ended === undefined ? {} : { ended: routine.ended }),
				...(routine.waits === undefined ? {} : { waits: routine.waits }),
			},
		];
	});
}

/** Its newest runs and the page before them, kept as the owner reads back. */
type Runs = {
	readonly runs: readonly RoutineRunView[];
	readonly earlier?: number | undefined;
	readonly full?: boolean | undefined;
};

/**
 * Routine `routine`'s detail, wired to the daemon: its runs read when it opens and again whenever the daemon pushes a
 * change of it (a run fired or ended, it was paused), keeping the earlier pages the owner read; Pause and Resume in
 * effect at once; Edit, Back and a run's line handed up.
 */
export function RoutineHistory({
	routine,
	agent,
	chat,
	now,
	focusRun,
	allPaused = false,
	onBack,
	onEdit,
	onOpenRun,
}: {
	routine: RoutineView;
	/** Routines are off for every agent. */
	allPaused?: boolean;
	/** The agent's name. */
	agent: string;
	/** The agent's chat beside the panel, where a run's line is opened. */
	chat: number | undefined;
	now: number;
	focusRun?: number | undefined;
	onBack: () => void;
	onEdit: () => void;
	/** Show a run's line in the chat: the run's `at`, and its entry there. */
	onOpenRun: (at: number, entry: number) => void;
}) {
	const [runs, setRuns] = useState<Runs>();
	const [error, setError] = useState<string>();
	const [earlierError, setEarlierError] = useState<string>();
	const [acting, setActing] = useState<string>();
	const kept = useRef<Runs | undefined>(undefined);
	kept.current = runs;
	// what the daemon says of it that moves its runs: a run fired, ended, or it was paused
	const moved = JSON.stringify([routine.lastRun, routine.running, routine.last, routine.paused, routine.state]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a push of its runs is what reads them again
	useEffect(() => {
		let live = true;
		routineRuns(routine.id).then(
			(newest) => {
				if (!live) return;
				setError(undefined);
				const was = kept.current;
				const oldest = newest.runs.at(-1)?.at;
				// the pages read further back stay, past the newest page
				const older = was === undefined || oldest === undefined ? [] : was.runs.filter((run) => run.at < oldest);
				setRuns({
					runs: [...newest.runs, ...older],
					earlier: older.length > 0 ? was?.earlier : newest.earlier,
					full: newest.full === true,
				});
			},
			(failed: unknown) => {
				if (live) setError(failed instanceof Error ? failed.message : String(failed));
			},
		);
		return () => {
			live = false;
		};
	}, [routine.id, moved]);
	const file = routine.accepted?.routine;
	const paused = routine.paused !== undefined;
	const when = file?.when ?? "";
	return (
		<RoutineDetail
			routine={{
				title: routineTitle(routine.name, file?.description),
				when: paused || routine.next === undefined ? when : `${when} · next ${near(routine.next, now)}`,
				paused,
				pausedWhy: routine.paused === "limit" ? "it ran the most times a day it may" : undefined,
				ended: routine.ended,
				allPaused,
				waiting:
					routine.change === undefined
						? undefined
						: routine.change.kind === "removed"
							? `${agent} asks to stop it. Answer in the chat or the list.`
							: `${agent} asks to change it. Answer in the chat or the list.`,
				runs:
					runs === undefined
						? undefined
						: runRows(runs.runs, now, agent, chat, (run, entry) => onOpenRun(run.at, entry)),
				error,
				refused: acting,
				earlierError,
				earlier: runs?.earlier !== undefined,
				full: runs?.full,
			}}
			focusRun={focusRun}
			onBack={onBack}
			{...(routine.accepted?.sha === undefined ? {} : { onEdit })}
			onPause={(pause) => {
				setActing(undefined);
				void actOnRoutine(routine.id, { action: pause ? "pause" : "resume" }).then(showControl, (failed: unknown) =>
					setActing(failed instanceof Error ? failed.message : String(failed)),
				);
			}}
			onEarlier={() => {
				const before = runs?.earlier;
				if (before === undefined) return;
				setEarlierError(undefined);
				void routineRuns(routine.id, before).then(
					(page) =>
						setRuns((was) => ({
							runs: [...(was?.runs ?? []), ...page.runs],
							earlier: page.earlier,
							full: page.full === true,
						})),
					// the runs already read stay; the owner can ask again
					(failed: unknown) => setEarlierError(failed instanceof Error ? failed.message : String(failed)),
				);
			}}
		/>
	);
}

/** A routine in effect as its editor opens on it; undefined while it has no version in effect. */
function editedOf(routine: RoutineView, now: number) {
	const file = routine.accepted?.routine;
	const when = file === undefined ? undefined : parseSchedule(file.schedule, file.zone);
	if (file === undefined || when === undefined) return undefined;
	const draft: RoutineDraft = { description: file.description, pick: pickOf(when), ask: file.ask };
	return {
		title: routineTitle(routine.name, file.description),
		draft,
		paused: routine.paused !== undefined,
		last: lastWords(routine.last, now),
		zone: file.zone,
	};
}

/**
 * The owner's editor for routine `routine` of agent `agent` (none: a new one), wired to the daemon: each action in
 * effect at once; `onDone` closes it (saved, deleted, or Back).
 */
export function EditRoutine({
	agent,
	name,
	routine,
	now,
	onDone,
}: {
	/** The agent's id, whose chat it wakes. */
	agent: string;
	/** The agent's name, as the form says it. */
	name: string;
	routine?: RoutineView | undefined;
	now: number;
	onDone: () => void;
}) {
	const edited = routine === undefined ? undefined : editedOf(routine, now);
	const sha = routine?.accepted?.sha;
	return (
		<RoutineEditor
			key={routine === undefined ? "new" : `${routine.id}:${sha}`}
			agent={name}
			routine={edited}
			now={now}
			onBack={onDone}
			onSave={async (draft, when) => {
				if (routine === undefined || sha === undefined) {
					// the owner's times are on their own wall, wherever the daemon runs
					const made = await makeRoutine({
						agent,
						description: draft.description,
						when,
						ask: draft.ask,
						zone: hostZone(),
					});
					showControl(made.control);
				} else
					showControl(
						await actOnRoutine(routine.id, {
							action: "edit",
							sha,
							when,
							description: draft.description,
							ask: draft.ask,
						}),
					);
				onDone();
			}}
			{...(routine === undefined
				? {}
				: {
						onRunNow: () => void runRoutineNow(routine.id),
						onPause: (paused: boolean) => void pauseRoutine(routine.id, paused),
						onDelete: () => void removeRoutine(routine.id, onDone),
					})}
		/>
	);
}
