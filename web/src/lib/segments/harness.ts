/**
 * A harness at work in the chat: an agent's call of a harness's tool (`harness__claude_code`) that started a session is
 * drawn as that session, live, in the call's place. A call refused, not answered yet, or that only sent a running
 * session a follow-up (shown in that session's card) draws nothing: the agent says so in its own words. A live session is
 * drawn once, in the chat that shows it (`shownIn`): never in its call's place elsewhere (a routine's run's box). One
 * whose call is not among the items read is drawn under its run's line when that is read (a routine's run made it in
 * its own conversation), else last, as an open ask whose call is not read is: still answerable.
 */
import type { HarnessSessionView } from "../../../../src/server/api.ts";
import type { Segment } from "../chat.ts";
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
		/** The chat's conversation, and every live session, each with the chat that shows it (`shownIn`). */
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
 * kind that starts a session), `sessions` reads the agent's sessions (`harness__sessions`, and `harness__result`, a
 * session's report) and `stop` stops one.
 */
export type HarnessTool = "work" | "sessions" | "stop";
export function harnessToolOf(name: string): HarnessTool | undefined {
	if (!name.startsWith("harness__")) return undefined;
	if (name === "harness__sessions" || name === "harness__result") return "sessions";
	return name === "harness__stop" ? "stop" : "work";
}

export const harness: Segmenter = {
	call: (call, key, { result, asks, context }) => {
		// a harness's own tool, not the two over sessions, which draw as any tool
		if (harnessToolOf(call.name) !== "work") return undefined;
		if (result === undefined || result.error === true) return asks();
		const here = context.harness;
		const live = here === undefined ? undefined : startedBy(here.sessions, here.chat, call.id);
		if (live !== undefined && live.shownIn !== here?.chat) return asks();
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
		const rest = here.sessions.filter((session) => session.shownIn === here.chat && !drawn.has(session.task));
		if (rest.length === 0) return segments;
		const card = (session: HarnessSessionView): Segment => ({
			kind: "harness",
			key: `open:harness:${session.task}`,
			task: session.task,
		});
		const lineOf = (session: HarnessSessionView) =>
			session.line === undefined ? -1 : segments.findIndex((segment) => segment.key === `${session.line}`);
		const out = segments.flatMap((segment, index) => [
			segment,
			...rest.filter((session) => lineOf(session) === index).map(card),
		]);
		const last = rest.filter((session) => lineOf(session) < 0).map(card);
		// above the line of work in progress, which stays last
		const at = out.at(-1)?.kind === "working" ? out.length - 1 : out.length;
		return [...out.slice(0, at), ...last, ...out.slice(at)];
	},
	shown: (segment) => (segment.kind === "harness" ? [] : undefined),
};
