/**
 * The API's shapes for harnesses (DESIGN.md "Connections"): what banda can hand coding work to, the folder each is
 * connected in and for whom, and every session, live. Re-exported by `../api.ts`.
 */
import type { FolderEntry, HarnessAsk, HarnessState, HarnessStep } from "../../core/harness.ts";

export type { FolderEntry, HarnessAsk, HarnessState, HarnessStep } from "../../core/harness.ts";

/** The folders at a path, for the code folder picker. */
export type FolderListing = {
	readonly path: string;
	readonly parent?: string;
	readonly folders: readonly FolderEntry[];
};

export type HarnessSessionView = {
	readonly task: number;
	/** The conversation it started in: with `call`, the tool call that started it. Never where it is shown. */
	readonly chat: number;
	/**
	 * The chat that shows it: its cards, its asks in that chat's row and count. The chat a routine's run speaks in when
	 * a run started it, else `chat`.
	 */
	readonly shownIn: number;
	/** Started by a routine's run whose line is drawn: that line's entry in `shownIn`, where its card goes. */
	readonly line?: number;
	/** The tool call that asked for it. */
	readonly call?: string;
	readonly agent: string;
	readonly harness: string;
	readonly service: string;
	/** Whose harness it is, by the app's provider logos. */
	readonly provider?: string;
	/** Its own mark, in its own colours. */
	readonly logo?: string;
	readonly folder: string;
	/** The folder's real absolute path: the web cuts only paths under it, never paths that merely share its name. */
	readonly root?: string;
	/** The session it goes on from, by task. */
	readonly continues?: number;
	readonly continuation?: "native" | "summary";
	/** Its agent stopped it, not the owner. */
	readonly stoppedBy?: "agent";
	/** How many runs it started on its own after its background work ended: its follow-ups in this session. */
	readonly followUps?: number;
	readonly state: HarnessState;
	readonly at: number;
	readonly ended?: number;
	readonly outcome?: string;
	readonly steps: readonly HarnessStep[];
	readonly dropped: number;
	/** The harness's asks open now, oldest first. */
	readonly asks?: readonly HarnessAsk[];
	/** Live with its turn over, how many pieces of work its agent reports running on in the background (ACP v2). */
	readonly background?: number;
};

export type HarnessesView = {
	readonly unavailable?: string;
	/** What banda can run on this computer, by name: "claude-code" is "Claude Code"; what it is and what it asks. */
	readonly harnesses: readonly {
		readonly name: string;
		readonly service: string;
		readonly provider?: string;
		/** Its own mark, in its own colours. */
		readonly logo?: string;
		readonly about?: string;
		readonly asks?: string;
		/** The owner added it with a command line: they may remove it. */
		readonly custom?: true;
	}[];
	/** What banda can run but this computer has not installed, and how to install it. */
	readonly missing: readonly {
		readonly name: string;
		readonly service: string;
		readonly provider?: string;
		/** Its own mark, in its own colours. */
		readonly logo?: string;
		readonly about?: string;
		readonly install?: string;
		/** The integration adapter is missing; the ordinary coding agent may already be installed. */
		readonly adapterRequired?: boolean;
	}[];
	/** The folder each is connected in, and the agents it is on for. */
	readonly accounts: { readonly [harness: string]: { readonly folder: string; readonly agents: readonly string[] } };
	/** The code folder to suggest when connecting: the first of ~/code, ~/Developer, ~/src, ~/projects there is, else ~. */
	readonly suggested: string;
	/** Every session kept, newest first. */
	readonly sessions: readonly HarnessSessionView[];
};

export type HarnessesShellEvent = { readonly type: "harnesses"; readonly harnesses: HarnessesView };
