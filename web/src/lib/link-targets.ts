/**
 * The links a message's markdown keeps as banda's own, past the sanitizer that makes every other URL safe: a blob
 * (`sha256:<hex>`), an object's id (`object:calendar/<id>`), an artifact (`artifact:<id>`, drawn, never navigated) and a
 * source in the app (`chat:<chat>/<entry>`). Pure: no DOM, so it is unit-tested.
 */
import { isSourceHref } from "../app/where.ts";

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
