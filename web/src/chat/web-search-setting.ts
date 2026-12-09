/**
 * What Settings says of where the band's web searches go (`WebSearchView`): the engine chosen, the line under the
 * choice saying who sees the searches, and the search provider still to connect. Pure: the component draws it.
 */
import type { WebSearchView } from "../lib/api.ts";

export type SearchSetting = {
	/** The option shown as chosen: the engine in effect, whatever the owner once chose. */
	readonly value: string;
	readonly options: WebSearchView["options"];
	/** Who sees the searches, said under the choice; and when a chosen provider lost its key, that first. */
	readonly seen: string;
	/** A choice that fell back, to say as a warning rather than as the way things are. */
	readonly fellBack: boolean;
	/** The search providers to connect before they can be chosen. */
	readonly connect: NonNullable<WebSearchView["connect"]>;
};

export function searchSetting(view: WebSearchView): SearchSetting {
	const inEffect = view.options.find((option) => option.id === view.provider) ?? view.options[0];
	const name = inEffect?.name ?? "DuckDuckGo";
	return {
		value: inEffect?.id ?? view.provider,
		options: view.options,
		seen:
			view.lapsed === undefined
				? `Your searches are seen by ${name}.`
				: `${view.lapsed} has no key now, so your searches are seen by ${name}.`,
		fellBack: view.lapsed !== undefined,
		connect: view.connect ?? [],
	};
}

/**
 * What a pick shows while the daemon takes it: the pick at once, and what the daemon holds again if it refused. A
 * view that came back is the truth, whatever was picked.
 */
export function shownChoice(setting: SearchSetting, picked: string | undefined): string {
	return picked !== undefined && setting.options.some((option) => option.id === picked) ? picked : setting.value;
}
