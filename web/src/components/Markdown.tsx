/**
 * A message as markdown, through Streamdown, loaded with `import()` so it stays out of the first bundle. The load
 * starts with the page, beside the transcript's first fetch; until it lands, the words show as plain text, their
 * syntax (`**`, `#`, link targets) left out rather than flashing raw. `streaming` renders an unfinished answer: an open
 * fence or list is closed for display instead of flashing raw syntax. Code blocks have no line numbers (a snippet, not a
 * file) and a copy button, coloured by the palette's code colours (`lib/highlight.ts`), and no empty line between an
 * item's text and a block inside it (`blocksApart`).
 */
import { type ComponentProps, createContext, lazy, type ReactNode, Suspense, useContext } from "react";
import { isSourceHref } from "../app/where.ts";
import { blocksApart } from "../lib/blocks.ts";
import { codePlugin } from "../lib/highlight.ts";
import { plainText } from "../lib/plain.ts";
import { BlobFile, linkedBlob } from "./Blob.tsx";
import { MentionChip, useMentioned } from "./MentionChip.tsx";
import { SourceReference } from "./SourceLink.tsx";

/** Optional, message-scoped rich links; ordinary markdown and code stay untouched. */
export const MarkdownLinks = createContext<((href: string, children: ReactNode) => ReactNode) | undefined>(undefined);

/**
 * How a message's text draws a link to an artifact, `[words](artifact:<id>)`: `id` undefined when the link names none.
 * Only a message's own text gives one (`MessageText`); anywhere else (a skill, a file, an artifact's own text) such a
 * link is its words, never a way into the Library.
 */
export const MarkdownArtifacts = createContext<((id: string | undefined, words: ReactNode) => ReactNode) | undefined>(
	undefined,
);

/** A link's target in the artifact scheme, whatever follows: drawn by `Link` as an artifact or its words, never navigated. */
const ARTIFACT_HREF = /^artifact:/i;

/** The artifact a link names, `artifact:<id>`, or undefined when it names none. */
export const linkedArtifact = (href: string | undefined) =>
	href === undefined ? undefined : /^artifact:([0-9a-f]{16})$/.exec(href)?.[1];

/**
 * A link: one to a blob (`[name](sha256:<hex>)`) is the file itself; a mention of a known agent its chip; one to an
 * artifact (`[words](artifact:<id>)`) what the message's text makes of it (`MarkdownArtifacts`), else its words; any
 * other opens in a tab, except an app source reference, which opens in place.
 */
function Link({ href, children, node: _node, ...props }: ComponentProps<"a"> & { node?: unknown }) {
	const richLink = useContext(MarkdownLinks);
	const artifactLink = useContext(MarkdownArtifacts);
	const mentioned = useMentioned(href);
	if (mentioned !== undefined) return <MentionChip agent={mentioned} />;
	if (href !== undefined && ARTIFACT_HREF.test(href))
		return artifactLink === undefined ? (
			<span data-artifact-link="words">{children}</span>
		) : (
			artifactLink(linkedArtifact(href), children)
		);
	const sha = linkedBlob(href);
	if (sha !== undefined)
		return <BlobFile sha={sha} name={typeof children === "string" ? children : "file"} download="right" />;
	const rich = href === undefined ? undefined : richLink?.(href, children);
	if (rich != null) return rich;
	if (href !== undefined && isSourceHref(href))
		return (
			<SourceReference {...props} href={href}>
				{children}
			</SourceReference>
		);
	return (
		<a {...props} href={href} target="_blank" rel="noreferrer" data-markdown-link="">
			{children}
		</a>
	);
}

const loading = import("streamdown");
const Streamdown = lazy(async () => {
	const { Streamdown, defaultRehypePlugins, defaultUrlTransform } = await loading;
	// sanitizing keeps a link to an object's id (object:calendar/<id>), which only names a card banda reads itself, and
	// a source link (chat:<chat>/<entry>, group:<room>/<entry>), which `Link` maps to a place of the app's own
	const [sanitize, schema] = defaultRehypePlugins.sanitize as unknown as [
		unknown,
		{ readonly protocols?: { readonly href?: readonly string[] } },
	];
	const plugins = {
		...defaultRehypePlugins,
		sanitize: [
			sanitize,
			{
				...schema,
				protocols: {
					...schema.protocols,
					href: [...(schema.protocols?.href ?? []), "object", "artifact", "chat", "group"],
				},
			},
		],
	};
	const rehypePlugins = [...Object.values(plugins), blocksApart] as NonNullable<
		Parameters<typeof Streamdown>[0]["rehypePlugins"]
	>;
	// a blob link, a link to an object's id, a link's artifact (drawn by `Link`, never navigated) and a source link
	// (mapped by `Link`) survive; every other URL is made safe as Streamdown makes it
	const urlTransform: typeof defaultUrlTransform = (url, key, node) =>
		linkedBlob(url) !== undefined ||
		/^object:[a-z][a-z0-9-]{0,63}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,399}$/.test(url) ||
		(key === "href" && (ARTIFACT_HREF.test(url) || isSourceHref(url)))
			? url
			: defaultUrlTransform(url, key, node);
	return {
		default: (props: Parameters<typeof Streamdown>[0]) => (
			<Streamdown rehypePlugins={rehypePlugins} urlTransform={urlTransform} components={{ a: Link }} {...props} />
		),
	};
});

/** A code block can be copied (a prompt, a command, a snippet); nothing else gets a control. */
const CONTROLS = { code: { copy: true, download: false }, table: false, mermaid: false } as const;
const PLUGINS = { code: codePlugin };

export function Markdown({ children, streaming = false }: { children: string; streaming?: boolean }) {
	return (
		<Suspense fallback={<div className="sa-markdown whitespace-pre-wrap">{plainText(children)}</div>}>
			<Streamdown
				className="sa-markdown"
				mode={streaming ? "streaming" : "static"}
				isAnimating={streaming}
				controls={CONTROLS}
				lineNumbers={false}
				plugins={PLUGINS}
			>
				{children}
			</Streamdown>
		</Suspense>
	);
}
