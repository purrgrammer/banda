/**
 * An agent's Library in its panel (DESIGN.md "The app"): the artifacts its chats published, one row each at its current
 * version, the most recently changed first. An artifact is one thing however many versions it has, so a row is never
 * repeated for another version of it.
 */
import type { ArtifactView } from "./api.ts";

export type LibraryRow = {
	readonly id: string;
	readonly title: string;
	readonly kind: ArtifactView["kind"];
	/** The current version's number: the last one. */
	readonly version: number;
	readonly at: number;
};

/** The chats an artifact was published from: the one that first published it, and each version's. */
const chatsOf = (artifact: ArtifactView) => [artifact.chat, ...artifact.versions.flatMap((v) => v.chat ?? [])];

/**
 * The agent's artifacts (published from one of `chats`), each once by its id at its latest version, newest first,
 * ties by id so the order never wobbles; at most `limit` of them.
 */
export function libraryOf(
	artifacts: readonly ArtifactView[],
	chats: ReadonlySet<number>,
	limit = Number.POSITIVE_INFINITY,
): LibraryRow[] {
	const byId = new Map<string, ArtifactView>();
	for (const artifact of artifacts) {
		if (!chatsOf(artifact).some((chat) => chats.has(chat))) continue;
		const seen = byId.get(artifact.id);
		if (seen === undefined || artifact.at > seen.at) byId.set(artifact.id, artifact);
	}
	return [...byId.values()]
		.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
		.slice(0, limit)
		.map((artifact) => ({
			id: artifact.id,
			title: artifact.title,
			kind: artifact.kind,
			version: artifact.versions.at(-1)?.n ?? 1,
			at: artifact.at,
		}));
}
