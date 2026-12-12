/**
 * Artifacts as the app shows them (DESIGN.md "The app"): a table's rows from its CSV, a page as the document its
 * sandboxed frame shows, a version in words. Pure, so it is unit-tested beside the server's tests; it imports types
 * and the HTML parser alone.
 */
import { type DefaultTreeAdapterMap, html, parse } from "parse5";
import type { ArtifactVersionView, ArtifactView } from "../../../src/server/api.ts";

/** A CSV's rows (RFC 4180: quoted fields, doubled quotes, CRLF or LF), each a list of cells. */
export function parseCsv(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = "";
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === '"' && text[i + 1] === '"') {
				cell += '"';
				i++;
			} else if (c === '"') quoted = false;
			else cell += c;
		} else if (c === '"' && cell === "") quoted = true;
		else if (c === ",") {
			row.push(cell);
			cell = "";
		} else if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			row.push(cell);
			rows.push(row);
			row = [];
			cell = "";
		} else cell += c;
	}
	if (cell !== "" || row.length > 0) {
		row.push(cell);
		rows.push(row);
	}
	return rows;
}

/**
 * A page may run its own inline interactions (buttons, charts and hash routes), but cannot fetch code or data,
 * submit forms, or load any resource beyond embedded fonts and images, and images from an https address. The frame
 * has an opaque origin and cannot navigate the app; its CSP is first so the page cannot relax it. It seals the page
 * from banda, not from the internet: a script can still send what the page holds in an image's address or over
 * WebRTC, which no policy stops.
 */
export const PAGE_POLICY =
	"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'";

/** The cache the app writes pages into and its service worker answers them from (`web/public/sw.js`). */
export const PAGES = "banda-pages";

/** Where the app's service worker serves a version of a page. */
export const pagePath = (artifact: string, n: number) => `/page/${encodeURIComponent(artifact)}/${n}`;

/**
 * First in every page, before anything of the page's is parsed: a document that is not sandboxed after all (a browser
 * that ignored its policy) reads the rest of itself as hidden text, so it shows nothing of the page and runs none of
 * it, and still loads, for the app to see that it can read it (`PageBody`).
 */
const OPAQUE_ONLY = `<script>if (self.origin !== "null") document.write("<plaintext hidden>");</script>`;

/**
 * The document a page's frame shows: its policy first, so it holds before anything of the page's is read, then the
 * page as the box wrote it (its own doctype dropped: one comes first already).
 */
export function pageDocument(html: string): string {
	const page = html.replace(/^﻿?\s*<!doctype[^>]*>/i, "");
	return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}">${OPAQUE_ONLY}${page}`;
}

/**
 * The event handlers each element takes, as the browser made them (`"onclick" in element`): by `namespace name`
 * where an element takes others than its namespace's, and by `namespace` for any element of it (a custom one too).
 * A worker has no elements to ask, so the app reads them (`elementHandlers`) and hands them over.
 */
export type Handlers = Readonly<Record<string, readonly string[]>>;

/** The handlers of the elements the HTML parser knows by name, from `document`'s own elements. */
export function elementHandlers(document: { createElementNS(namespace: string, name: string): object }): Handlers {
	const table: Record<string, string[]> = {};
	for (const namespace of [html.NS.HTML, html.NS.SVG, html.NS.MATHML]) {
		const of = (name: string) => {
			const names: string[] = [];
			for (const key in document.createElementNS(namespace, name)) if (key.startsWith("on")) names.push(key);
			return names;
		};
		const any = of("x-any");
		table[namespace] = any;
		for (const name of Object.values(html.TAG_NAMES)) {
			const own = of(name);
			if (own.join() !== any.join()) table[`${namespace} ${name}`] = own;
		}
	}
	return table;
}

/** What a page never shows: a script, a style, its head. A template's content is a fragment of its own, never walked. */
const UNSHOWN = new Set(["script", "style", "head"]);
const SHOWN = new Set(["img", "svg", "video"]);
/** The attributes a browser follows as a URL on each element, where a `javascript:` one runs. */
const LINKS: Record<string, readonly string[]> = {
	[`${html.NS.HTML} a`]: ["href"],
	[`${html.NS.HTML} area`]: ["href"],
	[`${html.NS.HTML} iframe`]: ["src"],
	[`${html.NS.HTML} frame`]: ["src"],
	[`${html.NS.SVG} a`]: ["href", "xlink:href"],
};
/** Whether a URL runs script, as the URL parser reads it (the space before it and the tabs and newlines in it dropped). */
const runs = (url: string) => URL.canParse(url) && new URL(url).protocol === "javascript:";

/** The types a browser runs a `<script>` as (the MIME Sniffing standard's JavaScript types), and a module. */
const RUN = new Set([
	"application/ecmascript",
	"application/javascript",
	"application/x-ecmascript",
	"application/x-javascript",
	"text/ecmascript",
	"text/javascript",
	"text/javascript1.0",
	"text/javascript1.1",
	"text/javascript1.2",
	"text/javascript1.3",
	"text/javascript1.4",
	"text/javascript1.5",
	"text/jscript",
	"text/livescript",
	"text/x-ecmascript",
	"text/x-javascript",
	"module",
]);

/**
 * Whether a browser runs a `<script>`, as HTML's "prepare the script element" decides it: by its `type`, by its
 * `language` when it has no type, and never a `nomodule` one; `"module"` for a module. Any other type is data
 * (JSON-LD, an import map, a template), which runs nothing.
 */
