/**
 * What an agent's face says, and what a row or a pinned tile says of it: whether it works (the face moves) and whether
 * something of its waits on the owner (the dot and the words), told apart so neither hides the other. Pure: no DOM.
 */
import type { AvatarMotion } from "open-bot-avatar";
import type { FaceState, RowView } from "./types.ts";

/** How a face moves: thinking while it works, happy when it is, else still. */
export const moodOf = (state: FaceState | undefined): AvatarMotion =>
	state === "working" ? "thinking" : state === "happy" ? "happy" : "idle";

/** A face's words for assistive technology: its name, then only what the owner must know. */
export function faceLabel(name: string, state: FaceState, waiting: boolean, paused: boolean): string {
	return [
		name,
		state === "working" ? "working" : "",
		waiting || state === "waiting" ? "waiting on you" : "",
		paused ? "routines paused" : "",
	]
		.filter(Boolean)
		.join(", ");
}

type Member = { readonly name: string; readonly state?: FaceState | undefined; readonly paused?: boolean | undefined };

/** A group's faces in the order its stack draws them: a working member always first, so always visible. */
export const stackOrder = <T extends Member>(faces: readonly T[]): T[] =>
	[...faces].sort((a, b) => Number(b.state === "working") - Number(a.state === "working"));

/** A group's stack in words: its members, who works, whether it waits on the owner, whose routines are paused. */
export function stackLabel(name: string, faces: readonly Member[], awaiting: boolean): string {
	const working = faces.filter((who) => who.state === "working");
	const waiting = awaiting || faces.some((who) => who.state === "waiting");
	const paused = faces.filter((who) => who.paused);
	return `${name}: ${faces.map((who) => who.name).join(", ")}${working.length ? `; ${working.map((who) => who.name).join(" and ")} working` : ""}${waiting ? "; waiting on you" : ""}${paused.length ? `; ${paused.map((who) => who.name).join(" and ")} routines paused` : ""}`;
}

/**
 * What a row's face says: whether its agent works, and whether something of its waits on the owner. An agent at work
 * with an ask open, or a change of its own waiting to be allowed, keeps moving and carries the dot.
 */
export function faceOf(row: Pick<RowView, "ask" | "state">): { readonly state: FaceState; readonly waiting: boolean } {
	const waiting = row.ask !== undefined || row.state === "waiting";
	return { state: row.state === "working" ? "working" : waiting ? "waiting" : (row.state ?? "idle"), waiting };
}

/** A row's or a pinned tile's words: its name, then what waits on the owner and what is unread. */
export function rowLabel(row: Pick<RowView, "name" | "ask" | "unread">, pinned: boolean): string {
	return [
		row.name,
		pinned ? "pinned" : undefined,
		row.ask === undefined ? undefined : `waiting on you: ${row.ask}`,
		(row.unread ?? 0) > 0 ? `${row.unread} unread` : undefined,
	]
		.filter(Boolean)
		.join(", ");
}

/** What a pinned tile shows at its face's foot: the unread count, else the dot while something waits, else nothing. */
export function tileMark(row: Pick<RowView, "ask" | "state" | "unread">): "unread" | "dot" | undefined {
	if ((row.unread ?? 0) > 0) return "unread";
	return faceOf(row).waiting ? "dot" : undefined;
}
