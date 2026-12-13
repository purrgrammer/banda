/**
 * An agent's watches as the panel reads them, pure: the rows (`watchRows`) from the watches as the daemon reports
 * them, their words for what each follows, what ends it and what it last saw, read at the time the daemon last
 * pushed, so nothing ticks on its own.
 */

import { MAX_WAKES_A_DAY } from "../../../src/core/watch-limits.ts";
import { watchName } from "../../../src/core/watch-name.ts";
import type { SignInWait, WatchView } from "../../../src/server/api.ts";
import { nearTime } from "../app/titles.ts";

/** A watch as a row of the panel's Watching list shows it. */
export type WatchRowView = {
	readonly id: string;
	/** What it follows, as the daemon names it: "acme/banda #142". */
	readonly name: string;
	/** The service it is on: "GitHub". */
	readonly service?: string | undefined;
	/** The object, by the reference its card is read by, once the daemon resolved it: the row draws it inline. */
	readonly object?: { readonly ref: string } | undefined;
	/** What ends it, in words: "until merged". */
	readonly until?: string | undefined;
	/** When it looks next, in words: "today 09:40". */
	readonly next?: string | undefined;
	/** What it last saw, or why it cannot look, in words. */
	readonly saw?: string | undefined;
	readonly paused?: boolean | undefined;
	/** Waking its agent waits for this provider, whose sign-in fails to renew, as the daemon says it. It goes on looking. */
	readonly waits?: SignInWait | undefined;
	readonly done?: boolean | undefined;
	/** Done because its account or connection was taken away, not by one of its ends. */
	readonly ended?: boolean | undefined;
	readonly failing?: boolean | undefined;
	/** The owner's switch holds a read it needs off, or its account must sign in again: a state of theirs, not a fault. */
	readonly stopped?: boolean | undefined;
	/** Its newest wake said some changes may be missing: it is behind until one without a gap. */
	readonly behind?: boolean | undefined;
	/** A change the agent asked for, waiting for the owner: what allowing it does. */
	readonly waiting?: "set up" | "change" | "stop" | undefined;
	/**
	 * The change waiting was not written by the agent's own `watch` tool (a command, another agent writing into its
	 * folder): nobody may be said to have asked, though allowing it wakes this agent.
	 */
	readonly unasked?: boolean | undefined;
	/** How many other live watches of this agent follow the same object as the same account: each wakes on its own. */
	readonly twins?: number | undefined;
	/** It is in the shared `watches/`, not the agent's own folder. */
	readonly shared?: boolean | undefined;
	/** The change waiting would make it follow another object or account: what it follows now, and what it would. */
	readonly retarget?: { readonly from: string; readonly to: string } | undefined;
	/**
	 * Its connection cannot read what it follows, in the daemon's words, said whole on the row: why it reads nothing or,
	 * with `waiting`, why no one can allow the change, in place of what it waits for, with only the answer that holds.
	 */
	readonly unreadable?: string | undefined;
	/** The change waiting, by its sha ("" for a removal): a refusal is of the change it answered. */
	readonly sha?: string | undefined;
	/** How it stands (`standing`): what a refusal on its row is said of. */
	readonly stands?: string | undefined;
	/** Allow the change waiting; a promise that rejects is the daemon's refusal, said on the row. */
	readonly onAllow?: (() => Promise<unknown>) | undefined;
	readonly onDecline?: (() => Promise<unknown>) | undefined;
};

/**
 * How a watch stands, as the daemon last said it, in one string: the version in effect and the change waiting, whether
 * it is paused or done, since when its looks cannot read, and whether its connection can read it at all. A refusal on
 * its row or in its detail is said of this, and goes once it moves (`useActOn`).
 */
export const standing = (watch: WatchView): string =>
	JSON.stringify([
		watch.accepted?.sha,
		watch.change?.kind,
		watch.change !== undefined && "sha" in watch.change ? watch.change.sha : undefined,
		watch.paused,
		watch.done?.at,
		// since when it fails, not its newest try: a look that fails the same way again moves nothing the owner sees
		watch.failed?.since,
		// reading nothing is its own answer on the row: a refusal of what came before it goes
		watch.unreadable,
		watch.change !== undefined && "unreadable" in watch.change ? watch.change.unreadable : undefined,
	]);

/** A time near `now`, lowercase where a sentence goes on: "today 09:00", "Fri 09:00". */
export const near = (at: number, now: number) =>
	nearTime(at, now).replace(/^(Today|Tomorrow|Yesterday)/, (word) => word.toLowerCase());

/** How a watch reads in its row: what it follows, by the daemon's name for it or the file's link. */
export function watchTitle(watch: WatchView): string {
	return watchName({
		name: watch.object?.name,
		object:
			watch.accepted?.watch?.object ??
			(watch.change !== undefined && "watch" in watch.change ? watch.change.watch?.object : undefined),
		file: watch.name,
	});
}

/** What ends it, in words: "until merged"; undefined when the file leaves it to any of the kind's ends. */
export function untilWords(watch: WatchView): string | undefined {
	const until =
		watch.accepted?.watch?.until ??
		(watch.change !== undefined && "watch" in watch.change ? watch.change.watch?.until : undefined);
	return until === undefined ? undefined : `until ${until}`;
}

/**
 * What the watch last saw, in words: "Saw today 09:10: ana approved"; "Looked today 09:10, nothing new"; what ended it
 * ("Done Fri 17:02: merged", "Ended today 09:10: you signed out of GitHub as @bandarra"); why it reads nothing, as
 * the daemon says it, whatever its last look was ("GitHub, as you connected it, can't read …"); while it cannot look,
 * since when, never "nothing new" ("Can't reach GitHub since today 09:10: …"); stopped by the owner's switch on a tool
 * it reads ("Stopped: You turned off …"); its account to sign in again, in Connections' sentence ("GitHub needs a new
 * sign-in"); paused at its wakes a day ("Paused
 * itself: it woke 24 times today, the most it may"); behind, that some may be missing
 * ("Saw today 09:10: lint failed; some changes may be missing"); reading behind, a page a look ("Behind since today
 * 09:10: more came than a page holds, reading a page a look").
 */
