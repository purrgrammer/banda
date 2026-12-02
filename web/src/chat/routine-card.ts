/**
 * A routine's card in words, and the owner's edit of it: who asks and whom it runs as, each, and what allowing it sends.
 * What the owner allows is what runs, so the card never names the asking agent as the one it wakes when another's folder
 * holds it, and an edit that would not run is refused on the card. Pure: no DOM.
 */
import { parseSchedule } from "../../../src/core/schedule.ts";

export type RoutineCardInput = {
	readonly agent: string;
	readonly runsAs?: string | undefined;
	readonly shared?: boolean | undefined;
	readonly twin?: "own" | "shared" | undefined;
	readonly kind: "new" | "changed" | "removed" | "moved";
	readonly was?: string | undefined;
	readonly ask: string;
	readonly schedule?: string | undefined;
	readonly zone?: string | undefined;
};

/** The owner's edit of a proposed routine, made before allowing it: one schedule line, what it does each run. */
export type RoutineEdit = { readonly when?: string; readonly ask?: string };

const VERBS = {
	new: ["set up a routine", "set it up", "Set it up"],
	changed: ["change a routine", "change it", "Change it"],
	removed: ["stop a routine", "stop it", "Stop it"],
	moved: ["move a routine", "move it", "Move it"],
} as const;

export type RoutineCard = {
	readonly asks: string;
	/** What did not happen, should the answer fail: "set it up". */
	readonly did: string;
	readonly verb: string;
	readonly scope: string;
	readonly moved: string | undefined;
	readonly twin: string | undefined;
	readonly does: string;
};

export function routineCard(routine: RoutineCardInput): RoutineCard {
	const { kind } = routine;
	const runsAs = routine.runsAs ?? routine.agent;
	const elsewhere = runsAs !== routine.agent;
	const [asks, did, verb] = VERBS[kind];
	return {
		asks: asks + (elsewhere ? ` for ${runsAs}` : ""),
		did,
		verb,
		scope: routine.shared === true ? `Shared routine · runs as ${runsAs}` : `${runsAs}'s own routine`,
		moved:
			kind !== "moved" || routine.was === undefined
				? undefined
				: `It is ${routine.was}, moved: allowed, it keeps its runs and its history.`,
		twin:
			routine.twin === undefined || kind === "removed"
				? undefined
				: routine.twin === "shared"
					? `A shared routine of this name also runs as ${runsAs}: both will run.`
					: `${runsAs}'s own routine of this name also runs: both will run.`,
		does:
			kind === "removed"
				? "It stops waking; what it said stays in the chat."
				: elsewhere
					? `It wakes ${runsAs} on its own, with ${runsAs}'s instructions and access; what it finds lands in ${runsAs}'s chat, not here.`
					: `It wakes ${runsAs} on its own; what it finds lands here, and it stays quiet when nothing does.`,
	};
}

/**
 * Whether the owner may edit the card's words: an open card they can allow. A removal has nothing to edit, and a move
 * allows the agent's file as it is (an edit of it is a change to allow once it moved).
 */
export const routineEditable = (
	kind: RoutineCardInput["kind"],
	settled: string | undefined,
	canAllow: boolean,
): boolean => settled === undefined && canAllow && kind !== "removed" && kind !== "moved";

/**
 * The owner's edit of `routine`, from what the card's fields hold: the edit allowing it sends (undefined when nothing
 * changed), and why it cannot be allowed as it stands.
 */
export function routineEdit(
	routine: RoutineCardInput,
	when: string,
	ask: string,
	hint: string,
): {
	readonly parsed: ReturnType<typeof parseSchedule> | undefined;
	readonly badWhen: string | undefined;
	readonly badAsk: string | undefined;
	readonly edit: RoutineEdit | undefined;
} {
	const parsed = when === routine.schedule ? undefined : parseSchedule(when, routine.zone);
	const whenEdited = routine.schedule !== undefined && when !== routine.schedule;
	const edit: RoutineEdit = { ...(whenEdited ? { when } : {}), ...(ask === routine.ask ? {} : { ask }) };
	return {
		parsed,
		badWhen: whenEdited && parsed === undefined ? `Not a schedule: ${hint}.` : undefined,
		badAsk: ask !== routine.ask && ask.trim() === "" ? "Say what it does each run." : undefined,
		edit: Object.keys(edit).length === 0 ? undefined : edit,
	};
}

/** A routine as the daemon lists it, for its card's scope: the agent its folder (or, shared, its record) names. */
export type RoutineRecord = {
	readonly agent?: string | undefined;
	readonly shared?: boolean | undefined;
	readonly twins?: readonly unknown[] | undefined;
};

/**
 * Whom a routine's card says it runs as, and whether it is shared or has a twin: from the routine's record, never from
 * the chat the card is drawn in, whose agent need not be the one the routine runs as. `nameOf` names an agent by id.
 */
export function routineScope(
	routine: RoutineRecord | undefined,
	nameOf: (id: string) => string,
): Pick<RoutineCardInput, "runsAs" | "shared" | "twin"> {
	return {
		...(routine?.agent === undefined ? {} : { runsAs: nameOf(routine.agent) }),
		shared: routine?.shared === true,
		...(routine?.twins?.length ? { twin: routine.shared === true ? ("own" as const) : ("shared" as const) } : {}),
	};
}
