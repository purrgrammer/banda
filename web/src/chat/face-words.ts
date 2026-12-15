/**
 * What an agent's face says, and what a row or a pinned tile says of it: what it does (its look, in banda's words),
 * whether it is glad, and what waits on the owner (the ask's chip and the words), told apart so neither hides the
 * other. Pure: no DOM.
 */
import type { AvatarMood } from "open-bot-avatar";
import { ASKING, DOZING, type Drawn, FAILED, NOD, QUESTION, SLUMPED } from "../avatar/states.ts";
import type { FaceState, RowView, Seen } from "./types.ts";

/**
 * What a face is drawn as: the library's state and mood, and, for a look that should not keep moving, the state it
 * settles into once its beat has played. Only this module names them.
 */
export type FaceLook = { readonly state: Drawn; readonly mood: AvatarMood; readonly rest?: Drawn };

/**
 * banda's looks, each drawn as one of the library's states or of banda's own. The one place the two vocabularies meet:
 * a surface asks for a look by banda's name, and a change of how a look is drawn is a change here.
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
	{ look: "question", label: "Asks you", drawn: QUESTION, rest: ASKING },
	{ look: "failed", label: "Failed", drawn: FAILED, rest: SLUMPED },
	{ look: "said", label: "Said something", drawn: "done", rest: "idle" },
	{ look: "dozing", label: "Routines paused", drawn: DOZING },
];

const BY_LOOK = Object.fromEntries(LOOKS.map((each) => [each.look, each])) as Record<FaceState, (typeof LOOKS)[number]>;

/** Glad or not; `nod`: glad, after a yes of the owner's, nodding once before the look it has. */
export type Glad = boolean | "nod";

/**
 * How a look is drawn, glad or not: gladness is the library's happy mood, on any state. No look is glad by itself: a
 * routine's words can be bad news, so `said` is glad only when something else makes it so.
 */
export const lookOf = (look: FaceState | undefined, glad: Glad = false): FaceLook => {
	const each = BY_LOOK[look ?? "idle"];
	if (glad === "nod") return { state: NOD, mood: "happy", rest: each.rest ?? each.drawn };
	const mood = glad ? "happy" : "neutral";
	return each.rest === undefined ? { state: each.drawn, mood } : { state: each.drawn, mood, rest: each.rest };
};

/** An agent's look: what it does; with its routines paused and nothing going, it dozes. */
export const seenLook = (who: Pick<Seen, "state" | "paused">, glad: Glad = false): FaceLook =>
	lookOf(who.paused === true && (who.state ?? "idle") === "idle" ? "dozing" : who.state, glad);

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
const asks = (state: FaceState | undefined) => state === "waiting" || state === "question";

/** A face's words for assistive technology: its name, then only what the owner must know. */
export function faceLabel(name: string, state: FaceState, waiting: boolean, paused: boolean): string {
	return [
		name,
		atWork(state) ? "working" : "",
		waiting || asks(state) ? "waiting on you" : "",
		state === "failed" ? "failed" : "",
		state === "said" ? "said something new" : "",
		paused ? "routines paused" : "",
	]
		.filter(Boolean)
		.join(", ");
}

type Member = Pick<Seen, "name" | "state" | "paused">;

/** A group's faces in the order its stack draws them: a working member always first, so always visible. */
export const stackOrder = <T extends Member>(faces: readonly T[]): T[] =>
	[...faces].sort((a, b) => Number(atWork(b.state)) - Number(atWork(a.state)));

/** A group's stack in words: its members, who works, whether it waits on the owner, whose routines are paused. */
export function stackLabel(name: string, faces: readonly Member[], awaiting: boolean): string {
	const working = faces.filter((who) => atWork(who.state));
	const waiting = awaiting || faces.some((who) => asks(who.state));
	const paused = faces.filter((who) => who.paused);
	const failed = faces.filter((who) => who.state === "failed");
	return `${name}: ${faces.map((who) => who.name).join(", ")}${working.length ? `; ${working.map((who) => who.name).join(" and ")} working` : ""}${waiting ? "; waiting on you" : ""}${failed.length ? `; ${failed.map((who) => who.name).join(" and ")} failed` : ""}${paused.length ? `; ${paused.map((who) => who.name).join(" and ")} routines paused` : ""}`;
}

/**
 * What a row's face says: whether its agent works, and whether something of its waits on the owner. An agent at work
 * with an ask open, or a change of its own waiting to be allowed, keeps working, and its row carries the ask's chip.
 */
export function faceOf(row: Pick<RowView, "ask" | "state">): { readonly state: FaceState; readonly waiting: boolean } {
	const waiting = row.ask !== undefined || asks(row.state);
	const state =
		row.state === "working"
			? "working"
			: waiting
				? row.state === "question"
					? "question"
					: "waiting"
				: (row.state ?? "idle");
	return { state, waiting };
}

/**
 * A row's faces as they are drawn, wherever the chat shows: its row, its tile, its header and its panel. The one place a
 * face's look is decided, so no two of them say different things of one agent at once.
 */
export const facesOf = <T extends Seen>(
	row: Pick<RowView, "id" | "ask" | "state" | "paused"> & { readonly faces: readonly T[] },
): readonly T[] =>
	row.faces.length !== 1
		? row.faces
		: row.faces.map((who) => ({
				...who,
				state: faceOf({ ask: row.ask, state: who.state ?? row.state }).state,
				paused: who.paused ?? row.paused ?? false,
				place: who.place ?? row.id,
			}));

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
