/**
 * Routines in the app: what the owner does to a routine, as one call each: allow or decline the box's change, allow a
 * file moved as the routine it was, pause, resume, remove, change when it runs, and run it now. Each answers with the control view, as it is after.
 */
import type { RoutineRunsPage, RoutineView } from "../../../src/server/api.ts";
import { api, type ControlView, Refused } from "../lib/api.ts";
import type { ShellHandlers } from "../lib/shell.ts";

export const shell: ShellHandlers = {};

/** What the owner does to a routine. */
export type RoutineAct =
	/** Allow the box's change, as seen; with the owner's edit of what the agent wrote, made before allowing it. */
	| {
			readonly action: "accept";
			readonly sha: string | null;
			readonly when?: string;
			readonly description?: string;
			readonly ask?: string;
	  }
	| { readonly action: "decline" | "pause" | "resume" | "remove" }
	/** Allow routine `to`, the box's new file, as this one's moved (`RoutineView.moves`); `sha`, its file as seen. */
	| { readonly action: "move"; readonly to: string; readonly sha: string }
	/** Change when it runs: one schedule line, and the hash of the version they saw. */
	| { readonly action: "when"; readonly when: string; readonly sha: string }
	/** Change it from its editor: what it is for, when it runs, what it does, bound to the version they saw. */
	| {
			readonly action: "edit";
			readonly sha: string;
			readonly when?: string;
			readonly description?: string;
			readonly ask?: string;
	  }
	/** Run it once now; `key` names the click, so a click sent twice runs once. */
	| { readonly action: "run"; readonly key: string };

/**
 * Do `act` to routine `id` (`RoutineView.id`, sent whole, as given); rejects with why when the daemon refuses. The
 * body names the routine again (`id`): that is how the daemon tells this app from one built when a routine's id was
 * its name alone. A view with no id is from a daemon older than this app, whose routines this app cannot act on:
 * refused here, before any request, with what to do.
 */
export function actOnRoutine(id: string, act: RoutineAct): Promise<ControlView> {
	if (typeof id !== "string" || id === "")
		return Promise.reject(
			new Refused(
				"banda on this computer is older than this app and does not say which routine this is: update banda",
				400,
			),
		);
	const { action, ...body } = act;
	return api<ControlView>(`/routines/${id}/${action}`, { method: "POST", body: JSON.stringify({ ...body, id }) });
}

/**
 * Make a routine as the owner, for agent `agent` (its id): in effect at once. Its id and name, and the control view after.
 */
export const makeRoutine = (made: {
	readonly agent: string;
	readonly description: string;
	readonly when: string;
	readonly ask: string;
	/** The IANA time zone its times are in: the owner's, as this browser says. */
	readonly zone?: string;
}) =>
	api<{ id: string; name: string; control: ControlView }>("/routines", { method: "POST", body: JSON.stringify(made) });

/** The routine whose file `routine`'s is, moved (`RoutineView.moves`), as the same views say it; none when it is no move. */
export const movedFrom = (all: readonly RoutineView[], routine: RoutineView): RoutineView | undefined =>
	routine.moves === undefined ? undefined : all.find((each) => each.id === routine.moves);

/** Whether `routine`'s file is gone from the box as another's, moved: its own removal is that one's card. */
export const movedAway = (all: readonly RoutineView[], routine: RoutineView): boolean =>
	all.some((each) => each.moves === routine.id);

/** A new click's key. */
export const clickKey = (): string =>
	typeof crypto.randomUUID === "function"
		? crypto.randomUUID()
		: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** Routine `id`'s history, newest first: its runs before `before` (when one ran), or its newest. */
export const routineRuns = (id: string, before?: number) =>
	api<RoutineRunsPage>(`/routines/${id}/runs${before === undefined ? "" : `?before=${before}`}`);
