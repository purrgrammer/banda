/**
 * Failures one after another fold into one (DESIGN.md "The chat"): the newest stands in full, and the ones before it
 * wait behind "N earlier failures". Derived from what the chat shows, never stored. Two failures are of one run only
 * when the owner would read the same thing in each (`same`): the same day, the same words on the line, whose it is (the
 * routine, the watch, a group's member) and the same routine's line leading to it. A different failure, or anything
 * that is not a failure (the owner's words, an answer, a card, a routine's line that led to more than a failure), ends
 * a run: a fold never hides another fix, nor a day.
 */

import type { GroupNoticeView } from "./api.ts";
import { day, failureWords, type Segment } from "./chat.ts";

/**
 * What an entry is to a run: a failure, with what the owner reads in it (`same`); a lead (a routine's line whose run did
 * nothing but fail: it goes with the failure after it, and what it reads as, `lead`, is part of what that failure is);
 * or anything else, which ends one.
 */
export type RunRole = { readonly same: string } | { readonly lead: string } | "other";

/** The one rule of what reads the same: every part equal, the local day first. */
const same = (at: number | undefined, ...parts: readonly (string | undefined)[]) =>
	JSON.stringify([at === undefined ? undefined : day(at), ...parts]);

/** An entry as the chat draws it: on its own, or a run of two failures or more. */
export type Folded<T> =
	| { readonly kind: "one"; readonly item: T }
	| {
			readonly kind: "run";
			/** The first entry's: a failure joining the run keeps it, so the run is never drawn again from scratch. */
			readonly first: T;
			/** What waits behind the control, oldest first. */
			readonly earlier: readonly T[];
			/** The newest failure, with its routine's line when one led to it: shown in full. */
			readonly latest: readonly T[];
			/** How many failures wait behind the control. */
			readonly count: number;
	  };

/** Fold each stretch of the same failure (leads between them included) holding two of them or more into a run. */
export function failureRuns<T>(items: readonly T[], roleOf: (index: number) => RunRole): Folded<T>[] {
	const out: Folded<T>[] = [];
	/** The run being read: its entries, what its failures say, how many there are, where its newest one starts. */
	let run: { members: T[]; same: string; failures: number; newest: number } | undefined;
	/** Leads read since the last failure: they go with the next one. */
	let leads: { item: T; lead: string }[] = [];
	const close = () => {
		if (run !== undefined && run.failures >= 2)
			out.push({
				kind: "run",
				first: run.members[0] as T,
				earlier: run.members.slice(0, run.newest),
				latest: run.members.slice(run.newest),
				count: run.failures - 1,
			});
		else if (run !== undefined) out.push(...run.members.map((item) => ({ kind: "one" as const, item })));
		run = undefined;
	};
	items.forEach((item, index) => {
		const role = roleOf(index);
		if (role !== "other" && "lead" in role) {
			leads.push({ item, lead: role.lead });
			return;
		}
		const led = leads.map((each) => each.item);
		if (role === "other") {
			close();
			out.push(...[...led, item].map((each) => ({ kind: "one" as const, item: each })));
			leads = [];
			return;
		}
		// a failure is the same as the one before it only when what led to each is the same too
		const reads = JSON.stringify([...leads.map((each) => each.lead), role.same]);
		if (run === undefined || run.same !== reads) {
			close();
			run = { members: [], same: reads, failures: 0, newest: 0 };
		}
		run.newest = run.members.length;
		run.members.push(...led, item);
		run.failures++;
		leads = [];
	});
	close();
	out.push(...leads.map(({ item }) => ({ kind: "one" as const, item })));
	return out;
}

/**
 * What the owner reads in a failure of an agent's chat that stands under the day of `at`, when it is one that folds: a
 * reply that failed, by its words (already the owner's); a routine's or a watch's trouble, by its routine or watch and
 * its words. The daemon's plain
 * notices (a run that did not answer, a message not delivered, an agent change it could not show) carry nothing but
 * their words, and two with the same words may be about two different things: they never fold, nor does "Stopped",
 * the owner's own doing.
 */
export function sameFailure(segment: Segment, at?: number): string | undefined {
	if (segment.kind !== "notice") return undefined;
	if (segment.routine !== undefined) return same(at, "routine", segment.routine, segment.text);
	if (segment.watch !== undefined) return same(at, "watch", segment.watch, segment.text);
	if (segment.key.endsWith(":error")) return same(at, "reply", segment.text);
	return undefined;
}

/** Kinds that end what a routine's line leads to: the owner's words, another line, a routine's end. */
const RUN_ENDS: ReadonlySet<string> = new Set(["owner", "owner-message", "wake", "watch", "ended"]);

/**
 * Each of an agent chat's segments' part in a run; a wake is a lead when its run showed failures and nothing else, and
 * reads as its routine and its words. An entry stands under the day of the newest time up to it, as the feed's day
 * lines have it, so one that carries no time is of the day it is drawn in.
 */
export function segmentRoles(segments: readonly Segment[]): RunRole[] {
	let at: number | undefined;
	return segments.map((segment, index) => {
		if ("at" in segment && segment.at !== undefined) at = segment.at;
		const failure = sameFailure(segment, at);
		if (failure !== undefined) return { same: failure };
		if (segment.kind !== "wake") return "other";
		let end = index + 1;
		while (end < segments.length && !RUN_ENDS.has((segments[end] as Segment).kind)) end++;
		const run = segments.slice(index + 1, end).filter((each) => each.kind !== "working");
		return run.length > 0 && run.every((each) => sameFailure(each) !== undefined)
			? { lead: same(at, "routine", segment.routine, segment.text) }
			: "other";
	});
}

/**
 * What the owner reads in a group's notice that a member's run failed or did not answer: the day, who, and the words
 * ("… didn't answer" has no others); stopped, added, renamed and the rest are no failure.
 */
export function sameGroupFailure(notice: GroupNoticeView): string | undefined {
	if (notice.unanswered === true) return same(notice.at, "unanswered", notice.agent);
	if (notice.failed !== undefined) return same(notice.at, "failed", notice.agent, failureWords(notice.failed));
	return undefined;
}

/** "1 earlier failure", "3 earlier failures": the control's words. */
export const earlierWords = (count: number) => `${count} earlier ${count === 1 ? "failure" : "failures"}`;
