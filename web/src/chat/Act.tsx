/**
 * An answer the owner gives where they gave it (DESIGN.md "Copy": a tap says what it did): while it goes, the button
 * they pressed says so and takes no second press; when the daemon refuses it, one line beside the buttons says what did
 * not happen and the daemon's words for why, and the buttons answer again. The line goes with the next answer, with one
 * that worked, or once what it was said of moves on (`saidOf`). `attempt`'s note is for an action with no place of its
 * own to say it.
 */

import { Loader2Icon } from "lucide-react";
import { useId, useState } from "react";
import { failureWords } from "../lib/attempt.ts";

/** What an answer that did not happen says: what did not happen, and the daemon's words for why. */
export const problemWords = (what: string, error: unknown): string => `Couldn't ${what}. ${failureWords(error)}`;

/** An answer under way (`busy`: which, by what it does), or the last one refused, in words. */
export type Acted = { readonly busy?: string; readonly problem?: string };

/**
 * Give the answer `run` (what it does: `what`), saying how it goes to `set`: under way while its promise is, then
 * nothing when it holds, or the problem when it is refused. A `run` that returns no promise has nothing to wait on.
 */
export function answer(what: string, run: () => unknown, set: (acted: Acted) => void): void {
	set({});
	const result = run();
	if (!(result instanceof Promise)) return;
	set({ busy: what });
	result.then(
		() => set({}),
		(error: unknown) => set({ problem: problemWords(what, error) }),
	);
}

export type Act = Acted & {
	/** The problem line's id, which the buttons are described by while it shows. */
	readonly id: string;
	/**
	 * Answer, unless one is under way. `run` returns the daemon's promise, so nothing can answer without its refusal
	 * being heard: a handler that drops it does not type-check.
	 */
	readonly run: (what: string, run: (() => Promise<unknown>) | undefined) => void;
};

/**
 * Answers given one at a time, saying how each goes to `set`: a press while one is under way (a second press before
 * the first renders as busy) is the same press, and gives nothing.
 */
export function oneAtATime(set: (acted: Acted) => void): Act["run"] {
	let going = false;
	return (what, run) => {
		if (going || run === undefined) return;
		answer(what, run, (next) => {
			going = next.busy !== undefined;
			set(next);
		});
	};
}

/** The problem last drawn and what it was about (`about`) as it first showed; `gone` once that moved on. */
export type Said = { readonly problem?: string | undefined; readonly about: string; readonly gone?: true };

/**
 * The rule of a problem line: it says something of a state (`about`: what the card shows, as the daemon last said),
 * the one shown as the line first rendered. Once that state moves on the line is gone, and stays gone when the state
 * comes round again; only another answer refused shows one.
 */
export function saidOf(was: Said, problem: string | undefined, about: string): Said {
	if (was.problem !== problem) return { problem, about };
	if (problem === undefined || was.gone === true || was.about === about) return was;
	return { ...was, gone: true };
}

/**
 * An answer's state on one card or row, whose problem is of what it shows (`about`: its version, how it stands, a
 * look that could not read) and goes by `saidOf`, with nothing remounted, so the focus stays on the button the owner
 * pressed.
 */
export function useActOn(about: string): Act {
	const [acted, setActed] = useState<Acted>({});
	const [run] = useState(() => oneAtATime(setActed));
	const id = useId();
	const [was, setWas] = useState<Said>({ about });
	const said = saidOf(was, acted.problem, about);
	if (said !== was) setWas(said);
	if (said.gone !== true) return { ...acted, id, run };
	const { problem: _gone, ...rest } = acted;
	return { ...rest, id, run };
}

/** `useActOn` where nothing drawn moves under the answer: its problem is kept until the next. */
export const useAct = (): Act => useActOn("");

/**
 * A button's part in an answer (`what`): it takes no press while one is under way, keeping focus where the owner left
 * it (a disabled button would drop it), and is described by the problem while one shows.
 */
export const answering = (act: Act, what: string) => ({
	"aria-disabled": act.busy === undefined ? undefined : true,
	"aria-busy": act.busy === what ? true : undefined,
	"aria-describedby": act.problem === undefined ? undefined : act.id,
	className: "aria-disabled:opacity-40",
});

/** The pressed button's sign that its answer is under way. */
export function Going({ act, what }: { act: Act; what: string }) {
	// the button's aria-busy says it to a screen reader; the spinner's own "Loading" would only repeat it
	return act.busy === what ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null;
}

/** Why the last answer did not happen, beside the buttons, read out as it appears. */
export function ActProblem({ act }: { act: Act }) {
	return act.problem === undefined ? null : (
		<p id={act.id} role="alert" className="text-meta text-danger" data-act-problem>
			{act.problem}
		</p>
	);
}