function scriptKind(attributes: Map<string, string>): "classic" | "module" | undefined {
	const type = attributes.get("type");
	const language = attributes.get("language");
	// an empty type, or no type and no language, is JavaScript; a type is compared without the ASCII space around it
	const named =
		type !== undefined
			? type === ""
				? "text/javascript"
				: type.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "")
			: language
				? `text/${language}`
				: "text/javascript";
	const kind = named.toLowerCase();
	if (kind === "module") return "module";
	return RUN.has(kind) && !attributes.has("nomodule") ? "classic" : undefined;
}

/**
 * What a page needs of scripts, where they cannot run: `needs` is "none"; "parts", when it shows something without
 * them (text, an image, a drawing, a video); "all", when nothing is left. `outside` says that one of them is, or may
 * be, code from outside the page, which a page never loads (`PAGE_POLICY`), wherever it shows: a file, or a module,
 * whose imports only running it tells.
 */
export type PageScripts = { readonly needs: "none" | "parts" | "all"; readonly outside: boolean };

/**
 * A page's scripts, read from its text as the frame parses it (parse5, scripting on, so what is inside `<noscript>`
 * is text that neither shows nor runs). A script is a `<script>` a browser would run, an attribute that is an event
 * handler of its element (`handlers`), or a `javascript:` URL where the browser follows one (`LINKS`, and an SVG
 * animation that sets one); in a frame the page makes of its own text too (`srcdoc`), which runs under the page's
 * policy, and shows where the page shows.
 */
export function pageScripts(page: string, handlers: Handlers): PageScripts {
	let own = false;
	let outside = false;
	let shown = false;
	// walked from a list, not by recursion: a page may be deeper than a stack
	const left: [DefaultTreeAdapterMap["parentNode"] | DefaultTreeAdapterMap["childNode"], boolean][] = [
		[parse(page), false],
	];
	for (let next = left.pop(); next !== undefined; next = left.pop()) {
		const [node, unshown] = next;
		if (node.nodeName === "#text" && !unshown && "value" in node && node.value.trim()) shown = true;
		if (!("tagName" in node)) {
			if ("childNodes" in node) for (const child of node.childNodes) left.push([child, unshown]);
			continue;
		}
		const name = node.tagName;
		const at = `${node.namespaceURI} ${name}`;
		const html5 = node.namespaceURI === html.NS.HTML;
		if (name === "noscript" && html5) continue;
		const attributes = new Map(
			node.attrs.map((one) => [one.prefix ? `${one.prefix}:${one.name}` : one.name, one.value]),
		);
		const kind = name === "script" ? scriptKind(attributes) : undefined;
		if (kind !== undefined) {
			// an SVG's script names its file as a link does
			const file = html5 ? ["src"] : ["href", "xlink:href"];
			if (kind === "module" || file.some((from) => attributes.has(from))) outside = true;
			else own = true;
		}
		if (!unshown && SHOWN.has(name)) shown = true;
		const handles = handlers[at] ?? handlers[node.namespaceURI] ?? [];
		const animated = ["href", "xlink:href"].includes(attributes.get("attributeName") ?? "");
		for (const [attribute, value] of attributes)
			if (
				handles.includes(attribute) ||
				(LINKS[at]?.includes(attribute) && runs(value)) ||
				(animated && (attribute === "to" || attribute === "values") && value.split(";").some(runs))
			)
				own = true;
		const framed = html5 && name === "iframe" ? attributes.get("srcdoc") : undefined;
		if (framed !== undefined) left.push([parse(framed), unshown]);
		for (const child of node.childNodes) left.push([child, unshown || UNSHOWN.has(name)]);
	}
	return { needs: !own && !outside ? "none" : shown ? "parts" : "all", outside };
}

/**
 * What the app says of a page whose scripts cannot run where it shows; nothing of a page that has none. It says
 * "Reload banda" exactly when a reload would run them: every script is the page's own, and a reload has a worker
 * serve the page (`reload`, which `useWorkerOnReload` and the page's frame know).
 */
export function pageNotice({ needs, outside }: PageScripts, reload: boolean): string | undefined {
	if (needs === "none") return undefined;
	const page = needs === "all" ? "This page uses scripts" : "Parts of this page need scripts";
	return reload && !outside ? `${page}. Reload banda to run them.` : `${page}, which banda can't run here.`;
}

/** What the app says of a page it could not read in time: only what holds whatever the page is. */
export const UNREAD_NOTICE = "If this page uses scripts, banda can't run them here.";

/** Who made a version, in the app's words: the companion by its name, or "you". */
export const byWords = (version: Pick<ArtifactVersionView, "by">, name: string) =>
	version.by === "owner" ? "you" : name;

/** A version's line under its title: what it did, and when it is not a plain one. */
export function versionNote(version: ArtifactVersionView): string | undefined {
	if (version.restored !== undefined) return `restored v${version.restored}`;
	return version.change;
}

/** What became of the owner's version in the box, when the owner should know; undefined when all is well. */
export function boxNote(version: ArtifactVersionView, name: string): string | undefined {
	if (version.box === "kept") return `${name} had changed its copy since, so it kept that one and read yours.`;
	if (version.box === "failed") return `${name}'s computer could not take it; it read your version.`;
	return undefined;
}

/** The version `n` of `artifact`, or its newest when `n` names none. */
export const versionOf = (artifact: ArtifactView, n?: number) =>
	(n === undefined ? undefined : artifact.versions.find((version) => version.n === n)) ?? artifact.versions.at(-1);
