import { statSync } from "node:fs";
import { defineDoc, type Tx } from "@earendil-works/pi-durable";

/**
 * The identity of a home, read from its folder in the file system, never written: its inode and birth time, or (where
 * no birth time can be trusted) its device and inode, in the form its store decided once (`homeIdentity`). A copy of
 * the folder has another: a fork, a backup restored (beside the original, on another computer, or in the birth form in
 * its place), a `cp -a`, or a copy moved back where the original was. A move within its volume and a link to it keep
 * it, and so does a volume mounted again in the birth form, which leaves the device number out.
 *
 * Known limits. Two take a copy for the home itself. A copy made below the file system (a clone of the whole volume, a
 * cloned machine, a Docker image's layer) keeps inode and birth time, and with them the identity. And where no birth
 * time is in the identity, the inode number alone tells folders of one volume apart, and a file system gives a freed
 * number out again: a backup restored in place of a home that was deleted can get the number the home had, and read as
 * that home.
 *
 * The others fail safe, the home reading as another, so that what it left running is not killed and native resume is
 * lost. On APFS, setting the folder's times to an older date (`touch -t`) moves its birth time. A home in the device
 * form reads as another when its volume is numbered anew as it is mounted again (some removable disks), and a home is
 * in the device form though its file system has birth times when its folder's birth and last change fell in one tick
 * of that file system's clock as the form was decided (a new home on one that counts in seconds, as HFS+ does). A home
 * in the birth form copied to a file system without birth times reads what that system reports in place of one: 0
 * (Linux with statx), an identity that stays the same and is the inode number alone, as above; or the folder's change
 * time (without statx), another identity at each change of the folder.
 *
 * What a home's daemon opened on this computer (a harness session, a local server) records it, so a daemon of a copy
 * never takes it up: the store and `run/` come along with a copy, the processes and folders they name do not.
 */

/** Which form a home's identity takes: inode and birth time, or device and inode where no birth time can be trusted. */
export type IdentityForm = "birth" | "device";

/** The form of this home's identity, decided once into its store (`homeIdentity`) and never again. */
export const HomeIdentity = defineDoc<{ form?: IdentityForm }>({
	kind: "banda.home-identity",
	version: 1,
	scope: "session",
	initial: () => ({}),
	checkpointWhen: () => true,
});

type Folder = { readonly dev: bigint; readonly ino: bigint; readonly birthtimeNs: bigint; readonly ctimeNs: bigint };

/**
 * The form a folder's identity can take. A birth time of 0 is none. A birth time equal to the change time is none
 * either: it is what a file system without one reports (Linux without statx copies the change time into it), and a
 * folder that has one and changed since it was born never shows it. So "birth" needs a birth time that a later
 * change moved away from, which no file system without birth times can show: a wrong "birth" cannot happen. A folder
 * whose birth and every change fell in one tick of the clock reads "device" though it has a birth time: harmless,
 * as device and inode tell its copies apart all the same.
 */
export function formOf(folder: Folder): IdentityForm {
	return folder.birthtimeNs > 0n && folder.birthtimeNs !== folder.ctimeNs ? "birth" : "device";
}

/** A folder's identity in `form`. */
export function identityOf(folder: Omit<Folder, "ctimeNs">, form: IdentityForm): string {
	return form === "birth" ? `${folder.ino}:${folder.birthtimeNs}` : `${folder.dev}:${folder.ino}`;
}

/**
 * Home `home`'s identity, in the form its store holds; in a store that holds none yet (a new home, or one an earlier
 * build made), decided now, in this commit. Being written in a commit on the home's store, the decision is taken only
 * once the store's own files are in the folder, which changed it after its birth: a home with a birth time decides
 * "birth" wherever the file system's clock told the two apart. A copy carries the decision with its store, and reads
 * its own folder's values in that form, which are not its source's.
 */
export async function homeIdentity(tx: Tx, home: string): Promise<string> {
	const doc = await tx.doc(HomeIdentity);
	const folder = statSync(home, { bigint: true });
	doc.form ??= formOf(folder);
	return identityOf(folder, doc.form);
}

/**
 * Whether the home that reads `identity` wrote a record that names `recorded` as its home: the one rule every kill,
 * sweep and resume reads. A record that names none, or an identity not read, is never own; `path` is this home's
 * path, which an earlier build recorded in place of an identity.
 */
export function ownRecord(recorded: string | undefined, identity: string | undefined, path?: string): boolean {
	if (recorded === undefined) return false;
	return (identity !== undefined && recorded === identity) || (path !== undefined && recorded === path);
}
