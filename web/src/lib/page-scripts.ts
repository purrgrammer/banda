/**
 * A page's scripts, read from its text as its frame parses it (DESIGN.md "The app"). The one module that parses a
 * page, so only the worker that reads its scripts (`page-scripts.worker.ts`) carries the HTML parser, never the app.
 */
import { type DefaultTreeAdapterMap, html, parse } from "parse5";
import type { Elements, Handlers, PageScripts } from "./artifacts.ts";

/** What a page never shows: a script, a style, its head. */
const UNSHOWN = new Set(["script", "style", "head"]);
/**
 * The states of a template's `shadowrootmode`, in which the parser makes its content its parent's shadow root, which
 * shows and runs as the page does (a declarative one); in any other, the content is a fragment that does neither.
 */
const SHADOW_ROOTS = new Set(["open", "closed"]);
const SHOWN = new Set(["img", "svg", "video"]);
/** The attributes a browser follows as a URL on each element, where a `javascript:` one runs. */
const LINKS: Record<string, readonly string[]> = {
	[`${html.NS.HTML} a`]: ["href"],
	[`${html.NS.HTML} area`]: ["href"],
	[`${html.NS.HTML} iframe`]: ["src"],
	[`${html.NS.HTML} frame`]: ["src"],
	[`${html.NS.SVG} a`]: ["href", "xlink:href"],
};
/** The values an SVG animation sets the attribute it names to, by each of its own (SMIL's `from`, `to`, `by`, `values`). */
const sets = (attribute: string, value: string) =>
	attribute === "values" ? value.split(";") : ["from", "to", "by"].includes(attribute) ? [value] : [];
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
 * A page's scripts, read from its text as the frame parses it (parse5, scripting on, so what is inside `<noscript>`
 * is text that neither shows nor runs). A script is a `<script>` a browser would run, an attribute that is an event
 * handler of its element (`handlers`, which the app reads from its own of the `elements` named), or a `javascript:`
 * URL where the browser follows one (`LINKS`, and an SVG animation that sets one); in a frame the page makes of its
 * own text too (`srcdoc`), which runs under the page's policy, and in a template's content where the parser makes it
 * a shadow root; each shows where the page shows.
 */
export function pageScripts(page: string): { elements: Elements; scripts(handlers: Handlers): PageScripts } {
	let own = false;
	let outside = false;
	let shown = false;
	// each element with attributes named as a handler may be, and those: which are handlers, the app's elements tell
	const named: [string, string[]][] = [];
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
		const on = [...attributes.keys()].filter((attribute) => attribute.startsWith("on"));
		if (on.length > 0) named.push([at, on]);
		const animated = ["href", "xlink:href"].includes(attributes.get("attributeName") ?? "");
		for (const [attribute, value] of attributes)
			if ((LINKS[at]?.includes(attribute) && runs(value)) || (animated && sets(attribute, value).some(runs)))
				own = true;
		const framed = html5 && name === "iframe" ? attributes.get("srcdoc") : undefined;
		if (framed !== undefined) left.push([parse(framed), unshown]);
		const root =
			html5 && "content" in node && SHADOW_ROOTS.has(attributes.get("shadowrootmode")?.toLowerCase() ?? "")
				? node.content.childNodes
				: [];
		for (const child of [...node.childNodes, ...root]) left.push([child, unshown || UNSHOWN.has(name)]);
	}
	return {
		elements: [...new Set(named.map(([at]) => at))],
		scripts: (handlers) => {
			const ran =
				own ||
				named.some(([at, on]) => on.some((attribute) => handlers[at] === "any" || handlers[at]?.includes(attribute)));
			return { needs: !ran && !outside ? "none" : shown ? "parts" : "all", outside };
		},
	};
}
