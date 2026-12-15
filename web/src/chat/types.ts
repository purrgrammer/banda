/** The chat's shared shapes, with no imports, so pure code and the tests can name them. */

/**
 * What an agent's face says it does, in banda's words: at work, thinking (on the working line alone, beside its words),
 * waiting on the owner (a permission, or a question), its newest turn failed, a routine's run said something unread, or none of these. Whether it is
 * glad is apart: any look can be. face-words.ts says how each is drawn.
 */
export type FaceState = "idle" | "thinking" | "working" | "waiting" | "question" | "failed" | "said" | "dozing";

export type Who = {
	readonly face: import("../../../src/core/avatar-face.ts").AvatarFace;
	readonly name: string;
	readonly id?: string;
};

/** An agent as its face shows it now: who it is, what it does, and whether its routines are paused. */
export type Seen = Who & {
	readonly state?: FaceState | undefined;
	readonly paused?: boolean | undefined;
	/** The chat it is seen in: its news there plays once, over every face of it. */
	readonly place?: string | undefined;
};

export type RowView = {
	readonly id: string;
	readonly name: string;
	/** One face for an agent; two or more for a group. */
	readonly faces: readonly Seen[];
	readonly excerpt: string;
	/** Who said the excerpt: "You" when the owner did; in a group, the agent's name. */
	readonly by?: string | undefined;
	readonly time: string;
	/** Messages not seen yet; a reaction is never one. */
	readonly unread?: number | undefined;
	/** Reactions to the owner's messages not seen yet. */
	readonly reactions?: number | undefined;
	/** An ask open in this chat, in a few words: it replaces the excerpt. */
	readonly ask?: string | undefined;
	/** How many asks wait on the owner here, when `ask` (the first's words) is open; one when absent. */
	readonly asks?: number | undefined;
	readonly state?: FaceState | undefined;
	readonly paused?: boolean | undefined;
};
