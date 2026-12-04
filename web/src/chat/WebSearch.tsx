/**
 * A `web_search` call as the owner sees it in Activity and the transcript: its query and how many results, and the
 * results as a list, each its title as a link to its address, the host, and its snippet. The list is read back from
 * the tool's own text (`src/core/web-search-text.ts`), so what the owner sees is what the model got, and a result's
 * words are foreign content: text, never markup, and a link only when its address is a web address.
 */
import { parseResultsText, type SearchResult } from "../../../src/core/web-search-text.ts";
import { INLINE_LINK } from "./inline.ts";

export type { SearchResult };

/** The results a `web_search` result's text holds, or nothing when it holds none (a failure, a challenge). */
export const searchResultsOf = (text: string | undefined): readonly SearchResult[] | undefined =>
	text === undefined ? undefined : parseResultsText(text);

/** A call's query, as written. */
export const queryOf = (args: Readonly<Record<string, unknown>>): string | undefined =>
	typeof args.query === "string" && args.query.trim() !== "" ? args.query.replace(/\s+/g, " ").trim() : undefined;

/** The one line over a search: its query in quotes and, once answered, how many results. */
export function searchSummary(
	args: Readonly<Record<string, unknown>>,
	results: readonly SearchResult[] | undefined,
): string | undefined {
	const query = queryOf(args);
	if (query === undefined) return undefined;
	const quoted = `“${query}”`;
	if (results === undefined) return quoted;
	return `${quoted} · ${results.length} result${results.length === 1 ? "" : "s"}`;
}

/** A web address, or nothing: a result's link is only ever http or https. */
function webAddress(url: string): string | undefined {
	try {
		const parsed = new URL(url);
		return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : undefined;
	} catch {
		return undefined;
	}
}

/** An address's host as a person says it, without `www.`. */
const hostOf = (url: string) => {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return url;
	}
};

/** The results, one row each: title (a link), host, snippet. */
export function SearchResults({ results }: { results: readonly SearchResult[] }) {
	if (results.length === 0) return <p className="text-ui text-ink-2">No results.</p>;
	return (
		<ol data-search-results="" className="flex min-w-0 flex-col gap-3 text-ui">
			{results.map((result, i) => {
				const href = webAddress(result.url);
				const title = result.title === "" ? hostOf(result.url) : result.title;
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: a recorded result's place in its list is its identity; the list never reorders
					<li key={`${i}:${result.url}`} className="flex min-w-0 flex-col gap-0.5">
						<span className="flex min-w-0 items-baseline gap-2">
							<span className="shrink-0 text-meta tabular-nums text-ink-3">{i + 1}.</span>
							{href === undefined ? (
								<span className="min-w-0 truncate font-medium text-ink">{title}</span>
							) : (
								<a
									href={href}
									target="_blank"
									rel="noopener noreferrer"
									className={`${INLINE_LINK} max-w-full font-medium text-ink`}
								>
									{title}
								</a>
							)}
						</span>
						<span className="truncate pl-6 text-meta text-ink-3">{hostOf(result.url)}</span>
						{result.snippet === "" ? null : (
							<p className="line-clamp-3 pl-6 text-meta text-ink-2 [overflow-wrap:anywhere]">{result.snippet}</p>
						)}
					</li>
				);
			})}
		</ol>
	);
}
