/**
 * The scope an approval card offers to tick, as state of the ask it was ticked for: a tick is that ask's alone, so a
 * card drawn in the same place for another ask (the feed reuses places) reads unticked, whatever it held before. Pure:
 * no DOM, so it is unit-tested.
 */

/** Which ask the tick belongs to (the wait that answers it), and whether it is ticked. */
export type ScopeTick = { readonly ask: string | undefined; readonly ticked: boolean };

export type ScopeTickAction = { readonly type: "tick"; readonly ask: string | undefined; readonly on: boolean };

export const unticked = (ask: string | undefined): ScopeTick => ({ ask, ticked: false });

/** The owner ticks or unticks the scope of `ask`: a tick of another ask than the one held starts afresh from it. */
export function scopeTick(_state: ScopeTick, action: ScopeTickAction): ScopeTick {
	return { ask: action.ask, ticked: action.on };
}

/** Whether the scope of `ask` is ticked: only a tick made for this very ask counts. */
export const tickedFor = (state: ScopeTick, ask: string | undefined): boolean => state.ask === ask && state.ticked;
