/**
 * How an entry is written and read: through its kind's token (pi-durable's `defineEntry`), defined beside the type of
 * its data, so a kind and its data are named together and neither is cast (`biome/entries.grit`). A token trusts what
 * the store holds, as the cast it replaces did: where an earlier release may have stored less, the reader still checks.
 */
import type { JsonValue } from "@earendil-works/chord/json";
import type { Entry } from "@earendil-works/pi-durable";

/**
 * An entry of `entry`'s kind holding `data`, to append or to submit (with `model` beside it when the model reads it).
 * pi-durable's `appendEntry(token, …)` is not used: a submission takes no token, and it would store `kind` after the
 * data, where every release stored it first.
 */
export const entryOf = <D extends JsonValue, K extends string>(
	entry: Entry<D> & { readonly kind: K },
	data: NoInfer<D>,
): { kind: K; data: D } => ({ kind: entry.kind, data });

/** `entry.is` for an entry no conversation holds yet: a task's input, or a submission in the queue. */
export const isDraftOf = <D extends JsonValue, H extends { readonly kind: string; readonly data?: JsonValue }>(
	entry: Entry<D>,
	draft: H | undefined,
): draft is H & { readonly data: D } => draft?.kind === entry.kind;
