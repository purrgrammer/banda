/**
 * The band's computer as the chat says it (DESIGN.md "The app": while the box starts, the chat says so in a line):
 * nothing while it is up, else its state in `computer-words`' words, with the fix and Start it where pressing helps.
 * Only the computer: its browser's download and failures stay in Settings and the agent's work line. And never beside
 * "Can't reach banda": while banda does not answer, what it last said of the computer is not known to be true.
 * Pure: no DOM, so it is unit-tested.
 */
import type { ComputerView } from "../../../src/server/api.ts";
import { type ComputerWords, type Pressed, pressed, type StartOutcome } from "./computer-words.ts";

export type ChatComputerNotice = Pressed & { readonly words: ComputerWords };

export function chatComputerNotice(
	computer: Pick<ComputerView, "state" | "problem"> | undefined,
	{
		reachable,
		pending = false,
		outcome,
	}: { readonly reachable: boolean; readonly pending?: boolean; readonly outcome?: StartOutcome | undefined },
): ChatComputerNotice | undefined {
	if (!reachable || computer === undefined) return undefined;
	const shown = pressed(
		{ state: computer.state, ...(computer.problem === undefined ? {} : { problem: computer.problem }) },
		{
			pending,
			outcome,
		},
	);
	return shown.words === undefined ? undefined : { ...shown, words: shown.words };
}
