/**
 * A harness at work in the chat: an agent's call of a harness's tool (`harness__claude_code`) that started a session is
 * drawn as that session, live, in the call's place. A call refused, not answered yet, or that only sent a running
 * session a follow-up (shown in that session's card) draws nothing: the agent says so in its own words. A live session
 * the chat shows whose call is not among the items read (a routine's run made it in its own conversation, or it is on
 * an earlier page) is drawn last, as an open ask whose call is not read is: still answerable.
 */
import type { HarnessSessionView } from "../../../../src/server/api.ts";
import type { Segmenter } from "./types.ts";

declare module "./types.ts" {
	interface AreaSegments {
		harness:
			| {
					readonly kind: "harness";
					readonly key: string;
					/** The call that started it: how the session is found in the shell. */
					readonly call: string;
			  }
			| {
					readonly kind: "harness";
					readonly key: string;
					/** A session no call read here started, by its task. */
					readonly task: number;
			  };
	}
	interface ViewContext {
		/** The chat's conversation, and the live sessions it shows (each session's `shownIn`). */
		readonly harness?: { readonly chat: number; readonly sessions: readonly HarnessSessionView[] };
	}
}

/**
 * The session the tool call `call` of conversation `chat` started: a call is known by its conversation and its id, as
 * the store keeps it. Who made a session, never where it is shown: that is the session's `shownIn`.
 */
export const startedBy = (
	sessions: readonly HarnessSessionView[],
	chat: number,
	call: string,
): HarnessSessionView | undefined => sessions.find((one) => one.chat === chat && one.call === call);

/**
 * A tool over harnesses, by its name: `work` hands one work (`harness__claude_code`, a tool per harness, and the only
 * kind that starts a session), `sessions` reads the agent's sessions and `stop` stops one.
 */
export type HarnessTool = "work" | "sessions" | "stop";
export function harnessToolOf(name: string): HarnessTool | undefined {
	if (!name.startsWith("harness__")) return undefined;
	return name === "harness__sessions" ? "sessions" : name === "harness__stop" ? "stop" : "work";
}

export const harness: Segmenter = {
	call: (call, key, { result, asks }) => {
		// a harness's own tool, not the two over sessions, which draw as any tool
		if (harnessToolOf(call.name) !== "work") return undefined;
		if (result === undefined || result.error === true) return asks();
		return [...asks(), { kind: "harness", key: `${key}:harness`, call: call.id }];
	},
	after: (segments, { context }) => {
		const here = context.harness;
		if (here === undefined) return segments;
		const drawn = new Set(
			segments.flatMap((segment) =>
				segment.kind === "harness" && "call" in segment
					? [startedBy(here.sessions, here.chat, segment.call)?.task]
					: [],
			),
		);
		const rest = here.sessions
			.filter((session) => !drawn.has(session.task))
			.map((session) => ({ kind: "harness" as const, key: `open:harness:${session.task}`, task: session.task }));
		// above the line of work in progress, which stays last
		const at = segments.at(-1)?.kind === "working" ? segments.length - 1 : segments.length;
		return rest.length === 0 ? segments : [...segments.slice(0, at), ...rest, ...segments.slice(at)];
	},
	shown: (segment) => (segment.kind === "harness" ? [] : undefined),
};
