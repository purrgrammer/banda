/**
 * What an agent's face says, and what a row or a pinned tile says of it: whether it works (the face moves) and whether
 * something of its waits on the owner (the ask's chip and the words), told apart so neither hides the other. Pure: no DOM.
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
 * with an ask open, or a change of its own waiting to be allowed, keeps moving, and its row carries the ask's chip.
 */
export function faceOf(row: Pick<RowView, "ask" | "state">): { readonly state: FaceState; readonly waiting: boolean } {
	const waiting = row.ask !== undefined || row.state === "waiting";
	return { state: row.state === "working" ? "working" : waiting ? "waiting" : (row.state ?? "idle"), waiting };
}

/**
 * A row's or a pinned tile's words, for a screen reader, which hears them in place of what the row draws: its name,
 * what waits on the owner, the newest words and when, then the counts.
 */
export function rowLabel(
	row: Pick<RowView, "name" | "ask" | "unread" | "reactions"> & Partial<Pick<RowView, "excerpt" | "by" | "time">>,
	pinned: boolean,
): string {
	const reactions = row.reactions ?? 0;
	return [
		row.name,
		pinned ? "pinned" : undefined,
		row.ask === undefined ? undefined : `waiting on you: ${row.ask}`,
		// an agent's newest words are often its ask itself: said once
		row.excerpt === undefined || row.excerpt === "" || row.excerpt === row.ask
			? undefined
			: `${row.by === undefined ? "" : `${row.by}: `}${row.excerpt}`,
		row.time === undefined || row.time === "" ? undefined : row.time,
		(row.unread ?? 0) > 0 ? `${row.unread} unread` : undefined,
		reactions > 0 ? `${reactions} reaction${reactions === 1 ? "" : "s"}` : undefined,
	]
		.filter(Boolean)
		.join(", ");
}

/** What a row says waits on it: an ask (its count drawn from two), a reaction (likewise), or the unread count. */
export type RowChip = { readonly kind: "ask" | "reaction" | "unread"; readonly count?: string };

type Counted = Pick<RowView, "ask" | "asks" | "state" | "reactions" | "unread">;

/** A count as a chip draws it: past 99, "99+". */
export const chipCount = (n: number): string => (n > 99 ? "99+" : String(n));

/** How many asks wait on the owner in a row: none unless one is open, or its agent waits on the owner. */
export const asksIn = (row: Counted): number => (faceOf(row).waiting ? Math.max(1, row.asks ?? 1) : 0);

const counts = (row: Counted) => ({ ask: asksIn(row), reaction: row.reactions ?? 0, unread: row.unread ?? 0 });

const chipOf = (kind: RowChip["kind"], n: number): RowChip =>
	kind === "unread" || n > 1 ? { kind, count: chipCount(n) } : { kind };

/**
 * A row's chips at the end of its excerpt: each kind present, drawn ask, reaction, then the unread count last, where
 * the eye looks for it. An ask's and a reaction's count shows from two; the unread count always.
 */
export function chipsOf(row: Counted): readonly RowChip[] {
	const n = counts(row);
	return (["ask", "reaction", "unread"] as const).filter((kind) => n[kind] > 0).map((kind) => chipOf(kind, n[kind]));
}

/** A pinned tile's one mark at its face's foot: an ask, else the unread count, else a reaction; else none. */
export function tileMark(row: Counted): RowChip | undefined {
	const n = counts(row);
	const kind = (["ask", "unread", "reaction"] as const).find((each) => n[each] > 0);
	return kind === undefined ? undefined : chipOf(kind, n[kind]);
}
