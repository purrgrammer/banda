/**
 * A lock one file shares across processes on this computer: a lock file beside it, created whole in one step (a hard
 * link to a file already written), naming the process that holds it. A holder that died, or stopped touching its lock,
 * leaves a lock the next one takes over; a holder that lives is waited for, a bounded time.
 */

import { randomBytes } from "node:crypto";
import { link, readFile, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";

export type FileLockOptions = {
	/** How long to wait for a holder that lives before giving up. */
	readonly waitMs?: number;
	/** A lock untouched this long is its holder's no longer, whatever its process: a holder touches it a third as often. */
	readonly staleMs?: number;
	/** Gives up waiting; never cuts short `run` once the lock is held. */
	readonly signal?: AbortSignal;
};

/** Waited for a holder that lives, and gave up. */
export class FileLockTimeout extends Error {
	override name = "FileLockTimeout";
}

const WAIT_MS = 60_000;
const STALE_MS = 30_000;

/** Run `run` holding the lock at `lockPath`: no other process's run under the same path overlaps it. */
export async function withFileLock<T>(
	lockPath: string,
	run: () => Promise<T>,
	options: FileLockOptions = {},
): Promise<T> {
	const staleMs = options.staleMs ?? STALE_MS;
	const mine = await acquire(lockPath, options.waitMs ?? WAIT_MS, staleMs, options.signal);
	const touch = setInterval(() => {
		const now = new Date();
		utimes(lockPath, now, now).catch(() => {});
	}, staleMs / 3);
	touch.unref();
	try {
		return await run();
	} finally {
		clearInterval(touch);
		await release(lockPath, mine);
	}
}

/** What a holder writes in its lock: its process, and a word of its own so it knows its lock from a later one. */
type Holder = { readonly pid: number; readonly nonce: string };

/** The locks this process holds, by their word: a lock naming this process but none of these was a dead one's. */
const held = new Set<string>();

async function acquire(lockPath: string, waitMs: number, staleMs: number, signal?: AbortSignal): Promise<string> {
	const nonce = randomBytes(8).toString("hex");
	const text = JSON.stringify({ pid: process.pid, nonce } satisfies Holder);
	const deadline = Date.now() + waitMs;
	for (;;) {
		signal?.throwIfAborted();
		const draft = `${lockPath}.${process.pid}.${nonce}`;
		await writeFile(draft, text, { flag: "wx", mode: 0o600 });
		try {
			await link(draft, lockPath);
			held.add(nonce);
			return text;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		} finally {
			await unlink(draft).catch(() => {});
		}
		const seen = await inspect(lockPath);
		if (seen !== undefined && stale(seen, staleMs)) {
			await takeOver(lockPath, seen.text);
			continue;
		}
		if (Date.now() >= deadline)
			throw new FileLockTimeout(
				`${lockPath} is held by process ${seen?.holder?.pid ?? "unknown"}; waited ${Math.round(waitMs / 1000)}s`,
			);
		await pause(25 + Math.random() * 50, signal);
	}
}

type Seen = { readonly text: string; readonly holder: Holder | undefined; readonly touched: number };

async function inspect(lockPath: string): Promise<Seen | undefined> {
	try {
		const [text, info] = await Promise.all([readFile(lockPath, "utf8"), stat(lockPath)]);
		return { text, holder: parse(text), touched: info.mtimeMs };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

function parse(text: string): Holder | undefined {
	try {
		const value = JSON.parse(text) as Partial<Holder>;
		return typeof value.pid === "number" && typeof value.nonce === "string"
			? { pid: value.pid, nonce: value.nonce }
			: undefined;
	} catch {
		return undefined;
	}
}

/** A lock no live holder keeps: its process is gone, it is this process's from before, or nobody touched it. */
function stale(seen: Seen, staleMs: number): boolean {
	if (Date.now() - seen.touched > staleMs) return true;
	if (seen.holder === undefined) return false;
	if (seen.holder.pid === process.pid) return !held.has(seen.holder.nonce);
	return !alive(seen.holder.pid);
}

/**
 * Remove the lock that read `text`, and only that one: it leaves under a name of this process's first, and if what
 * left is not what was judged stale (another took it over and a third locked it meanwhile), it goes back.
 */
async function takeOver(lockPath: string, text: string): Promise<void> {
	const grave = `${lockPath}.stale.${process.pid}.${randomBytes(4).toString("hex")}`;
	try {
		await rename(lockPath, grave);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}
	if ((await readFile(grave, "utf8")) !== text) await link(grave, lockPath).catch(() => {});
	await unlink(grave).catch(() => {});
}

async function release(lockPath: string, text: string): Promise<void> {
	const holder = parse(text);
	if (holder !== undefined) held.delete(holder.nonce);
	const seen = await inspect(lockPath).catch(() => undefined);
	// a lock taken over from under a holder that stalled is the new holder's: it stays
	if (seen?.text === text) await takeOver(lockPath, text);
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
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
