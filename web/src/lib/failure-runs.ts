/**
 * Failures one after another fold into one (DESIGN.md "The chat"): the newest stands in full, and the ones before it
 * wait behind "N earlier failures". Derived from what the chat shows, never stored: anything that is not a failure (the
 * owner's words, an answer, a card, a routine's line that led to more than a failure) ends a run.
 */

import type { GroupNoticeView } from "./api.ts";
import type { Segment } from "./chat.ts";

/**
 * What an entry is to a run: a failure, a lead (a routine's line whose run did nothing but fail: it goes with the
 * failure after it), or anything else, which ends one.
 */
export type RunRole = "failure" | "lead" | "other";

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

/** Fold each stretch of failures (leads between them included) holding two failures or more into a run. */
export function failureRuns<T>(items: readonly T[], roleOf: (index: number) => RunRole): Folded<T>[] {
	const out: Folded<T>[] = [];
	let i = 0;
	while (i < items.length) {
		if (roleOf(i) === "other") {
			out.push({ kind: "one", item: items[i] as T });
			i++;
			continue;
		}
		let end = i;
		while (end < items.length && roleOf(end) !== "other") end++;
		const stretch = items.slice(i, end);
		const roles = stretch.map((_, n) => roleOf(i + n));
		const failures = roles.filter((role) => role === "failure").length;
		if (failures < 2) out.push(...stretch.map((item) => ({ kind: "one" as const, item })));
		else {
			let start = roles.lastIndexOf("failure");
			while (start > 0 && roles[start - 1] === "lead") start--;
			out.push({
				kind: "run",
				first: stretch[0] as T,
				earlier: stretch.slice(0, start),
				latest: stretch.slice(start),
				count: failures - 1,
			});
		}
		i = end;
	}
	return out;
}

/**
 * A failure in an agent's chat: a reply that failed, the daemon's notice (a run that failed, a message not delivered, a
 * run that did not answer, a routine's or a watch's trouble). "Stopped" is the owner's own doing, never a failure.
 */
export const isFailure = (segment: Segment) => segment.kind === "notice" && !segment.key.endsWith(":stopped");

/** Kinds that end a routine's run, as `quietRuns` reads them. */
const RUN_ENDS: ReadonlySet<string> = new Set(["owner", "owner-message", "wake", "watch", "ended"]);

/** Each of an agent chat's segments' part in a run; a wake is a lead when its run showed failures and nothing else. */
export function segmentRoles(segments: readonly Segment[]): RunRole[] {
	return segments.map((segment, index) => {
		if (isFailure(segment)) return "failure";
		if (segment.kind !== "wake") return "other";
		let end = index + 1;
		while (end < segments.length && !RUN_ENDS.has((segments[end] as Segment).kind)) end++;
		const run = segments.slice(index + 1, end).filter((each) => each.kind !== "working");
		return run.length > 0 && run.every(isFailure) ? "lead" : "other";
	});
}

/** A group's notice that a member's run failed or did not answer; stopped, added, renamed and the rest are not. */
export const isGroupFailure = (notice: GroupNoticeView) => notice.failed !== undefined || notice.unanswered === true;

/** "1 earlier failure", "3 earlier failures": the control's words. */
export const earlierWords = (count: number) => `${count} earlier ${count === 1 ? "failure" : "failures"}`;
