/**
 * The kinds of entry an input places in a conversation: what banda submits for a model to answer (an inbound message,
 * a wake, a nudge, another agent's message, a harness's end, a release, a group's input), each of which starts a run.
 * A kind is named here where it is defined, and every place that submits an input checks its kind is one
 * (`inputKindOf`), so an entry of one of these kinds that the model reads as the user's was placed by a submission,
 * whoever submitted it and whatever the feed draws it as. A run's stats end at the next one (`run-stats.ts`).
 */
const KINDS = new Set<string>();

/** Name `kind` as one an input places; gives it back, to be the constant its module exports. */
export function inputKind<K extends string>(kind: K): K {
	KINDS.add(kind);
	return kind;
}

export const isInputKind = (kind: string): boolean => KINDS.has(kind);

/** `kind`, for an input about to be submitted; throws on one never named, as its runs' stats would not end at it. */
export function inputKindOf(kind: string): string {
	if (!KINDS.has(kind)) throw new Error(`${kind} is not an input's kind: name it with inputKind where it is defined`);
	return kind;
}

/** A message that came in through a gateway. */
export const INBOUND = inputKind("banda.inbound");
