/** What a chat's segments are made from besides its items (`../lib/segments/types.ts`): the shell's state, for this chat. */
import { useMemo } from "react";
import type { ViewContext } from "../lib/segments/types.ts";
import { browserOf, useShell } from "../lib/shell.ts";
import { harnessActivity } from "./harness-activity.ts";

/** A chat's view context; the same object while nothing it reads changed. */
export function useViewContext(chat: number): ViewContext {
	const shell = useShell();
	const { capabilities, agents, control, artifacts: library, memory, watches } = shell;
	const routines = control?.routines;
	const removed = control?.removed;
	const routinesRemoved = control?.routinesRemoved;
	const watchesRemoved = control?.watchesRemoved;
	// this chat's own tab, while it runs
	const view = browserOf(shell, chat);
	const browser = view !== undefined && (view.running || view.preparing) && view.chat === chat ? view : undefined;
	// every live session: one this chat shows is drawn here whichever conversation's call started it, and one shown
	// elsewhere is not drawn in its call's place here
	const all = shell.harnesses?.sessions;
	const sessions = useMemo(() => harnessActivity(all ?? []).sessions, [all]);
	return useMemo(
		(): ViewContext => ({
			agents,
			...(routines === undefined ? {} : { routines }),
			...(watches === undefined ? {} : { watches }),
			...(library === undefined ? {} : { artifacts: { chat, library } }),
			...(browser === undefined ? {} : { browser }),
			...(sessions.length === 0 ? {} : { harness: { chat, sessions } }),
			...(memory === undefined ? {} : { memory }),
			...(removed === undefined ? {} : { removed }),
			...(routinesRemoved === undefined ? {} : { routinesRemoved }),
			...(watchesRemoved === undefined ? {} : { watchesRemoved }),
			...(capabilities === undefined ? {} : { capabilities }),
		}),
		[
			chat,
			agents,
			routines,
			watches,
			library,
			browser,
			sessions,
			memory,
			removed,
			routinesRemoved,
			watchesRemoved,
			capabilities,
		],
	);
}
