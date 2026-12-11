/**
 * A lock one file shares across the processes on this computer: an SQLite database beside it, the same mechanism the
 * daemon holds its home with (`daemon.lock`). A write transaction on it is the kernel's own file lock (fcntl on macOS
 * and Linux, LockFileEx on Windows): held by one process at a time, and let go the instant that process ends, however
 * it ends. Nothing to detect, touch or take over, so no clock, pid or heartbeat decides who holds it. Windows holds it
 * the same way (SQLite locks with LockFileEx there). A home on a network share whose locks lie would fool SQLite as it
 * fools everything else; a home is local.
 */

import { DatabaseSync } from "node:sqlite";

export type FileLockOptions = {
	/** How long to wait for a holder before giving up. */
	readonly waitMs?: number;
	/** Gives up waiting; never cuts short `run` once the lock is held. */
	readonly signal?: AbortSignal;
};

/** Waited for a holder, and gave up. */
export class FileLockTimeout extends Error {
	override name = "FileLockTimeout";
}

const WAIT_MS = 60_000;
const SQLITE_BUSY = 5;

/**
 * Run `run` holding the lock at `lockPath`: no other process's run under the same path overlaps it. Waiting never
 * blocks the event loop: each attempt returns at once, and the wait between attempts is a timer.
 */
export async function withFileLock<T>(
	lockPath: string,
	run: () => Promise<T>,
	options: FileLockOptions = {},
): Promise<T> {
	const db = await acquire(lockPath, options.waitMs ?? WAIT_MS, options.signal);
	try {
		return await run();
	} finally {
		// the transaction wrote nothing; closing lets the lock go even if the rollback did not run
		try {
			db.exec("ROLLBACK");
		} catch {}
		db.close();
	}
}

async function acquire(lockPath: string, waitMs: number, signal?: AbortSignal): Promise<DatabaseSync> {
	const deadline = Date.now() + waitMs;
	for (;;) {
		signal?.throwIfAborted();
		const db = new DatabaseSync(lockPath, { timeout: 0 });
		try {
			// nothing is ever committed, so the file stays empty, and no journal file is left by a process killed inside
			db.exec("PRAGMA journal_mode = MEMORY; BEGIN IMMEDIATE;");
			return db;
		} catch (error) {
			db.close();
			if ((error as { errcode?: number }).errcode !== SQLITE_BUSY) throw error;
		}
		if (Date.now() >= deadline)
			throw new FileLockTimeout(`${lockPath} is held by another process; waited ${Math.round(waitMs / 1000)}s`);
		await pause(10 + Math.random() * 40, signal);
	}
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", stop);
			resolve();
		}, ms);
		const stop = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		signal?.addEventListener("abort", stop, { once: true });
	});
}
