/**
 * Citations (DESIGN.md "Messages"): a message's numbered notes whose address the chat read. The model only points:
 * `[^1]` in its words and `[^1]: <address>` as the note. The daemon checks each address against what `web_search`
 * returned and `web_fetch` read in that chat, and a note that passes is a citation whose every field comes from that
 * read (the address, its host, the title, the description), never from the message. A note that does not pass stays what
 * it was, a footnote with a link.
 *
 * Pure: the notes come from the parser the app draws with (`markdown-links.ts`), the reads from the chat's stored tool
 * results; `parts/citations.ts` brings the two together before a message is sent.
 */
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { oneLine, parseResultsText } from "./web-search-text.ts";

/** The most citations one message carries: the first notes its words use, the rest stay footnotes. */
export const MAX_CITATIONS = 20;
/** The longest address, title and description a citation holds, in characters. */
export const MAX_ADDRESS = 2048;
export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 300;

/**
 * A citation as a message's item carries it, in the shape ai-elements' `inline-citation` takes one (`number`, `title`,
 * `url`, `description`), with `host` and `via` beside. `number` is the note's number as written; `url` the address as
 * the read gave it (where a fetch ended, after redirects) and `host` its host; `title` what the engine or the page
 * called it, or its host when it named nothing; `description` what the engine said of it or the page said of itself;
 * both as one line of text, never markup; `via` whether a search returned the address or a fetch read the page.
 */
export const Citation = Type.Object(
	{
		// `[^1]` to `[^999]`, as a plain number
		number: Type.String({ pattern: "^[1-9][0-9]{0,2}$" }),
		title: Type.String({ minLength: 1, maxLength: MAX_TITLE }),
		url: Type.String({ minLength: 1, maxLength: MAX_ADDRESS }),
		description: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_DESCRIPTION })),
		host: Type.String({ minLength: 1, maxLength: 255 }),
		via: Type.Union([Type.Literal("search"), Type.Literal("fetch")]),
	},
	{ additionalProperties: false },
);
export type Citation = Static<typeof Citation>;
const Citations = Type.Array(Citation, { minItems: 1, maxItems: MAX_CITATIONS });

/** The most of a page's title a fetch keeps of it. */
export const MAX_PAGE_TITLE = 500;

/**
 * What a `web_fetch` that read a page says of it in its result's details: where it ended, how it was asked, its title
 * and the description its head gave (`og:description`, else `description`), one clean line (`pageDescription`).
 */
export const PageRead = Type.Object(
	{
		url: Type.String({ minLength: 1 }),
		asked: Type.Optional(Type.String({ minLength: 1 })),
		title: Type.Optional(Type.String({ maxLength: MAX_PAGE_TITLE })),
		description: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_DESCRIPTION })),
	},
	{ additionalProperties: false },
);
export type PageRead = Static<typeof PageRead>;

/** One address the chat read: a search's result, or a page a fetch read (`asked` when a redirect led to `url`). */
export type Read = {
	readonly via: Citation["via"];
	readonly url: string;
	readonly asked?: string;
	readonly title?: string;
	readonly description?: string;
};

