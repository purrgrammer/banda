/**
 * A watch's name as the owner is shown it, the same on its row and in a line of its chat. Pure, no dependencies, so
 * the daemon and the app share it.
 */

/**
 * What it follows, as its last look named it ("acme/banda #142"); before any look resolved it, its file's link; else
 * its file's name. Never its id, which names it to the store alone.
 */
export const watchName = (named: {
	readonly name?: string | undefined;
	readonly object?: string | undefined;
	readonly file: string;
}): string => named.name ?? named.object ?? named.file;
