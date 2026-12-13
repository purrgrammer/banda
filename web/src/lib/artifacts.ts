/**
 * Artifacts as the app shows them (DESIGN.md "The app"): a table's rows from its CSV, a page as the document its
 * sandboxed frame shows, a version in words. Pure, so it is unit-tested beside the server's tests; it imports types
 * alone. A page's scripts are read off the app's thread, by the one module that parses a page (`page-scripts.ts`).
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

/**
 * The event handlers each element takes, as the browser made them (`"onclick" in element`), by `namespace name`; "any"
 * for an element the parser makes and the app cannot (a name `createElementNS` refuses, such as `a:`), whose every
 * attribute beginning "on" may be one. A worker has no elements to ask, so the app reads them (`elementHandlers`) and
 * hands them over.
 */
export type Handlers = Readonly<Record<string, readonly string[] | "any">>;

/**
 * The elements of a page, each its namespace and name (`"<namespace> <name>"`), as the worker that parses it found
 * them: the app, which has no parser of its own, reads their handlers.
 */
export type Elements = readonly string[];

/**
 * The handlers of each of `elements`, from `document`'s own element of that namespace and name; "any" where `document`
 * refuses to make one, so a handler it may take is never missed.
 */
export function elementHandlers(
	document: { createElementNS(namespace: string, name: string): object },
	elements: Elements,
): Handlers {
	const table: Record<string, string[] | "any"> = {};
	for (const at of elements) {
		const space = at.indexOf(" ");
		let element: object;
		try {
			element = document.createElementNS(at.slice(0, space), at.slice(space + 1));
		} catch {
			table[at] = "any";
			continue;
		}
		const keys: string[] = [];
		for (const key in element) if (key.startsWith("on")) keys.push(key);
		table[at] = keys;
	}
	return table;
}

/**
 * What a page needs of scripts, where they cannot run: `needs` is "none"; "parts", when it shows something without
 * them (text, an image, a drawing, a video); "all", when nothing is left. `outside` says that one of them is, or may
 * be, code from outside the page, which a page never loads (`PAGE_POLICY`), wherever it shows: a file, or a module,
 * whose imports only running it tells.
 */
export type PageScripts = { readonly needs: "none" | "parts" | "all"; readonly outside: boolean };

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
