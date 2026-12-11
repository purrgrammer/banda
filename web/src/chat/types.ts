/** The chat's shared shapes, with no imports, so pure code and the tests can name them. */

/** What an agent's face says around it: at work, waiting on the owner, glad of an answer just given, or none of these. */
export type FaceState = "idle" | "working" | "waiting" | "happy";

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
