/**
 * The kinds of entry an input places in a conversation: what banda submits for a model to answer (an inbound message,
 * a wake, a nudge, another agent's message, a harness's end, a release, a group's input), each of which starts a run.
 * A kind is named here where it is defined, and only a named kind is an `InputKind`, which every place that submits an
 * input asks for: a kind named nowhere does not compile, so nothing runs at it. An entry of a named kind that the
 * model reads as the user's was placed by a submission, whoever submitted it and whatever the feed draws it as, and a
 * run's stats end at the next one (`run-stats.ts`).
 */
import {
	defineEntry,
	type Entry,
	type EntryRecord,
	type JsonObject,
	type TypedEntry,
} from "@earendil-works/pi-durable";
import type { Attachment } from "./blobs.ts";
import type { Origin } from "./gateway.ts";

declare const named: unique symbol;

/** A kind `inputKind` named: the only kind an input may be submitted under. */
export type InputKind = string & { readonly [named]: true };

const KINDS = new Set<string>();

/** Name `kind` as one an input places; gives it back as the constant its module exports. */
export function inputKind<K extends string>(kind: K): K & InputKind {
	KINDS.add(kind);
	return kind as K & InputKind;
}

/** The token of an input's kind: `Entry` whose kind an input may be submitted under. */
export type InputEntry<D extends JsonObject> = Entry<D> & { readonly kind: InputKind };

/** `defineEntry` for a kind `inputKind` named. */
export const defineInput = <D extends JsonObject>(kind: InputKind): InputEntry<D> => ({
	...defineEntry<D>(kind),
	kind,
});

/** Whether `kind` was named: what the stats read an entry's kind against. */
export const isInputKind = (kind: string): boolean => KINDS.has(kind);

/** A message that came in through a gateway. */
export const INBOUND = inputKind("banda.inbound");
export type InboundData = {
	readonly origin: Origin;
	/** The gateway's id for it. */
	readonly message: string;
	/** Where the reply goes when not to `origin`. */
	readonly replyTo?: Origin;
	readonly files?: Attachment[];
	/** What the sender wrote, when the model's text also names its attachments. */
	readonly said?: string;
};
export const InboundEntry = defineInput<InboundData>(INBOUND);

/** Whether `entry` says where it came from, as a message a person wrote does: read from its data, whatever its kind. */
export const hasOrigin = (entry: EntryRecord): entry is TypedEntry<InboundData> => {
	const { data } = entry;
	return typeof data === "object" && data !== null && !Array.isArray(data) && data.origin !== undefined;
};

/**
 * The lead's greeting (`greeting.ts`): nobody's input, placed once per try. Named here, beside `INBOUND`, because the
 * Turn's end reads it (`turn.ts`), which the greeting's own module builds on.
 */
export const GREETING = inputKind("banda.greeting");
export const GreetingEntry = defineInput<{ readonly tries: number }>(GREETING);