/** Query parameters that say who followed a link, never which page it is. */
const TRACKING =
	/^(utm_[a-z0-9_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|twclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|ref_src)$/i;

/**
 * The page `address` names, as two addresses are compared: http or https with no sign-in in it; scheme and host in
 * lower case, the host's trailing dot and the scheme's own port left out (the URL parser's reading); the path as the
 * parser writes it; the query in its order, without tracking parameters; no fragment, which names a place in the
 * page and not another page, unless it is a route (`#/…`, `#!…`), which in a page that routes by its fragment names
 * another view of it, so it is kept. Nothing else is folded: http is not https, `www.` is part of the host, and a trailing
 * slash is part of the path. Undefined for anything that is no such address.
 */
export function addressKey(address: string): string | undefined {
	if (address.length > MAX_ADDRESS) return undefined;
	let url: URL;
	try {
		url = new URL(address);
	} catch {
		return undefined;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
	if (url.username !== "" || url.password !== "") return undefined;
	const host = url.hostname.replace(/\.$/, "");
	if (host === "") return undefined;
	const query = url.search
		.slice(1)
		.split("&")
		.filter((pair) => pair !== "" && !TRACKING.test(pair.split("=")[0] ?? ""))
		.join("&");
	const route = /^#[/!]/.test(url.hash) ? url.hash : "";
	return `${url.protocol}//${host}${url.port === "" ? "" : `:${url.port}`}${url.pathname}${query === "" ? "" : `?${query}`}${route}`;
}

/** Characters that draw nothing and may reorder what follows: controls, and the direction overrides and isolates. */
const UNSEEN = /[\p{Cc}\p{Bidi_Control}]/gu;

/** Foreign words as one bounded line of text: no control or direction-override characters, cut at `max` with an ellipsis. */
export function plain(text: string | undefined, max: number): string | undefined {
	const line = oneLine((text ?? "").replace(UNSEEN, " "));
	if (line === "") return undefined;
	if (line.length <= max) return line;
	let end = max - 1;
	const code = line.charCodeAt(end - 1);
	if (code >= 0xd800 && code <= 0xdbff) end -= 1;
	return `${line.slice(0, end).trimEnd()}…`;
}

/**
 * The addresses a stored tool result says the chat read, in its order: a `web_search`'s results, read back from its
 * text as the app reads them (`parseResultsText`), or the page a `web_fetch` read, from its details. A failed call
 * read nothing, and no other tool's result is a read, whatever it says.
 */
export function readsOf(result: {
	readonly toolName: string;
	readonly isError: boolean;
	readonly text: string;
	readonly details?: unknown;
}): readonly Read[] {
	if (result.isError) return [];
	if (result.toolName === "web_search")
		return (parseResultsText(result.text) ?? []).map(({ url, title, snippet }) => ({
			via: "search" as const,
			url,
			...(title === "" || title === "(untitled)" ? {} : { title }),
			...(snippet === "" ? {} : { description: snippet }),
		}));
	if (result.toolName !== "web_fetch") return [];
	const read = (result.details as { read?: unknown } | undefined)?.read;
	if (!Value.Check(PageRead, read)) return [];
	return [
		{
			via: "fetch",
			url: read.url,
			...(read.asked === undefined ? {} : { asked: read.asked }),
			...(read.title === undefined ? {} : { title: read.title }),
			...(read.description === undefined ? {} : { description: read.description }),
		},
	];
}

/** The keys a read answers to: its address, and the one it was asked as when a redirect led there. */
export const readKeys = (read: Read): readonly string[] =>
	[read.url, read.asked].flatMap((address) => {
		const key = address === undefined ? undefined : addressKey(address);
		return key === undefined ? [] : [key];
	});

/** A note that may be a citation: its number as written, and the page its one link names. */
export type Cited = { readonly number: string; readonly key: string };

/**
 * Of the notes a message draws (`markdownFootnotes`), those that may be citations, in the order the words use them:
 * a note written as a plain number from 1 to 999 (`[^1]`, never `[^01]` or `[^note]`) whose definition draws
 * links to exactly one address, an http or https one. The first `MAX_CITATIONS` of them; any other note is a footnote.
 */
export function citedNotes(
	notes: readonly { readonly label: string; readonly links: readonly string[] }[],
): readonly Cited[] {
	const cited: Cited[] = [];
	for (const { label, links } of notes) {
		if (cited.length === MAX_CITATIONS) break;
		if (!/^[1-9]\d{0,2}$/.test(label) || new Set(links).size !== 1) continue;
		const key = addressKey(links[0] ?? "");
		if (key !== undefined) cited.push({ number: label, key });
	}
	return cited;
}

/**
 * The citations among `cited`: each note whose page is among `reads`, given newest first, with what the newest read
 * of that page said of it. Everything a citation holds is the read's: nothing here takes a word from the message.
 */
export function checked(cited: readonly Cited[], reads: readonly Read[]): readonly Citation[] {
	return cited.flatMap(({ number, key }): Citation[] => {
		const read = reads.find((each) => readKeys(each).includes(key));
		if (read === undefined) return [];
		let host: string;
		try {
			host = new URL(read.url).host;
		} catch {
			return [];
		}
		if (addressKey(read.url) === undefined || host.length > 255) return [];
		// a page that named nothing is called by its host: the read's, never a word of the message
		const title = plain(read.title, MAX_TITLE) ?? plain(host, MAX_TITLE) ?? host;
		const description = plain(read.description, MAX_DESCRIPTION);
		return [
			{
				number,
				title,
				url: read.url,
				...(description === undefined ? {} : { description }),
				host,
				via: read.via,
			},
		];
	});
}

/**
 * The citations a message call's result holds in its details, checked whole against what `checked` promised when it
 * wrote them: a list that does not fit (a field too long, one too many, an address that is none, a host that is not
 * its address's, a title or description that is not one clean line, a number written twice) is no list.
 */
export function readCitations(details: unknown): readonly Citation[] | undefined {
	const held = (details as { citations?: unknown } | undefined)?.citations;
	if (!Value.Check(Citations, held)) return undefined;
	if (new Set(held.map(({ number }) => number)).size !== held.length) return undefined;
	const sound = held.every(({ url, host, title, description }) => {
		if (plain(title, MAX_TITLE) !== title) return false;
		if (description !== undefined && plain(description, MAX_DESCRIPTION) !== description) return false;
		try {
			return addressKey(url) !== undefined && new URL(url).host === host;
		} catch {
			return false;
		}
	});
	return sound ? held.map((citation) => ({ ...citation })) : undefined;
}
