/**
 * A watch's card in words: who asks and whom it wakes, each. What the owner allows is what runs, so the card never names
 * the asking agent as the one it wakes when another's folder, or a shared watch's record, says otherwise. Pure: no DOM.
 */
export type WatchCardInput = {
	readonly agent: string;
	readonly runsAs?: string | undefined;
	readonly shared?: boolean | undefined;
	readonly twin?: boolean | undefined;
	readonly kind: "new" | "changed" | "removed";
};

export type WatchCard = {
	/** "Curro asks to …", the asking agent's part. */
	readonly asks: string;
	readonly scope: string;
	/** Another watch of the same agent follows this too: said, since each wakes. */
	readonly twin: string | undefined;
	/** What allowing it does, the agent it wakes named. */
	readonly does: string;
	readonly allow: string;
	readonly keep: string;
};

export function watchCard(watch: WatchCardInput): WatchCard {
	const { kind } = watch;
	const runsAs = watch.runsAs ?? watch.agent;
	const elsewhere = runsAs !== watch.agent;
	return {
		asks:
			(kind === "new" ? "follow" : kind === "changed" ? "change how it follows" : "stop following") +
			(elsewhere ? ` for ${runsAs}` : ""),
		scope: watch.shared === true ? `Shared watch · wakes ${runsAs}` : `${runsAs}'s own watch`,
		twin:
			watch.twin !== true || kind === "removed"
				? undefined
				: `Another watch of ${runsAs}'s follows this too, as the same account: each wakes on its own.`,
		does:
			kind === "removed"
				? "It stops looking; what it saw stays in the chat."
				: `banda reads it on its own and wakes ${runsAs} with what changed${elsewhere ? `, in ${runsAs}'s chat, not here` : ""}; ${runsAs} stays quiet when nothing matters.`,
		allow: kind === "removed" ? "Stop it" : kind === "changed" ? "Change it" : "Follow it",
		keep: kind === "removed" ? "Keep it" : "Don't",
	};
}