export function sawWords(watch: WatchView, now: number): string | undefined {
	if (watch.done !== undefined)
		return `${watch.done.authority === true ? "Ended" : "Done"} ${near(watch.done.at, now)}: ${watch.done.why}`;
	if (watch.unreadable !== undefined) return watch.unreadable;
	if (watch.paused === "limit") {
		const limit = watch.accepted?.watch?.wakesADay;
		return limit === undefined
			? "Paused itself: it woke the most times a day it may"
			: `Paused itself: it woke ${limit} times today, the most it may`;
	}
	if (watch.failed?.off === true) return `Stopped: ${watch.failed.why}`;
	if (watch.failed?.stale === true) return watch.failed.why;
	if (watch.failed?.run === true) return watch.failed.why.replace(/^./, (first) => first.toUpperCase());
	if (watch.failed !== undefined)
		return `Can't reach ${watch.object?.service ?? "it"} since ${near(watch.failed.since, now)}: ${watch.failed.why}`;
	if (watch.pages !== undefined)
		return `Behind since ${near(watch.pages.since, now)}: more came than a page holds, reading a page a look`;
	if (watch.saw !== undefined && watch.sawAt !== undefined)
		return `Saw ${near(watch.sawAt, now)}: ${watch.saw.join(", ")}${watch.behind === undefined ? "" : "; some changes may be missing"}`;
	if (watch.looked !== undefined) return `Looked ${near(watch.looked, now)}, nothing new`;
	return undefined;
}

/**
 * Agent `agent`'s watches as its panel's rows, by id: each with what it follows, what ends it, what it last saw read
 * at `now`, and a change the agent made waiting for the owner, as it would be; `act` wires the owner's answers.
 */
export function watchRows(
	all: readonly WatchView[],
	agent: string,
	now: number,
	act?: {
		readonly allow: (name: string, sha: string | null) => Promise<unknown>;
		readonly decline: (name: string) => Promise<unknown>;
	},
): WatchRowView[] {
	return all
		.filter((watch) => watch.agent === agent)
		.flatMap((watch): WatchRowView[] => {
			const change = watch.change;
			const file =
				(change !== undefined && change.kind !== "removed" ? change.watch : undefined) ?? watch.accepted?.watch;
			if (file === undefined) return [];
			const waiting =
				change === undefined
					? undefined
					: change.kind === "removed"
						? ("stop" as const)
						: watch.accepted === undefined
							? ("set up" as const)
							: ("change" as const);
			const saw = sawWords(watch, now);
			const until = untilWords(watch);
			const retarget = change !== undefined && change.kind !== "removed" ? change.retarget : undefined;
			const said = (target: { readonly name: string; readonly account?: string }) =>
				target.account === undefined ? target.name : `${target.name} as ${target.account}`;
			return [
				{
					id: watch.id,
					stands: standing(watch),
					// a change to what it follows is named by what it follows now; the row says what it would
					name: retarget === undefined ? watchTitle(watch) : retarget.from.name,
					...(retarget === undefined ? {} : { retarget: { from: said(retarget.from), to: said(retarget.to) } }),
					...(watch.shared === true ? { shared: true } : {}),
					...(watch.twins === undefined || watch.twins.length === 0 ? {} : { twins: watch.twins.length }),
					service: watch.object?.service,
					...(watch.object === undefined ? {} : { object: { ref: watch.object.ref } }),
					...(until === undefined ? {} : { until }),
					// one that reads nothing has no look to wait for
					...(watch.next === undefined || waiting !== undefined || watch.unreadable !== undefined
						? {}
						: { next: near(watch.next, now) }),
					...(change === undefined && watch.done === undefined && watch.unreadable !== undefined
						? { unreadable: watch.unreadable }
						: {}),
					...(saw === undefined ? {} : { saw }),
					paused: watch.paused !== undefined,
					...(watch.waits === undefined ? {} : { waits: watch.waits }),
					done: watch.done !== undefined,
					ended: watch.done?.authority === true,
					failing: watch.done === undefined && (watch.failed !== undefined || watch.unreadable !== undefined),
					stopped: watch.done === undefined && (watch.failed?.off === true || watch.failed?.stale === true),
					behind:
						watch.done === undefined &&
						watch.failed?.off !== true &&
						watch.failed?.stale !== true &&
						(watch.behind !== undefined || watch.pages !== undefined),
					...(change === undefined
						? {}
						: {
								waiting,
								sha: change.kind === "removed" ? "" : (change.sha ?? ""),
								...(change.kind === "removed" || change.asked !== true ? { unasked: true } : {}),
								...(change.kind === "removed" || change.unreadable === undefined
									? {}
									: { unreadable: change.unreadable }),
								...(act === undefined
									? {}
									: {
											onAllow: () => act.allow(watch.id, change.kind === "removed" ? null : (change.sha ?? null)),
											onDecline: () => act.decline(watch.id),
										}),
							}),
				},
			];
		});
}

/** The wakes a day `typed` gives, when it is a whole number from 1 to the most a watch's file may hold; else none. */
export function wakesADay(typed: string): number | undefined {
	const wakes = Number(typed);
	return typed.trim() !== "" && Number.isInteger(wakes) && wakes >= 1 && wakes <= MAX_WAKES_A_DAY ? wakes : undefined;
}
