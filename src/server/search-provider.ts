/**
 * Where `web_search` searches (DESIGN.md "The box", Network; docs/web.md): the owner's choice, kept in config.json
 * (`searchSetting`), against the search providers this home connected. The choice is in effect only while its
 * connection holds a key that fits: one that lost its key, or names nothing banda knows, searches with DuckDuckGo,
 * which needs none, and the app says so. One whose key the provider rejected stays the engine (the owner chose where
 * their searches go; banda never sends them elsewhere unasked): the app says so, and the owner gives a new key or
 * chooses another. A setting or a key whose file is there and could not be read is not "nothing chosen" or "no key":
 * searches fail, and the app and the log say banda could not read it. Nothing here is stored: the setting is the
 * file's, the key its connection's, the rejection the daemon's memory.
 */
import { setTimeout as sleep } from "node:timers/promises";
import type { Context } from "@earendil-works/chord/context";
import { duckduckgo } from "../core/duckduckgo.ts";
import { DEFAULT_SEARCH } from "../core/search-names.ts";
import { SETTINGS_UNREADABLE, type SearchChoice, type SearchProvider } from "../core/web-search.ts";
import { keepSearchSetting, SettingUnreadable, searchSetting } from "../home.ts";
import type { WebSearchView } from "./api.ts";
import type { Capabilities, SearchProviderState } from "./capabilities.ts";
import { BadRequest } from "./http.ts";

/**
 * What the owner's `setting` comes to, given how each search provider stands; `undefined` when config.json is there
 * and could not be read, so what they chose is not known.
 */
export function searchView(setting: string | undefined, states: readonly SearchProviderState[]): WebSearchView {
	const chosen = setting === undefined ? undefined : states.find((state) => state.name === setting);
	const connected = states.filter((state) => state.connected);
	const connect = states.filter((state) => !state.connected);
	const options = [
		{ id: DEFAULT_SEARCH, name: duckduckgo.name },
		...connected.map((state) => ({ id: state.name, name: state.service })),
	];
	const toConnect =
		connect.length === 0 ? {} : { connect: connect.map((state) => ({ id: state.name, name: state.service })) };
	// no engine is in effect: none is shown as chosen, DuckDuckGo least of all
	if (setting === undefined) return { provider: "", options, ...toConnect, settingUnreadable: true };
	return {
		provider: chosen?.connected === true ? chosen.name : DEFAULT_SEARCH,
		options,
		...toConnect,
		...(chosen !== undefined && !chosen.connected ? { lapsed: chosen.service } : {}),
		...(chosen?.unreadable !== undefined ? { keyUnreadable: chosen.service } : {}),
		// never a quiet change of engine: searches still go to the one the owner chose, and the app says why they fail
		...(chosen?.connected === true && chosen.unreadable === undefined && chosen.keyRefused
			? { keyRefused: chosen.service }
			: {}),
	};
}

type Searching = Pick<Capabilities, "searchProviders" | "searchWith">;

/** A connected search provider as `web_search` asks it: with its connection's key, which only the daemon holds. */
const keyed = (state: SearchProviderState, capabilities: Searching): SearchProvider => ({
	name: state.service,
	host: state.host,
	gapMs: state.gapMs,
	search: async (asked, _fetch, ctx) =>
		// its key went between the look and the search: the next search finds where to go
		(await capabilities.searchWith(state.name, asked, ctx)) ?? { failed: "has no key any more: search again" },
});

/**
 * The owner's search setting over `home` and its connections, once `capabilities` gives them: the view the app shows,
 * the choice each search is made with, and the owner's change of it.
 */
export function searchSettings(
	home: string,
	capabilities: () => Searching | undefined,
	log: (line: string) => void = () => {},
	fault: (point: string) => void = () => {},
) {
	// said once while it stays so, not at every search
	let told: string | undefined;
	const say = (line: string | undefined) => {
		if (line !== undefined && line !== told) log(line);
		told = line;
	};
	/** The owner's setting, or undefined when config.json is there and could not be read (said in the log). */
	const setting = async (): Promise<string | undefined> => {
		try {
			return await searchSetting(home);
		} catch (error) {
			if (!(error instanceof SettingUnreadable)) throw error;
			say(`web search: ${error.message}: searches fail until banda can read it`);
			return undefined;
		}
	};
	const states = async (ctx?: Context) => (await capabilities()?.searchProviders(ctx)) ?? [];

	return {
		view: async (): Promise<WebSearchView> => searchView(await setting(), await states()),

		/**
		 * The engine this search goes to, and the providers with a key the owner could turn to instead; nowhere when
		 * what the owner chose, or the key of the provider they chose, could not be read.
		 */
		choice: async (ctx: Context): Promise<SearchChoice> => {
			const chosen = await setting();
			if (chosen === undefined) return { unavailable: SETTINGS_UNREADABLE };
			// the connections are not open yet (a search resumed as the daemon starts): which providers hold a key is not
			// known, and a search the owner sent to one never goes to DuckDuckGo for that, so it waits for them
			while (chosen !== DEFAULT_SEARCH && capabilities() === undefined)
				await sleep(50, undefined, ctx.abortSignal === undefined ? {} : { signal: ctx.abortSignal });
			const all = await states(ctx);
			const { provider } = searchView(chosen, all);
			const state = all.find((each) => each.name === provider);
			if (state?.unreadable !== undefined) {
				say(`web search: ${state.unreadable}: searches fail until banda can read it`);
				return { unavailable: SETTINGS_UNREADABLE };
			}
			say(undefined);
			const reader = capabilities();
			const others = all.filter((each) => each.name !== provider);
			return {
				provider: state === undefined || reader === undefined ? duckduckgo : keyed(state, reader),
				keyed: {
					choose: others.filter((each) => each.connected).map((each) => each.service),
					connect: others.filter((each) => !each.connected).map((each) => each.service),
				},
			};
		},

		/** The owner chooses `provider`: DuckDuckGo, or a search provider connected with a key. */
		choose: async (provider: unknown): Promise<void> => {
			if (typeof provider !== "string") throw new BadRequest("provider is a search provider's name");
			if (provider !== DEFAULT_SEARCH) {
				const state = (await states()).find((each) => each.name === provider);
				if (state === undefined) throw new BadRequest("that is not a search provider banda knows");
				if (!state.connected) throw new BadRequest(`${state.service} has no key yet: connect it, then choose it`, 409);
			}
			try {
				await keepSearchSetting(home, provider, fault, log);
			} catch (error) {
				throw new BadRequest((error as Error).message, 409);
			}
		},
	};
}
