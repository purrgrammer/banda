/**
 * How a run failed, as the owner reads it wherever a failure is shown (DESIGN.md "Copy"): from the task that ran it,
 * whose input names its submission, and how that settled and what its run kept (`submittedFailure`); never from the
 * words a row kept of it, which a release before this one wrote as the provider said them and the log keeps.
 */
import type { ConversationId, TaskId, Tx } from "@earendil-works/pi-durable";
import { GROUP_NUDGES, GROUP_TURN, groupRequest } from "./groups.ts";
import { submittedFailure } from "./model-failure.ts";
import { type Failure, failureWords, MODEL_WORDS } from "./model-words.ts";
import { requestIdOf, TURN } from "./turn.ts";

/**
 * How task `id` (a chat's Turn, or a member's turn in a room) found its run failed, from the store. Undefined when the
 * store does not say: the task, or its submission, is gone.
 */
export async function ranFailure(tx: Tx, id: number | undefined): Promise<Failure | undefined> {
	const task = id === undefined ? undefined : await tx.task(id as TaskId);
	if (task?.kind === TURN) {
		const input = task.input as unknown as Parameters<typeof requestIdOf>[0] & { readonly chat: number };
		return submittedFailure(tx, input.chat, requestIdOf(input));
	}
	if (task?.kind !== GROUP_TURN) return undefined;
	// a member's run ended on its newest submission: a nudge, when it was nudged
	const input = task.input as unknown as Parameters<typeof groupRequest>[0] & { readonly execution: number };
	for (let nudge = GROUP_NUDGES; nudge > 0; nudge--)
		if ((await tx.submissionByRequest(input.execution as ConversationId, groupRequest(input, nudge))) !== undefined)
			return submittedFailure(tx, input.execution, groupRequest(input, nudge));
	return submittedFailure(tx, input.execution, groupRequest(input));
}

/** How task `id`'s run failed, in banda's words with the fix in Settings; the general sentence when the store is silent. */
export const ranWords = async (tx: Tx, id: number | undefined): Promise<string> =>
	failureWords((await ranFailure(tx, id)) ?? { failed: MODEL_WORDS.failed });
