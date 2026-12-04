/**
 * DuckDuckGo as a search provider (DESIGN.md "The box", Network; docs/web.md): the default, needing no key and no
 * sign-up. One POST of the HTML endpoint's own form, as a browser without scripts would send it, naming banda in the
 * User-Agent; the page read for its results (title, address, snippet), ads left out, a link DuckDuckGo wrapped
 * (`/l/?uddg=`) unwrapped. The engine may answer with a bot check instead of results; that page is known by its own
 * words, and said for what it is: never retried here, never got past.
 */
import { decodeEntities } from "./html-text.ts";
import type { PublicFetch } from "./public-fetch.ts";
import { BANDA_VERSION } from "./version.ts";
import type { Searched, SearchProvider, SearchQuery } from "./web-search.ts";
import { oneLine, type SearchResult } from "./web-search-text.ts";

export const DUCKDUCKGO_HOST = "html.duckduckgo.com";
const ENDPOINT = `https://${DUCKDUCKGO_HOST}/html/`;
/** How long one search may take, and the most of its page read. */
const SEARCH_MS = 20_000;
const MAX_PAGE_BYTES = 1024 * 1024;

/** The engine's `df` for each recency. */
const RECENCY = { day: "d", week: "w", month: "m", year: "y" } as const;

/** The words of the bot check page, and what it is made of; the status alone (202) never decides. */
const CHALLENGE = /Unfortunately, bots use DuckDuckGo too|class="anomaly-modal|id="challenge-form"/i;

/** The inner text of a stretch of HTML: tags gone, references decoded, one line. */
const innerText = (html: string) => oneLine(decodeEntities(html.replace(/<[^>]*>/g, "")));

/** The one attribute `name` of a tag, as written. */
const attribute = (tag: string, name: string): string | undefined =>
	new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, "i").exec(tag)?.[1] ??
	new RegExp(`\\s${name}\\s*=\\s*'([^']*)'`, "i").exec(tag)?.[1];

/** The address a result points at: its own, out of DuckDuckGo's redirect when it was wrapped in one. */
export function unwrap(href: string): string | undefined {
	const raw = decodeEntities(href.trim());
	let url: URL;
	try {
		url = new URL(raw.startsWith("//") ? `https:${raw}` : raw);
	} catch {
		return undefined;
	}
	if (/(^|\.)duckduckgo\.com$/i.test(url.hostname) && url.pathname === "/l/") {
		const wrapped = url.searchParams.get("uddg");
		if (wrapped === null) return undefined;
		try {
			url = new URL(wrapped);
		} catch {
			return undefined;
		}
	}
	return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
}

/** The results page read: whether it is the bot check, and the results it lists in order, ads left out. */
export function parseDuckDuckGo(html: string): {
	readonly challenge: boolean;
	readonly results: readonly SearchResult[];
} {
	if (CHALLENGE.test(html)) return { challenge: true, results: [] };
	const results: SearchResult[] = [];
	// each result is a block of its own; what names the block says whether it is an ad
	const blocks = html.split(/<div\s+class="result\b/);
	for (const block of blocks.slice(1)) {
		const head = block.slice(0, block.indexOf(">"));
		if (/result--ad\b/.test(head)) continue;
		const titleTag = /<a\b[^>]*\bclass="result__a"[^>]*>/i.exec(block);
		if (titleTag === null) continue;
		const href = attribute(titleTag[0], "href");
		const url = href === undefined ? undefined : unwrap(href);
		if (url === undefined) continue;
		const titleEnd = block.indexOf("</a>", titleTag.index);
		const title = titleEnd < 0 ? "" : innerText(block.slice(titleTag.index + titleTag[0].length, titleEnd));
		const snippetTag = /<a\b[^>]*\bclass="result__snippet"[^>]*>/i.exec(block);
		let snippet = "";
		if (snippetTag !== null) {
			const snippetEnd = block.indexOf("</a>", snippetTag.index);
			if (snippetEnd >= 0) snippet = innerText(block.slice(snippetTag.index + snippetTag[0].length, snippetEnd));
		}
		results.push({ title, url, snippet });
	}
	return { challenge: false, results };
}

/** The provider: one POST, the page read, the first `count` results. */
export const duckduckgo: SearchProvider = {
	name: "DuckDuckGo",
	host: DUCKDUCKGO_HOST,
	async search(asked: SearchQuery, fetch: PublicFetch): Promise<Searched> {
		const form = new URLSearchParams({ q: asked.query, b: "", kl: "wt-wt" });
		if (asked.recency !== undefined) form.set("df", RECENCY[asked.recency]);
		let answer: Response;
		let html: string;
		try {
			answer = await fetch(ENDPOINT, {
				method: "POST",
				body: form,
				headers: {
					"user-agent": `banda/${BANDA_VERSION}`,
					accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
				},
				timeoutMs: SEARCH_MS,
				maxBytes: MAX_PAGE_BYTES,
				redirects: 2,
			});
			html = await answer.text();
		} catch (error) {
			return { failed: error instanceof Error ? error.message : String(error) };
		}
		const page = parseDuckDuckGo(html);
		if (page.challenge) return { challenge: true };
		if (answer.status >= 400) return { failed: `HTTP ${answer.status}` };
		// the bot check's status, and nothing read as a result: a check whose words changed
		if (page.results.length === 0 && answer.status === 202) return { challenge: true };
		return { results: page.results.slice(0, asked.count) };
	},
};
