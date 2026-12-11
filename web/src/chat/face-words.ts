/**
 * What an agent's face says, and what a row or a pinned tile says of it: what it does (its look, in banda's words) and
 * whether it is glad, and the words a screen reader hears for both. Pure: no DOM.
 */
import type { AvatarMood } from "open-bot-avatar";
import { ASKING, type Drawn, SLUMPED } from "../avatar/states.ts";
import type { FaceState, RowView } from "./types.ts";

/**
 * What a face is drawn as: the library's state and mood, and, for a look that should not keep moving, the state it
 * settles into once its beat has played. Only this module names them.
 */
export type FaceLook = { readonly state: Drawn; readonly mood: AvatarMood; readonly rest?: Drawn };

/**
 * banda's looks, each drawn as one of the library's states. The one place the two vocabularies meet: a surface asks for
 * a look by banda's name, and a change of how a look is drawn is a change here.
 */
export const LOOKS: readonly {
	readonly look: FaceState;
	readonly label: string;
	readonly drawn: Drawn;
	/** Plays once, then holds this: news that lasts until read must not keep a row spinning. */
	readonly rest?: Drawn;
}[] = [
	{ look: "idle", label: "Idle", drawn: "idle" },
	{ look: "thinking", label: "Thinking", drawn: "thinking" },
	{ look: "working", label: "Working", drawn: "working" },
	{ look: "waiting", label: "Waiting on you", drawn: ASKING },
	{ look: "failed", label: "Failed", drawn: "blocked", rest: SLUMPED },
	{ look: "said", label: "Said something", drawn: "done", rest: "idle" },
];

const BY_LOOK = Object.fromEntries(LOOKS.map((each) => [each.look, each])) as Record<FaceState, (typeof LOOKS)[number]>;

/**
 * How a look is drawn, glad or not: gladness is the library's happy mood, on any state. No look is glad by itself: a
 * routine's words can be bad news, so `said` is glad only when something else makes it so.
 */
export const lookOf = (look: FaceState | undefined, glad = false): FaceLook => {
	const each = BY_LOOK[look ?? "idle"];
	const mood = glad ? "happy" : "neutral";
	return each.rest === undefined ? { state: each.drawn, mood } : { state: each.drawn, mood, rest: each.rest };
};

/** A look as a still drawing shows it: its rest, when it has one, else its state. */
export const stillOf = (look: FaceLook): { readonly state: Drawn; readonly mood: AvatarMood } => ({
	state: look.rest ?? look.state,
	mood: look.mood,
});

/** A drawn state's name: the library's, or the id of one of banda's own. */
export const drawnName = (drawn: Drawn): string => (typeof drawn === "string" ? drawn : drawn.id);

/** A face moves while it does anything, or is glad; at rest, idle and not glad, it is a still drawing. */
export const moves = (look: FaceLook): boolean => look.state !== "idle" || look.mood === "happy";

const atWork = (state: FaceState | undefined) => state === "working" || state === "thinking";

/** A face's words for assistive technology: its name, then only what the owner must know. */
export function faceLabel(name: string, state: FaceState, waiting: boolean, paused: boolean): string {
	return [
		name,
		atWork(state) ? "working" : "",
		waiting || state === "waiting" ? "waiting on you" : "",
		state === "failed" ? "failed" : "",
		state === "said" ? "said something new" : "",
		paused ? "routines paused" : "",
	]
		.filter(Boolean)
		.join(", ");
}

type Member = { readonly name: string; readonly state?: FaceState | undefined; readonly paused?: boolean | undefined };

/** A group's faces in the order its stack draws them: a working member always first, so always visible. */
export const stackOrder = <T extends Member>(faces: readonly T[]): T[] =>
	[...faces].sort((a, b) => Number(atWork(b.state)) - Number(atWork(a.state)));

/** A group's stack in words: its members, who works, whether it waits on the owner, whose routines are paused. */
export function stackLabel(name: string, faces: readonly Member[], awaiting: boolean): string {
	const working = faces.filter((who) => atWork(who.state));
	const waiting = awaiting || faces.some((who) => who.state === "waiting");
	const paused = faces.filter((who) => who.paused);
	return `${name}: ${faces.map((who) => who.name).join(", ")}${working.length ? `; ${working.map((who) => who.name).join(" and ")} working` : ""}${waiting ? "; waiting on you" : ""}${paused.length ? `; ${paused.map((who) => who.name).join(" and ")} routines paused` : ""}`;
}

/**
 * What a row's face says: whether its agent works, and whether something of its waits on the owner. An agent at work
 * with an ask open, or a change of its own waiting to be allowed, keeps working; the row's words say the ask.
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

/** What a pinned tile shows at its face's foot: the unread count, else nothing; its face itself says it waits. */
export function tileMark(row: Pick<RowView, "unread">): "unread" | undefined {
	return (row.unread ?? 0) > 0 ? "unread" : undefined;
}
