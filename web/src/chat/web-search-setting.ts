/**
 * What Settings says of where the band's web searches go (`WebSearchView`): the engine chosen, the line under the
 * choice saying who sees the searches, and the search provider still to connect. Pure: the component draws it.
 */
import type { WebSearchView } from "../lib/api.ts";

export type SearchSetting = {
	/** The option shown as chosen: the engine in effect, whatever the owner once chose; none ("") when it is not known. */
	readonly value: string;
	readonly options: WebSearchView["options"];
	/**
	 * Who sees the searches, said under the choice; and when a chosen provider lost its key, or its key was rejected,
	 * that first.
	 */
	readonly seen: string;
	/** A choice that fell back, or searches that fail, to say as a warning rather than as the way things are. */
	readonly fellBack: boolean;
	/** The search providers to connect before they can be chosen. */
	readonly connect: NonNullable<WebSearchView["connect"]>;
	/**
	 * The provider in effect whose key it rejected: searches still go to it, and fail, until the owner gives it a new
	 * key or chooses DuckDuckGo. Banda never makes that choice for them.
	 */
	readonly keyRefused?: { readonly id: string; readonly name: string };
};

export function searchSetting(view: WebSearchView): SearchSetting {
	// what the owner chose is not known: no engine is shown as chosen, and the line says why searches fail
	if (view.settingUnreadable === true)
		return {
			value: "",
			options: view.options,
			seen: "banda could not read your settings (config.json), so your searches fail until it can.",
			fellBack: true,
			connect: view.connect ?? [],
		};
	const inEffect = view.options.find((option) => option.id === view.provider) ?? view.options[0];
	const name = inEffect?.name ?? "DuckDuckGo";
	const keyRefused =
		view.keyRefused === undefined || inEffect === undefined ? undefined : { id: inEffect.id, name: view.keyRefused };
	return {
		value: inEffect?.id ?? view.provider,
		options: view.options,
		seen:
			view.keyUnreadable !== undefined
				? `banda could not read ${view.keyUnreadable}'s key, so your searches fail until it can. They go nowhere else.`
				: keyRefused !== undefined
					? `${keyRefused.name} rejected the key, so your searches fail. Give it a new key, or search with DuckDuckGo.`
					: view.lapsed === undefined
						? `Your searches are seen by ${name}.`
						: `${view.lapsed} has no key now, so your searches are seen by ${name}.`,
		fellBack: view.lapsed !== undefined || keyRefused !== undefined || view.keyUnreadable !== undefined,
		connect: view.connect ?? [],
		...(keyRefused === undefined ? {} : { keyRefused }),
	};
}

/**
 * What a pick shows while the daemon takes it: the pick at once, and what the daemon holds again if it refused. A
 * view that came back is the truth, whatever was picked.
 */
export function shownChoice(setting: SearchSetting, picked: string | undefined): string {
	return picked !== undefined && setting.options.some((option) => option.id === picked) ? picked : setting.value;
}
