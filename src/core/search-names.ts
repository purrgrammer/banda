/**
 * The names the owner's web search setting holds (`web.search.provider` in config.json, docs/web.md): `duckduckgo`,
 * the engine that needs no key, or a search provider's connection name. The first is no connection's, so a setting
 * that names it means the default and nothing else; the others fit the pattern the setting is checked against, so a
 * provider that can be connected can be chosen.
 */

/** The search engine that needs no key: where `web_search` searches unless the owner chose a provider of theirs. */
export const DEFAULT_SEARCH = "duckduckgo";

/** What the setting may name, and so what a search provider's connection may be called. */
export const SEARCH_NAME = "^[a-z][a-z0-9-]{0,40}$";
