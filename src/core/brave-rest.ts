/**
 * Brave Search as a search provider (DESIGN.md "The box", Network; docs/web.md): the web search API, asked with the
 * key the owner gave its connection. One GET, the key in `x-subscription-token` and nowhere else, never following a
 * redirect; the answer's results read as DuckDuckGo's are (title, address, snippet, as plain text). The key is
 * supplied per call by the daemon and is never in what this returns: a refusal is said in this file's own words, by
 * its status and Brave's error code, never by the answer's text.
 */
import { decodeEntities } from "./html-text.ts";
import { parseRetryAfter } from "./retry-after.ts";
import { BANDA_VERSION } from "./version.ts";
import type { Searched, SearchQuery } from "./web-search.ts";
import { oneLine, type SearchResult } from "./web-search-text.ts";

export const BRAVE_HOST = "api.search.brave.com";
export const BRAVE_URL = `https://${BRAVE_HOST}/res/v1/web/search`;
/** How long one search may take, and the most of its answer read. */
const SEARCH_MS = 20_000;
const MAX_ANSWER_BYTES = 1024 * 1024;
/** The pause between two searches: the free plan answers one a second. */
export const BRAVE_GAP_MS = 1_100;

/** Brave's `freshness` for each recency. */
const FRESHNESS = { day: "pd", week: "pw", month: "pm", year: "py" } as const;

/** The codes Brave refuses a key with, whatever the status (an unknown key is a 422). */
const KEY_REFUSED = /^SUBSCRIPTION_(TOKEN_INVALID|NOT_FOUND)$/;

/** What is said when Brave refuses the key: the owner's to fix, never the model's. */
export const BRAVE_KEY_REFUSED = "did not take its key: the owner gives it a new one in Connections";

/** A stretch of Brave's text as plain text: its highlight tags gone, references decoded, one line. */
const plain = (value: unknown) =>
	typeof value === "string" ? oneLine(decodeEntities(value.replace(/<[^>]*>/g, ""))) : "";

/** The first `limit` bytes of an answer, as text; more than that is not an answer of Brave's. */
async function bounded(response: Response, limit: number): Promise<string | undefined> {
	const reader = response.body?.getReader();
	if (reader === undefined) return "";
	const chunks: Uint8Array[] = [];
	let size = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > limit) {
			await reader.cancel().catch(() => undefined);
			return undefined;
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks).toString("utf8");
}

/** The results a Brave answer lists, in order: those with a web address. */
export function parseBrave(answer: unknown): readonly SearchResult[] {
	const listed = (answer as { web?: { results?: unknown } } | null)?.web?.results;
	if (!Array.isArray(listed)) return [];
	const results: SearchResult[] = [];
	for (const each of listed) {
		const { title, url, description } = (each ?? {}) as Record<string, unknown>;
		if (typeof url !== "string") continue;
		let address: URL;
		try {
			address = new URL(url);
		} catch {
			continue;
		}
		if (address.protocol !== "http:" && address.protocol !== "https:") continue;
		results.push({ title: plain(title), url: address.href, snippet: plain(description) });
	}
	return results;
}

/** Brave's own code for a refusal ("RATE_LIMITED"), when its answer names one: capitals and underscores, nothing else. */
function errorCode(body: string | undefined): string | undefined {
	if (body === undefined) return undefined;
	try {
		const code = (JSON.parse(body) as { error?: { code?: unknown } } | null)?.error?.code;
		return typeof code === "string" && /^[A-Z]+(_[A-Z]+){0,7}$/.test(code) && code.length <= 60 ? code : undefined;
	} catch {
		return undefined;
	}
}

/** About how long `ms` is, in words. */
const wait = (ms: number) => {
	const seconds = Math.max(1, Math.ceil(ms / 1000));
	if (seconds < 90) return `${seconds} second${seconds === 1 ? "" : "s"}`;
	const minutes = Math.ceil(seconds / 60);
	return `${minutes} minutes`;
};

/**
 * Search with `key`: the results, or why there are none, in words that go after the provider's name ("Brave Search
 * did not take its key…"). It never throws for what Brave or the network did.
 */
export async function braveSearch(
	key: string,
	asked: SearchQuery,
	signal?: AbortSignal,
	fetcher: typeof fetch = fetch,
): Promise<Searched> {
	const url = new URL(BRAVE_URL);
	url.searchParams.set("q", asked.query);
	url.searchParams.set("count", String(asked.count));
	// plain text, not Brave's <strong> around the words that matched
	url.searchParams.set("text_decorations", "false");
	if (asked.recency !== undefined) url.searchParams.set("freshness", FRESHNESS[asked.recency]);
	const timeout = AbortSignal.timeout(SEARCH_MS);
	let response: Response;
	let body: string | undefined;
	try {
		response = await fetcher(url, {
			method: "GET",
			// the key goes to Brave's host and no other
			redirect: "error",
			headers: {
				"x-subscription-token": key,
				accept: "application/json",
				"user-agent": `banda/${BANDA_VERSION}`,
			},
			signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
		});
		body = await bounded(response, MAX_ANSWER_BYTES);
	} catch (error) {
		if (signal?.aborted) throw error;
		// never the error's own words: nothing of the request is repeated
		return { failed: timeout.aborted ? `did not answer in ${SEARCH_MS / 1000} seconds` : "could not be reached" };
	}
	const { status } = response;
	if (status >= 400) {
		const code = errorCode(body);
		const said = code === undefined ? `HTTP ${status}` : `HTTP ${status}, ${code}`;
		if (status === 401 || status === 403 || (code !== undefined && KEY_REFUSED.test(code)))
			return { failed: `${BRAVE_KEY_REFUSED} (${said})` };
		if (status === 429) {
			const after = parseRetryAfter(response.headers.get("retry-after"));
			return {
				failed: `is over its key's rate limit (${said}): try again in ${after === undefined ? "a moment" : wait(after)}`,
			};
		}
		if (status === 402) return { failed: `says its key's plan has run out (${said}): tell the owner` };
		if (status >= 500) return { failed: `is not answering (${said}): try again later` };
		return { failed: `did not accept the search as asked (${said})` };
	}
	if (body === undefined) return { failed: "answered with more than a page of results holds" };
	let answer: unknown;
	try {
		answer = JSON.parse(body);
	} catch {
		return { failed: "answered with something that is not results" };
	}
	return { results: parseBrave(answer).slice(0, asked.count) };
}

/**
 * Whether Brave takes `key`, asked the only way it can be: one search for one result. Undefined when it does; else
 * why not, as a clause for the owner who gave it ("it does not know that key (HTTP 422, …)").
 */
export async function braveCheck(
	key: string,
	signal?: AbortSignal,
	fetcher: typeof fetch = fetch,
): Promise<string | undefined> {
	const searched = await braveSearch(key, { query: "banda", count: 1 }, signal, fetcher);
	if (!("failed" in searched)) return undefined;
	// said to the owner, who is the one giving the key
	return searched.failed.startsWith(BRAVE_KEY_REFUSED)
		? `it does not know that key${searched.failed.slice(BRAVE_KEY_REFUSED.length)}`
		: `it ${searched.failed}`;
}
