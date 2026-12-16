/**
 * The one way a component reads: what `read` answers for `key`, as `Read` says it (reads.ts), let go when the key
 * changes or the component goes. A read written by hand in an effect does not lint (biome/reads.grit).
 */
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { ask, type Held, type Next, NOT_READ, type Read, type ReadEvent, readOf, readState } from "./reads.ts";

export type Reading<T> = Read<T> & {
	/** Read it again: after a failure, or to refresh, what was read staying shown. */
	readonly again: () => void;
	/** Show `next` in its place: the answer to a change the owner made, an earlier page. */
	readonly put: (next: Next<T>) => void;
};

/**
 * Read `key`, once for each; another key starts over, and none asks nothing. `moved` is read again when it changes,
 * what was read staying shown; `take` says how a later answer joins it (by default it takes its place).
 */
export function useRead<T>(
	key: string | undefined,
	read: (signal: AbortSignal) => Promise<T>,
	{
		moved,
		take,
	}: {
		readonly moved?: string | number | undefined;
		readonly take?: ((was: T | undefined, next: T) => T) | undefined;
	} = {},
): Reading<T> {
	const [held, tell] = useReducer<Held<T>, [ReadEvent<T>]>(readState, NOT_READ);
	const [asked, setAsked] = useState(0);
	const latest = useRef({ read, take });
	latest.current = { read, take };
	// biome-ignore lint/correctness/useExhaustiveDependencies: `moved` and `asked` changing is what asks again
	useEffect(() => {
		if (key === undefined) return;
		return ask(key, latest.current.read, tell, latest.current.take);
	}, [key, moved, asked]);
	const again = useCallback(() => setAsked((n) => n + 1), []);
	const put = useCallback(
		(next: Next<T>) => {
			if (key !== undefined) tell({ type: "put", key, next });
		},
		[key],
	);
	return { ...readOf(held, key), again, put };
}
