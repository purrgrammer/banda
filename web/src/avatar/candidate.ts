/**
 * A face candidate in a chat: which agent it is for (the chat says, never the model), what it would replace, and a
 * guard so a rapid double click cannot race two saves. Pure: no DOM, so it is unit-tested.
 */
import type { AvatarDefinition } from "open-bot-avatar";
import type { AvatarFace } from "../../../src/core/avatar-face.ts";

type Accepted = {
	readonly face: AvatarFace;
	readonly name?: string | undefined;
	readonly state?: string | undefined;
};

/**
 * The agent a candidate may apply to, and its face now: from the accepted file alone, so the preview's colour and the
 * save's revision come from one place. None while the file is loading, or once the agent is archived.
 */
export function candidateTarget(
	shell: {
		readonly agents: readonly { readonly name: string; readonly accepted?: { readonly agent?: Accepted } }[];
		readonly companion?: { readonly id: string; readonly name?: string | undefined } | undefined;
	},
	agent: string,
): { readonly current: AvatarFace; readonly name: string } | undefined {
	const accepted = shell.agents.find((file) => file.name === agent)?.accepted?.agent;
	if (accepted === undefined || accepted.state === "archived") return undefined;
	return {
		current: accepted.face,
		name: (agent === shell.companion?.id ? shell.companion.name : accepted.name) ?? "Your agent",
	};
}

/** Whether the candidate is the face the agent has already: nothing to use. */
export const sameFace = (current: AvatarFace, definition: AvatarDefinition): boolean =>
	JSON.stringify(current.definition) === JSON.stringify(definition);

/** One run at a time: a call while one is under way is dropped, and says so by resolving false. */
export function singleFlight(): (run: () => Promise<void>) => Promise<boolean> {
	let busy = false;
	return async (run) => {
		if (busy) return false;
		busy = true;
		try {
			await run();
			return true;
		} finally {
			busy = false;
		}
	};
}
