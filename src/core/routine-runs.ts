/**
 * The store's record of routines' runs, apart from `routines.ts` so that what sets a chat's tools (`agents.ts`) can
 * tell a run's conversation from a chat without importing the routines.
 */
import { defineDoc } from "@earendil-works/pi-durable";
import type { WakeData } from "./routines.ts";

/**
 * Each run's conversation, apart from its agent's chat (DESIGN.md "Routines"): the agent it runs as, the routine, the
 * chat what it sends is said in, the wake its line says, and that line once the chat drew it. Kept after the run ends: its usage is
 * read by routine.
 */
export type RoutineRun = {
	readonly agent: string;
	readonly routine: string;
	readonly chat: number;
	readonly wake: WakeData;
	/** Its line's entry in the chat, once it sent something. */
	line?: number;
	/** When this run ended its routine (`end_routine`): a call replayed finds it and ends nothing twice. */
	ended?: number;
};
export const RoutineRuns = defineDoc<{ runs: { [run: string]: RoutineRun } }>({
	kind: "banda.routine-runs",
	version: 1,
	scope: "session",
	initial: () => ({ runs: {} }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 64,
});
