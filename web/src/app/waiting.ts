/**
 * What agents changed that waits for the owner, by agent, as each one's row says it (`Waiting`): a routine, a watch
 * or its own file, the box holding a change to it, made, rewritten or removed alike. The row's ask is what the device
 * notifies for (`useAskNotifications`), so a change left out here is one the owner is never told of. Pure, for the tests.
 */
import type { AgentView, RoutineView, WatchView } from "../../../src/server/api.ts";
import { movedAway } from "../lib/segments/routines.ts";
import { watchObject } from "../lib/segments/watches.ts";
import type { Waiting } from "./band.ts";
import { routineTitle } from "./titles.ts";

export function changesWaiting(
	routines: readonly RoutineView[],
	watches: readonly WatchView[],
	agents: readonly AgentView[],
): Waiting[] {
	return [
		...routines.flatMap((routine, _, all): Waiting[] => {
			const change = routine.change;
			// a routine whose file moved is asked once, as the moved file
			if (change === undefined || movedAway(all, routine)) return [];
			const title = (description?: string) => routineTitle(routine.name, description);
			const words =
				change.kind === "removed"
					? `stop ${title(routine.accepted?.routine?.description)}?`
					: routine.moves !== undefined
						? `move ${title(change.routine?.description)}?`
						: change.kind === "changed"
							? `change ${title(change.routine?.description)}?`
							: `set up ${title(change.routine?.description)}?`;
			return [{ agent: routine.agent, words }];
		}),
		...watches.flatMap((watch): Waiting[] => {
			const change = watch.change;
			if (change === undefined) return [];
			const what = watchObject({ name: watch.name, watch });
			const words =
				change.kind === "removed"
					? `stop following ${what}?`
					: change.kind === "changed"
						? `change how it follows ${what}?`
						: `follow ${what}?`;
			return [{ agent: watch.agent, words }];
		}),
		...agents.flatMap((agent): Waiting[] =>
			agent.change === undefined || agent.accepted?.agent === undefined
				? []
				: [
						{
							agent: agent.accepted.agent.id,
							words: agent.change.kind === "removed" ? "remove its own file?" : "a change to its own file?",
						},
					],
		),
	];
}
