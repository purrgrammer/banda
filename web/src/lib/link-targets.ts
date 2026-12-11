/**
 * The links a message's markdown keeps as banda's own, past the sanitizer that makes every other URL safe: a blob
 * (`sha256:<hex>`), an object's id (`object:calendar/<id>`), an artifact (`artifact:<id>`, drawn, never navigated) and a
 * source in the app (`chat:<chat>/<entry>`). Pure: no DOM, so it is unit-tested.
 */
import { isSourceHref } from "../app/where.ts";

/**
 * The schemes of banda's own links, which the sanitizer keeps as a link's target: a blob, an object's id, an artifact and
 * a source in the app (a chat's entry, a room's). One list, so the sanitizer and `linkKind` cannot drift apart.
 */
export const OWN_SCHEMES = ["sha256", "object", "artifact", "chat", "group"] as const;

/** The blob a `sha256:` link names, or undefined when it names none. */
export function linkedBlob(href: string | undefined): string | undefined {
	const sha = href?.startsWith("sha256:") ? href.slice("sha256:".length) : undefined;
	return sha !== undefined && /^[0-9a-f]{64}$/.test(sha) ? sha : undefined;
}

/** A link's target in the artifact scheme, whatever follows: drawn as an artifact or its words, never navigated. */
export const ARTIFACT_HREF = /^artifact:/i;

/** The artifact a link names, `artifact:<id>`, or undefined when it names none. */
export const linkedArtifact = (href: string | undefined) =>
	href === undefined ? undefined : /^artifact:([0-9a-f]{16})$/.exec(href)?.[1];

const OBJECT = /^object:[a-z][a-z0-9-]{0,63}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,399}$/;

/** Whether `url`, at attribute `key`, is one of banda's own and kept as written; any other is made safe as Streamdown makes it. */
export const ownUrl = (url: string, key: string): boolean =>
	linkedBlob(url) !== undefined ||
	OBJECT.test(url) ||
	(key === "href" && (ARTIFACT_HREF.test(url) || isSourceHref(url)));

/** A URL without what a browser ignores in its scheme: whitespace and control characters, wherever they sit. */
const withoutNoise = (href: string): string =>
	Array.from(href)
		.filter((char) => {
			const code = char.charCodeAt(0);
			return code > 0x20 && code !== 0x7f;
		})
		.join("");

/** A link's scheme as a browser reads it, lower case: "artifact", "javascript"; undefined for a relative link. */
const schemeOf = (href: string): string | undefined =>
	/^([a-z][a-z0-9+.-]*):/i.exec(withoutNoise(href))?.[1]?.toLowerCase();

/** Schemes a message's link never opens, whatever the sanitizer before it let through. */
const NEVER = new Set(["javascript", "data", "vbscript"]);

/**
 * What a message's link is, and so how it is drawn: an artifact (drawn by the message's text, never navigated), a
 * blob (the file itself), a source in the app (opened in place), its words alone (a path, or a scheme that never
 * opens), or an external page; only an
 * external page or a source carries an href to follow.
 */
export type LinkKind =
	| { readonly kind: "artifact"; readonly id: string | undefined }
	| { readonly kind: "blob"; readonly sha: string }
	| { readonly kind: "source"; readonly href: string }
	| { readonly kind: "external"; readonly href: string }
	| { readonly kind: "words" };

export function linkKind(href: string | undefined): LinkKind {
	if (href === undefined) return { kind: "words" };
	const scheme = schemeOf(href);
	if (scheme === "artifact") return { kind: "artifact", id: linkedArtifact(href) };
	if (scheme === "sha256") {
		const sha = linkedBlob(href);
		return sha === undefined ? { kind: "words" } : { kind: "blob", sha };
	}
	if (scheme !== undefined && NEVER.has(scheme)) return { kind: "words" };
	// a path with no scheme (`docs/web.md`, `./a.md`, `/path`) names a file in some repo, not a page: the app's own
	// origin has nothing there. A fragment (`#/a/<id>`) is the app's own route.
	if (scheme === undefined && !href.startsWith("#")) return { kind: "words" };
	if (isSourceHref(href)) return { kind: "source", href };
	return { kind: "external", href };
}
