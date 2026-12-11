import { statSync } from "node:fs";
import { defineDoc, type Tx } from "@earendil-works/pi-durable";

/**
 * The identity of a home, read from its folder in the file system, never written: its inode and birth time, or (where
 * no birth time can be trusted) its device and inode, in the form its store decided once (`homeIdentity`). A copy of
 * the folder has another: a fork, a backup restored (beside the original, in its place or on another computer), a
 * `cp -a`, or a copy moved back where the original was. A move within its volume and a link to it keep it, and so does
 * a volume mounted again in the birth form, which leaves the device number out.
 *
 * Known limits. A copy made below the file system (a clone of the whole volume, a cloned machine, a Docker image's
 * layer) keeps inode and birth time, and with them the identity: it is taken for the home itself. On APFS, setting the
 * folder's times to an older date (`touch -t`) moves its birth time, so the home reads as another from then on. A home
 * in the device form reads as another if its volume is numbered anew when mounted again (some removable disks). Each
 * fails safe: what it left running is not killed, and native resume is lost once.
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
 * once the store's own files are in the folder: a new folder's first moment, its birth time still its change time,
 * is over by then, so a home with a birth time decides "birth". A copy carries the decision with its store, and reads
 * its own folder's values in that form, which are not its source's.
 */
export async function homeIdentity(tx: Tx, home: string): Promise<string> {
	const doc = await tx.doc(HomeIdentity);
	const folder = statSync(home, { bigint: true });
	doc.form ??= formOf(folder);
	return identityOf(folder, doc.form);
}
