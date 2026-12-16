/**
 * What a read of the daemon came to, as a component draws it: "reading", "failed" or "read", each a state of its own,
 * so an empty list is never mistaken for one not read yet, nor a failure for either. Asked again, what was read stays
 * shown. Pure: no DOM, so it is unit-tested; `useRead` (use-read.ts) binds it to React.
 */

export type Read<T> =
	/** Not read yet, nor failed. */
	| { readonly state: "reading" }
	/** Never read: the last try failed. */
	| { readonly state: "failed"; readonly error: Error }
	/** Read; `reading` while it is read again, `error` when reading it again failed, `value` the last one read. */
	| { readonly state: "read"; readonly value: T; readonly reading: boolean; readonly error?: Error };

/** How a value follows the one shown; undefined when nothing was read. */
export type Next<T> = (was: T | undefined) => T;

/** A read and what it is of: what was read for one key says nothing of another. */
export type Held<T> = { readonly key: string | undefined; readonly read: Read<T> };

/** Asked `quiet`, by no one's hand (a poll), what is shown stays until the answer, a failure included. */
export type ReadEvent<T> = { readonly key: string } & (
	| { readonly type: "asked"; readonly quiet?: boolean }
	| { readonly type: "answered"; readonly next: Next<T> }
	| { readonly type: "refused"; readonly error: unknown }
	/** The value changed by other than a read: the answer to the owner's change, an earlier page. */
	| { readonly type: "put"; readonly next: Next<T> }
);

const READING = { state: "reading" } as const;

export const NOT_READ: Held<never> = { key: undefined, read: READING };

const readSoFar = <T>(read: Read<T>): T | undefined => (read.state === "read" ? read.value : undefined);

export function readState<T>(held: Held<T>, event: ReadEvent<T>): Held<T> {
	const { key } = event;
	if (event.type === "asked") {
		if (event.quiet === true && held.key === key) return held;
		return {
			key,
			read:
				held.key === key && held.read.state === "read"
					? { state: "read", value: held.read.value, reading: true }
					: READING,
		};
	}
	// what is held is of another key by now: this says nothing of it
	if (held.key !== key) return held;
	const { read } = held;
	switch (event.type) {
		case "answered":
			return { key, read: { state: "read", value: event.next(readSoFar(read)), reading: false } };
		case "put":
			return {
				key,
				read: {
					state: "read",
					value: event.next(readSoFar(read)),
					// a read under way still lands after it
					reading: read.state === "reading" || (read.state === "read" && read.reading),
				},
			};
		case "refused": {
			const error = event.error instanceof Error ? event.error : new Error(String(event.error));
			return {
				key,
				read:
					read.state === "read"
						? { state: "read", value: read.value, reading: false, error }
						: { state: "failed", error },
			};
		}
	}
}

/**
 * What to draw for `key`: what is held, when it is of that key. With no key nothing is asked for, and what was read
 * stays (a sheet keeps its words while it closes).
 */
export const readOf = <T>(held: Held<T>, key: string | undefined): Read<T> =>
	key === undefined || held.key === key ? held.read : READING;

/**
 * Ask once, telling how it goes; the function returned lets it go: an answer after that is told to nobody, and `signal`
 * says so to a read that waits first.
 */
export function ask<T>(
	key: string,
	read: (signal: AbortSignal) => Promise<T>,
	tell: (event: ReadEvent<T>) => void,
	take: (was: T | undefined, next: T) => T = (_was, next) => next,
): () => void {
	const left = new AbortController();
	const say = (event: ReadEvent<T>) => {
		if (!left.signal.aborted) tell(event);
	};
	say({ type: "asked", key });
	read(left.signal).then(
		(value) => say({ type: "answered", key, next: (was) => take(was, value) }),
		(error: unknown) => say({ type: "refused", key, error }),
	);
	return () => left.abort();
}

/** Wait `ms`, for a read of what the owner is still typing; let go meanwhile, it never goes on. */
export const pause = (ms: number, signal: AbortSignal): Promise<void> =>
	new Promise((resolve) => {
		const timer = setTimeout(resolve, ms);
		signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
	});
