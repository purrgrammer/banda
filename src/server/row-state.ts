/**
 * What a row's face says once nothing runs or waits (DESIGN.md "The app"): the agent is stopped by a failure the owner
 * must act on (`failed`), or a routine's run spoke and the owner has not read it yet (`said`). Derived from the chat's
 * own entries, which hold every turn's end, and the routines' records; nothing records it.
 */
import type { EntryRecord } from "@earendil-works/pi-durable";
import type { GroupLine } from "../core/groups.ts";
import { ROUTINE_SAID } from "../core/routines.ts";
import type { Item } from "./api.ts";

/** One entry of a chat, as far as a row's face cares. */
export type Mark =
	| { readonly entry: number; readonly kind: "owner" | "stopped" | "failed" | "answered" | "said" }
	/** A routine's trouble: its run failed (said once while it keeps failing the same way). */
	| { readonly entry: number; readonly kind: "routineFailed"; readonly routine: string };

/** Entry `entry`'s mark, its item read as the feed reads it; undefined for what says nothing of how a turn ended. */
export function markOf(entry: Pick<EntryRecord, "kind">, item: Item | undefined): Mark | undefined {
	if (item === undefined) return undefined;
	const at = item.id;
	if (item.role === "user") return { entry: at, kind: "owner" };
	if (item.role === "notice" && item.routine?.trouble === "failed")
		return { entry: at, kind: "routineFailed", routine: item.routine.routine };
	if (item.role !== "assistant") return undefined;
	// what a routine's run sent, drawn in the chat it speaks in
	if (entry.kind === ROUTINE_SAID) return { entry: at, kind: "said" };
	if (item.error === "interrupted") return { entry: at, kind: "stopped" };
	if (item.error !== undefined) return { entry: at, kind: "failed" };
	// a reply cut off at the length limit mid tool call: the call never ran, and the run failed (core/cut-off.ts)
	if (item.stop === "length" && (item.calls ?? []).length > 0) return { entry: at, kind: "failed" };
	return { entry: at, kind: "answered" };
}

/**
 * The row's face from the chat's marks, newest first, up to the owner's last word or stop, which answers whatever came
 * before: `failed` when the newest turn's end is a failure (a routine's only while that routine still fails); else
 * `said` when a routine's run spoke after the owner last read the chat (`read`). It takes no mark past the one that
 * decides, so marks made as they are taken cost only as far back as the answer lies.
 */
export function rowState(
	newestFirst: Iterable<Mark>,
	read: number,
	failing: (routine: string) => boolean,
): "failed" | "said" | undefined {
	let ended = false;
	for (const mark of newestFirst) {
		if (mark.kind === "owner" || mark.kind === "stopped") return undefined;
		if (mark.kind === "failed" || (mark.kind === "routineFailed" && failing(mark.routine))) {
			if (!ended) return "failed";
			continue;
		}
		if (mark.kind === "answered") ended = true;
		if (mark.kind === "said") {
			if (mark.entry > read) return "said";
			ended = true;
		}
	}
	return undefined;
}

/**
 * The members of a group whose newest run there failed, after the owner last wrote in it: a later message of theirs,
 * or the owner's own, ends it.
 */
export function failedMembers(log: readonly GroupLine[]): string[] {
	const decided = new Set<string>();
	const failed: string[] = [];
	for (const line of [...log].reverse()) {
		if ("message" in line) {
			if ("owner" in line.message.author) break;
			decided.add(line.message.author.agent);
			continue;
		}
		const notice = line.notice;
		if (!("agent" in notice) || decided.has(notice.agent)) continue;
		decided.add(notice.agent);
		if ("failed" in notice) failed.push(notice.agent);
	}
	return failed;
}
