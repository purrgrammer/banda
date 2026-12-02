/**
 * Links to what search finds (DESIGN.md "Search"), in schemes the daemon owns, by ids alone: `chat:<chat>/<entry>`, an
 * entry of a chat; `group:<room>/<entry>`, one of a group's room; `artifact:<id>`, an artifact, as a message links one.
 * The daemon gives them in search results, the model writes them into messages, and the app maps each to a place of its
 * own: the daemon never reads the app's routes. Shared by the daemon and the app's renderer.
 *
 * Links written before these named the app's routes (`#/a/<agent>?at=`, `#/g/<room>?at=`, `#/artifact/<id>?v=`), and
 * transcripts keep them: they still resolve, read here alone, and nothing writes them again.
 */

/** The scheme an artifact is linked by in a message's text, `[words](artifact:<id>)`, as a blob is by `sha256:`. */
export const ARTIFACT_SCHEME = "artifact:";

/** What a link names by ids: what the daemon writes. */
export type SourceById =
	| { readonly kind: "message"; readonly chat: number; readonly entry?: number }
	| { readonly kind: "group"; readonly room: number; readonly entry?: number }
	| { readonly kind: "artifact"; readonly id: string };

/** What a link names: by ids, or as a link written before ids named it (the agent's one chat; a version shown). */
export type SourceLink =
	| SourceById
	| { readonly kind: "message"; readonly agent: string; readonly entry?: number }
	| { readonly kind: "artifact"; readonly id: string; readonly version: number };

/** The link to `source`. */
export function sourceHref(source: SourceById): string {
	if (source.kind === "artifact") return `${ARTIFACT_SCHEME}${source.id}`;
	const entry = source.entry === undefined ? "" : `/${source.entry}`;
	return source.kind === "group" ? `group:${source.room}${entry}` : `chat:${source.chat}${entry}`;
}

const ID = "([1-9]\\d{0,15})";
const CHAT = new RegExp(`^chat:${ID}(?:/${ID})?$`);
const GROUP = new RegExp(`^group:${ID}(?:/${ID})?$`);
const ARTIFACT = /^artifact:([0-9a-f]{16})$/;
const BEFORE_CHAT = /^#\/a\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)(?:\?at=([1-9]\d*))?$/;
const BEFORE_GROUP = /^#\/g\/([1-9]\d{0,11})(?:\?at=([1-9]\d*))?$/;
const BEFORE_ARTIFACT = /^#\/artifact\/([0-9a-z]{1,64})(?:\?v=([1-9]\d*))?$/;

/** The source `href` links, by ids or in a form written before them; undefined when it is no source link. */
export function sourceLink(href: string | undefined): SourceLink | undefined {
	if (!href) return undefined;
	const artifact = ARTIFACT.exec(href);
	if (artifact?.[1] !== undefined) return { kind: "artifact", id: artifact[1] };
	const [, chat, inChat] = CHAT.exec(href) ?? [];
	const [, room, inRoom] = GROUP.exec(href) ?? BEFORE_GROUP.exec(href) ?? [];
	const [, agent, ofAgent] = BEFORE_CHAT.exec(href) ?? [];
	const [, before, version] = BEFORE_ARTIFACT.exec(href) ?? [];
	const n = [chat, room, inChat ?? inRoom ?? ofAgent ?? version].filter((each) => each !== undefined).map(Number);
	if (!n.every(Number.isSafeInteger)) return undefined;
	const entry = (at: string | undefined) => (at === undefined ? {} : { entry: Number(at) });
	if (chat !== undefined) return { kind: "message", chat: Number(chat), ...entry(inChat) };
	if (room !== undefined) return { kind: "group", room: Number(room), ...entry(inRoom) };
	if (agent !== undefined) return { kind: "message", agent, ...entry(ofAgent) };
	if (before === undefined) return undefined;
	return version === undefined
		? { kind: "artifact", id: before }
		: { kind: "artifact", id: before, version: Number(version) };
}
