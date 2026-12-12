/**
 * Artifacts as the app shows them (DESIGN.md "The app"): a table's rows from its CSV, a page as the document its
 * sandboxed frame shows, a version in words. Pure, so it is unit-tested beside the server's tests; it imports types
 * alone.
 */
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

/** A node of a page as `DOMParser` parsed it, which runs and loads nothing: what `pageScripts` reads of it. */
export type PageNode = {
	readonly nodeType: number;
	readonly nodeName: string;
	readonly nodeValue: string | null;
	readonly attributes?: ArrayLike<{ readonly name: string; readonly value: string }>;
	readonly childNodes: ArrayLike<PageNode>;
};

/** What a page never shows: a script, a style, what shows only without scripts, its head. */
const UNSHOWN = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD"]);
const SHOWN = new Set(["IMG", "SVG", "VIDEO"]);
/** Whether a URL runs script: a browser drops tabs and newlines anywhere in it, and spaces and controls before it. */
function runs(url: string): boolean {
	const kept = url.replace(/[\t\n\r]/g, "");
	let start = 0;
	while (start < kept.length && kept.charCodeAt(start) <= 0x20) start++;
	return kept.slice(start, start + 11).toLowerCase() === "javascript:";
}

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
 * `language` when it has no type, and never a `nomodule` one. Any other type is data (JSON-LD, an import map, a
 * template), which runs nothing.
 */
function runsScript(node: PageNode): boolean {
	const attributes = new Map(Array.from(node.attributes ?? [], ({ name, value }) => [name.toLowerCase(), value]));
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
	return RUN.has(kind) && !(kind !== "module" && attributes.has("nomodule"));
}

/**
 * Whether a page needs scripts, read from its parsed document (`documentElement`): "none"; "parts", when it shows
 * something without them (text, an image, a drawing, a video); "all", when nothing is left. A script is a `<script>`
 * a browser would run, an `on…` attribute or a `javascript:` URL.
 */
export function pageScripts(root: PageNode): "none" | "parts" | "all" {
	let scripts = false;
	let shown = false;
	const walk = (node: PageNode, unshown: boolean) => {
		if (node.nodeType === 3 && !unshown && node.nodeValue?.trim()) shown = true;
		if (node.nodeType !== 1) return;
		const name = node.nodeName.toUpperCase();
		if (name === "SCRIPT" && runsScript(node)) scripts = true;
		if (!unshown && SHOWN.has(name)) shown = true;
		for (const { name: attribute, value } of Array.from(node.attributes ?? []))
			if (/^on/i.test(attribute) || runs(value)) scripts = true;
		for (const child of Array.from(node.childNodes)) walk(child, unshown || UNSHOWN.has(name));
	};
	walk(root, false);
	return !scripts ? "none" : shown ? "parts" : "all";
}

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
