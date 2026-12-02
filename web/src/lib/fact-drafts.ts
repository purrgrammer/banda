/**
 * The owner's drafts of memory facts while they edit them: kept by fact, through a save that fails or a fact that
 * changes or goes under them, and cleared only when its save succeeded. Pure: no DOM, so it is unit-tested.
 */

export type FactDrafts = { readonly [fact: string]: string };

export type FactDraftAction =
	| { readonly type: "typed"; readonly fact: string; readonly text: string }
	| { readonly type: "saved"; readonly fact: string };

export function factDrafts(drafts: FactDrafts, action: FactDraftAction): FactDrafts {
	if (action.type === "typed") return { ...drafts, [action.fact]: action.text };
	const { [action.fact]: _saved, ...rest } = drafts;
	return rest;
}

/** What a fact's field holds: the owner's draft, else the fact as stored. */
export const draftOf = (drafts: FactDrafts, fact: { readonly id: string; readonly text: string }): string =>
	drafts[fact.id] ?? fact.text;

/** The text a save sends, trimmed; none when it would empty the fact. */
export function savedText(
	drafts: FactDrafts,
	fact: { readonly id: string; readonly text: string },
): string | undefined {
	const text = draftOf(drafts, fact).trim();
	return text === "" ? undefined : text;
}
