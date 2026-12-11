import { statSync } from "node:fs";

/**
 * The identity of a home: its folder's inode and birth time, read from the file system, never written. A copy of the
 * folder has another: a fork, a backup restored (beside the original, in its place or on another computer), a `cp -a`,
 * or a copy moved back where the original was. A move within its volume, a link to it, and a volume mounted again keep
 * it (the device number changes with a mount, so it is left out). Where the file system keeps no birth time (it reads
 * 0), the device and the inode instead. A copy made below the file system (a clone of the whole volume, a Docker
 * image's layer) keeps inode and birth time, and with them the identity.
 *
 * What a home's daemon opened on this computer (a harness session, a local server) records it, so a daemon of a copy
 * never takes it up: the store and `run/` come along with a copy, the processes and folders they name do not.
 */
export function homeIdentity(home: string): string {
	return identityOf(statSync(home, { bigint: true }));
}

/** A folder's identity from what the file system says of it. */
export function identityOf(folder: {
	readonly dev: bigint;
	readonly ino: bigint;
	readonly birthtimeNs: bigint;
}): string {
	return folder.birthtimeNs > 0n ? `${folder.ino}:${folder.birthtimeNs}` : `${folder.dev}:${folder.ino}`;
}
