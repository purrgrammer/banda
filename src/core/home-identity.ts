import { statSync } from "node:fs";

/**
 * The identity of a home: its folder's device, inode and birth time, read from the file system, never written. A copy
 * of the folder has another: a fork, a backup restored (beside the original, in its place or on another computer), a
 * `cp -a`, or a copy moved back where the original was. A move within its volume and a link to it keep it, as the
 * folder is the same one. Where the file system keeps no birth time (it reads 0), device and inode alone.
 *
 * What a home's daemon opened on this computer (a harness session, a local server) records it, so a daemon of a copy
 * never takes it up: the store and `run/` come along with a copy, the processes and folders they name do not.
 */
export function homeIdentity(home: string): string {
	const folder = statSync(home, { bigint: true });
	return folder.birthtimeNs > 0n ? `${folder.dev}:${folder.ino}:${folder.birthtimeNs}` : `${folder.dev}:${folder.ino}`;
}
