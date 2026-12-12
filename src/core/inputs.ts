/**
 * The kinds of entry an input places in a conversation: what banda submits for a model to answer (an inbound message,
 * a wake, a nudge, another agent's message, a harness's end, a release, a group's input), each of which starts a run.
 * A kind is named here where it is defined, and only a named kind is an `InputKind`, which every place that submits an
 * input asks for: a kind named nowhere does not compile, so nothing runs at it. An entry of a named kind that the
 * model reads as the user's was placed by a submission, whoever submitted it and whatever the feed draws it as, and a
 * run's stats end at the next one (`run-stats.ts`).
 */
declare const named: unique symbol;

/** A kind `inputKind` named: the only kind an input may be submitted under. */
export type InputKind = string & { readonly [named]: true };

const KINDS = new Set<string>();

/** Name `kind` as one an input places; gives it back as the constant its module exports. */
export function inputKind<K extends string>(kind: K): K & InputKind {
	KINDS.add(kind);
	return kind as K & InputKind;
}

/** Whether `kind` was named: what the stats read an entry's kind against. */
export const isInputKind = (kind: string): boolean => KINDS.has(kind);

/**
 * The request id an input the daemon itself submits goes under in its chat (pi-durable's deduplication key): its kind
 * and the key its submitter gave it, so whoever gave the key finds the submission again.
 */
export const internalRequest = (kind: InputKind, key: string): string => `${kind}:${key}`;

/** A message that came in through a gateway. */
export const INBOUND = inputKind("banda.inbound");

/**
 * The lead's greeting (`greeting.ts`): nobody's input, placed once per try. Named here, beside `INBOUND`, because the
 * Turn's end reads it (`turn.ts`), which the greeting's own module builds on.
 */
export const GREETING = inputKind("banda.greeting");
