/** The chat's shared shapes, with no imports, so pure code and the tests can name them. */

/**
 * What an agent's face says it does, in banda's words: at work, thinking (on the working line alone, beside its words),
 * waiting on the owner, its newest turn failed, a routine's run said something unread, or none of these. Whether it is
 * glad is apart: any look can be. face-words.ts says how each is drawn.
 */
export type FaceState = "idle" | "thinking" | "working" | "waiting" | "failed" | "said";

export type Who = {
	readonly face: import("../../../src/core/avatar-face.ts").AvatarFace;
	readonly name: string;
	readonly id?: string;
};

export type RowView = {
	readonly id: string;
	readonly name: string;
	/** One face for an agent; two or more for a group. */
	readonly faces: readonly (Who & { readonly state?: FaceState | undefined })[];
	readonly excerpt: string;
	/** Who said the excerpt: "You" when the owner did; in a group, the agent's name. */
	readonly by?: string | undefined;
	readonly time: string;
	readonly unread?: number | undefined;
	/** An ask open in this chat, in a few words: it replaces the excerpt. */
	readonly ask?: string | undefined;
	readonly state?: FaceState | undefined;
	readonly paused?: boolean | undefined;
};
