/**
 * An agent's proposal's text, as its card holds it: the agent's description and instructions, which the owner may edit
 * before accepting; what is accepted is the owner's text. Pure: no DOM, so it is unit-tested.
 */
import type { ProposalEdits, ProposalText } from "../../../src/core/proposals.ts";
import type { ProposalView } from "../../../src/server/proposals.ts";

export type Proposed = { readonly [field in ProposalText]?: string };

/** The proposed text of `proposal` the owner may edit: an agent's description and instructions, where it proposes them. */
export function proposedText(proposal: ProposalView): Proposed {
	if (proposal.kind === "group") return {};
	return {
		...(proposal.description === undefined ? {} : { description: proposal.description }),
		...(proposal.instructions === undefined ? {} : { instructions: proposal.instructions }),
	};
}

/**
 * The card's text from the proposal, the owner's typing and the review's state: what each field shows (the owner's
 * edit while pending, what was accepted after, else the agent's), what accepting sends (only what the owner changed),
 * why a change cannot be accepted, and whether what shows differs from the agent's.
 */
export function proposalText(
	proposed: Proposed,
	typed: Proposed,
	state: ProposalView["state"],
	edited: ProposalEdits | undefined,
): {
	readonly shown: (field: ProposalText) => string;
	readonly changes: ProposalEdits;
	readonly invalid: { readonly [field in ProposalText]: string | undefined };
	readonly blocked: boolean;
	readonly editedAny: boolean;
} {
	const pending = state === "pending";
	const shown = (field: ProposalText) =>
		(pending ? typed[field] : state === "accepted" ? (edited?.[field] ?? typed[field]) : undefined) ??
		proposed[field] ??
		"";
	const fields = Object.keys(proposed) as ProposalText[];
	const changes = Object.fromEntries(
		fields.flatMap((field) =>
			typed[field] !== undefined && typed[field] !== proposed[field] ? [[field, typed[field]]] : [],
		),
	) as ProposalEdits;
	const invalid = {
		description:
			shown("description").trim() === "" || /[\r\n]/.test(shown("description"))
				? "One line, not empty."
				: shown("description").length > 240
					? "At most 240 characters."
					: undefined,
		instructions: shown("instructions").trim() === "" ? "Some instructions, not empty." : undefined,
	};
	return {
		shown,
		changes,
		invalid,
		blocked: pending && (Object.keys(changes) as ProposalText[]).some((field) => invalid[field] !== undefined),
		editedAny: fields.some((name) => shown(name) !== proposed[name]),
	};
}

/** What declining says: an update keeps the agent as it is; a new agent or group is cancelled. */
export const declineWords = (kind: ProposalView["kind"]): string =>
	kind === "agentChange" ? "Keep current" : "Cancel";
