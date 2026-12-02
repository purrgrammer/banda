/**
 * What an approval card lets the owner do, and what it sends the daemon: decided from the ask and the owner's own
 * input alone, never from the page. Pure: no DOM, so it is unit-tested.
 */
import type { Approving, Ask, OfferedScope } from "../../../src/server/api.ts";
import { scopeOf, scopesOf } from "../lib/permissions.ts";

type Approval = Extract<Ask, { type: "approval" }>;

export type DraftCard = {
	/** The effect started before a restart and may have partly run: approving runs the original bytes again. */
	readonly interrupted: boolean;
	/** Nothing on the card is the owner's to change: answered already, or a run again of what was drafted. */
	readonly readOnly: boolean;
	/** The daemon's verb, where the effect has one of its own; never a word of the label, which may be a tool's name. */
	readonly verb: string;
	readonly declineLabel: string | undefined;
	/** The one scope the card offers to tick, as the daemon offered it first; none on the floor or for a run again. */
	readonly scope: OfferedScope | undefined;
};

/** The card for `ask`, open when `wait` names the wait that answers it. */
export function draftCard(ask: Approval, wait: string | undefined): DraftCard {
	const interrupted = ask.interrupted === true;
	return {
		interrupted,
		readOnly: wait === undefined || interrupted,
		verb: interrupted ? "Retry" : (ask.verb ?? "Allow"),
		declineLabel: interrupted ? "Skip" : undefined,
		scope: !interrupted && ask.floor === undefined ? scopesOf(ask)[0] : undefined,
	};
}

/**
 * What approving sends: the owner's edits, and a permission only when they ticked the offered scope. A run again sends
 * nothing of the owner's: it runs exactly what was drafted.
 */
export function approvalAnswer(
	card: DraftCard,
	edits: { readonly [arg: string]: string },
	scoped: boolean,
	now = Date.now(),
): Approving {
	if (card.interrupted) return {};
	return { edits, ...(scoped && card.scope !== undefined ? { permission: scopeOf(card.scope.scope, now) } : {}) };
}

/**
 * A text argument as the card shows it: the owner's edit while the card is open, what ran once it is not; `original` is
 * what the agent drafted, which an edit is said against.
 */
export function fieldValue(
	args: { readonly [arg: string]: unknown },
	edits: { readonly [arg: string]: string },
	drafted: { readonly [arg: string]: unknown } | undefined,
	name: string,
	readOnly: boolean,
): { readonly value: string; readonly original: string } {
	const given = String(args[name]);
	const original = typeof drafted?.[name] === "string" ? (drafted[name] as string) : given;
	return { value: readOnly ? given : (edits[name] ?? given), original };
}

/** The Calendar changes a draft may be, by the tool's own name. */
export const CALENDAR_DRAFT = /^calendar__(create_event|update_event|respond_to_event|delete_event)$/;

const text = (value: unknown) => (typeof value === "string" ? value : undefined);

/** A new event's heading as the owner edits it, naming it as the daemon's words do; its When is a line beneath. */
export function eventDraftWhat(
	args: { readonly [arg: string]: unknown },
	edits: { readonly [arg: string]: string },
): string {
	const title = (edits.title ?? text(args.title) ?? "").trim();
	return title === "" ? "Create an event" : `Create “${title}”`;
}

/**
 * What the card says the approval does, its heading: an email names its recipient and a new event its title, each as
 * the owner edited it, so the heading says what Allow sends; any other is the daemon's label. A run again says the
 * label: it runs what was drafted, never an edit.
 */
export function draftWhat(ask: Approval, edits: { readonly [arg: string]: string }, label: string): string {
	if (ask.interrupted === true) return label;
	if (ask.tool === "gmail__send_message")
		return `Send email to ${edits.to ?? (typeof ask.args.to === "string" ? ask.args.to : "the chosen recipient")}`;
	if (CALENDAR_DRAFT.test(ask.tool) && ask.tool.endsWith("__create_event")) return eventDraftWhat(ask.args, edits);
	return label;
}
