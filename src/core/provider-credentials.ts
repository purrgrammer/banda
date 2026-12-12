/**
 * Owner-only provider credentials: one atomic file beside the daemon token, never in the durable store or box. It also
 * holds the label the owner gave each provider account (`./provider-accounts.ts`), keyed like its credential.
 */

import { randomBytes } from "node:crypto";
import { appendFile, mkdir, open, readdir, readFile, readlink, realpath, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { AuthOperationOptions, Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai";
import { ModelsError } from "@earendil-works/pi-ai/models";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { withFileLock } from "./file-lock.ts";
import { MAX_LABEL } from "./provider-accounts.ts";

const pathOf = (home: string) => join(home, "auth", "providers.json");

/** `auth/providers.json`'s schema: credentials by provider id (an account's included), and accounts' labels. */
export const ProvidersFile = Type.Object(
	{
		credentials: Type.Record(
			Type.String({ minLength: 1 }),
			Type.Object(
				{ type: Type.Union([Type.Literal("api_key"), Type.Literal("oauth")]) },
				{ additionalProperties: true },
			),
		),
		accounts: Type.Optional(
			Type.Record(
				Type.String({ minLength: 1 }),
				Type.Object({ label: Type.String({ minLength: 1, maxLength: MAX_LABEL }) }, { additionalProperties: false }),
			),
		),
	},
	{ additionalProperties: false, title: "auth/providers.json" },
);
type Saved = { credentials: Record<string, Credential>; accounts?: Record<string, { label: string }> };
export type ProvidersFile = Static<typeof ProvidersFile>;

/** Where a kill or a thrown failure may fall in a write (test/provider-credentials.faults.test.ts). */
export type CredentialPoint =
	| "credentials:locked"
	| "credentials:changed"
	| "credentials:synced"
	| "credentials:renamed";

/**
 * One line of `auth/refreshes.jsonl`, the record of each change to a stored OAuth credential: what was asked, when, by
 * which process and how it ended. Never a token, a header or a body: `outcome` is `started` (the lock held, the
 * provider about to be asked: a `started` with no end from the same pid is a process that died with the provider's
 * answer), then `ok`, `current` (nothing to do: the credential was fresh by the time the lock was held), `superseded`
 * (a write that skipped the lock had stored a newer one, kept), or the provider's error code (`invalid_grant`,
 * `http_401`, `timeout`, `unknown`, ...).
 */
export const RefreshRecord = Type.Object(
	{
		at: Type.String(),
		provider: Type.String({ minLength: 1 }),
		outcome: Type.String({ minLength: 1 }),
		/** How long the credential had left when its process held the lock: below zero, it had expired. */
		expiresInMs: Type.Number(),
		/** How long the change took, the provider's answer included. */
		ms: Type.Number(),
		pid: Type.Integer(),
	},
	{ additionalProperties: false, title: "auth/refreshes.jsonl" },
);
export type RefreshRecord = Static<typeof RefreshRecord>;

/** The record keeps this much; past it the older half moves to `refreshes.1.jsonl`, written over. */
const RECORD_BYTES = 256 * 1024;

/**
 * Writes to one file, in turn: across processes (and homes) by `providers.lock` at the root of the home the file's real
 * path is in (beside `daemon.lock`, where nothing copies it: src/core/file-lock.ts), so a forked home whose file is a
 * link to another home's waits for that home's daemon too; and in this process by a chain per home, which SQLite would
 * serialize as well, but in call order and without polling. A change reads the file again once both are held, so an
 * OAuth refresh another process made is seen, not repeated.
 */
const chains = new Map<string, Promise<void>>();

export type FileCredentialStoreOptions = {
	readonly hit?: (point: CredentialPoint) => void;
	/** How long a change waits for another process's (default a minute: pi-ai bounds a refresh at 15 s). */
	readonly waitMs?: number;
	/**
	 * Told, outside the lock, what a change or a read says of `providerId`'s sign-in (`SignInSaid`). A failure of the
	 * store's own (the lock, the disk) says nothing. What it throws is never the change's or the read's.
	 */
	readonly signIn?: (providerId: string, said: SignInSaid) => Promise<void>;
};

/**
 * What the store saw of a provider's sign-in: `broken`, its OAuth refresh threw (`refreshFailed`), on the credential
 * that expires at `expires`; else a credential was stored, kept or removed in a change (no `expires`), or a read holds a
 * sign-in that expires at `expires`, which is news only when it is newer than the one whose renewal failed (renewed
 * in another process, a fork, the CLI). Never a token.
 */
export type SignInSaid =
	| { readonly broken: true; readonly expires: number }
	| { readonly broken: false; readonly expires?: number };

export class FileCredentialStore implements CredentialStore {
	readonly home: string;
	readonly #options: FileCredentialStoreOptions;

	constructor(home: string, options: FileCredentialStoreOptions = {}) {
		this.home = home;
		this.#options = options;
	}

	async read(providerId: string, _options?: AuthOperationOptions): Promise<Credential | undefined> {
		const credential = (await this.load()).credentials[providerId];
		// a sign-in held: newer than one whose renewal failed, it puts that right, whoever renewed it
		if (credential?.type === "oauth") await this.tell(providerId, { broken: false, expires: credential.expires });
		return credential;
	}

	async list(_options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
		return Object.entries((await this.load()).credentials).map(([providerId, credential]) => ({
			providerId,
			type: credential.type,
		}));
	}

	/** Every secret held, so what a provider echoes of one reaches nobody (`scrub`). */
	async secrets(): Promise<string[]> {
		return Object.values((await this.load()).credentials).flatMap((credential) =>
			credential.type === "api_key" ? [credential.key ?? ""] : [credential.access, credential.refresh],
		);
	}

	async modify(
		providerId: string,
		fn: (current: Credential | undefined) => Promise<Credential | undefined>,
		options?: AuthOperationOptions,
	): Promise<Credential | undefined> {
		let refused: number | undefined;
		let changed: Credential | undefined;
		try {
			changed = await this.change(providerId, fn, options, (expires) => {
				refused = expires;
			});
		} catch (error) {
			if (refused !== undefined) await this.tell(providerId, { broken: true, expires: refused });
			throw error;
		}
		await this.tell(providerId, { broken: false });
		return changed;
	}

	private change(
		providerId: string,
		fn: (current: Credential | undefined) => Promise<Credential | undefined>,
		options: AuthOperationOptions | undefined,
		refused: (expires: number) => void,
	): Promise<Credential | undefined> {
		return this.exclusive(options?.signal, async (path) => {
			const saved = await this.load();
			const before = saved.credentials[providerId];
			const started = Date.now();
			const record = (outcome: string) =>
				before?.type === "oauth"
					? note(path, {
							at: new Date().toISOString(),
							provider: providerId,
							outcome,
							expiresInMs: before.expires - started,
							ms: Date.now() - started,
							pid: process.pid,
						})
					: Promise.resolve();
			await record("started");
			let next: Credential | undefined;
			try {
				next = await fn(before);
			} catch (error) {
				await record(failureOf(error));
				if (before?.type === "oauth" && refreshFailed(error)) refused(before.expires);
				throw error;
			}
			if (next === undefined) {
				await record("current");
				return before;
			}
			this.#options.hit?.("credentials:changed");
			// read once more: a process that skipped the lock (an earlier build) may have written meanwhile, and its other
			// providers' credentials stay, as does a newer token than this one
			const latest = await this.load();
			const theirs = latest.credentials[providerId];
			if (!isDeepStrictEqual(theirs, before) && newer(theirs, next)) {
				await record("superseded");
				return theirs;
			}
			await this.save(path, { ...latest, credentials: { ...latest.credentials, [providerId]: next } });
			await record("ok");
			return next;
		});
	}

	/** Forget `providerId`'s credential, and its label with it. */
	async delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
		await this.exclusive(options?.signal, async (path) => {
			const saved = await this.load();
			if (saved.credentials[providerId] === undefined && saved.accounts?.[providerId] === undefined) return;
			const { [providerId]: _, ...credentials } = saved.credentials;
			const { [providerId]: __, ...accounts } = saved.accounts ?? {};
			// the last one gone, this home's file goes: a forked home's link, never the file it links to
			if (Object.keys(credentials).length === 0 && Object.keys(accounts).length === 0) {
				await rm(pathOf(this.home), { force: true });
				await syncDirectory(join(this.home, "auth"));
			} else await this.save(path, { credentials, ...(Object.keys(accounts).length === 0 ? {} : { accounts }) });
		});
		await this.tell(providerId, { broken: false });
	}

	/** The labels the owner gave accounts, by provider id. */
	async labels(): Promise<Readonly<Record<string, string>>> {
		return Object.fromEntries(Object.entries((await this.load()).accounts ?? {}).map(([id, { label }]) => [id, label]));
	}

	/** Name the account `providerId` `label`. */
	label(providerId: string, label: string): Promise<void> {
		return this.exclusive(undefined, async (path) => {
			const saved = await this.load();
			await this.save(path, { ...saved, accounts: { ...saved.accounts, [providerId]: { label } } });
		});
	}

	/** Tell `signIn`, outside the lock: bookkeeping never fails a change or a read. */
	private async tell(providerId: string, said: SignInSaid): Promise<void> {
		try {
			await this.#options.signIn?.(providerId, said);
		} catch {}
	}

	/** Run `run` with the file's real path, alone among this process's changes and every other process's. */
	private async exclusive<T>(signal: AbortSignal | undefined, run: (path: string) => Promise<T>): Promise<T> {
		// in call order, so the chain is entered before anything is awaited
		const key = pathOf(this.home);
		const before = chains.get(key) ?? Promise.resolve();
		let release!: () => void;
		const mine = new Promise<void>((resolve) => (release = resolve));
		const chain = before.then(() => mine);
		chains.set(key, chain);
		await before;
		try {
			const path = await realPath(key);
			return await withFileLock(
				lockOf(path),
				async () => {
					this.#options.hit?.("credentials:locked");
					await sweepDrafts(path);
					return await run(path);
				},
				{ signal, ...(this.#options.waitMs === undefined ? {} : { waitMs: this.#options.waitMs }) },
			);
		} finally {
			release();
			if (chains.get(key) === chain) chains.delete(key);
		}
	}

	private async load(): Promise<Saved> {
		let text: string;
		try {
			text = await readFile(pathOf(this.home), "utf8");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return { credentials: {} };
			throw error;
		}
		const value: unknown = JSON.parse(text);
		if (!Value.Check(ProvidersFile, value)) {
			const [first] = Value.Errors(ProvidersFile, value);
			throw new Error(
				`auth/providers.json does not fit its schema${first === undefined ? "" : `: ${first.instancePath} ${first.message}`}`,
			);
		}
		return value as Saved;
	}

	/**
	 * Write `saved` whole to `path`, the real file (a forked home's link is written through, so neither home holds a
	 * refresh token the provider already rotated), on the disk before it returns: the bytes flushed before the rename,
	 * the folder after, so a crash leaves the old file or the new, and never loses a token the provider already gave.
	 */
	private async save(path: string, saved: Saved): Promise<void> {
		const temporary = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
		try {
			const file = await open(temporary, "wx", 0o600);
			try {
				await file.writeFile(`${JSON.stringify(saved, null, "\t")}\n`);
				await file.sync();
			} finally {
				await file.close();
			}
			this.#options.hit?.("credentials:synced");
			await rename(temporary, path);
		} catch (error) {
			// a failed write leaves nothing; a killed one leaves a draft the next change sweeps
			await rm(temporary, { force: true });
			throw error;
		}
		this.#options.hit?.("credentials:renamed");
		await syncDirectory(dirname(path));
	}
}

/**
 * The file's real path: a link (a forked home's) resolved, whether or not the file exists yet. A link to a folder that
 * is gone (the home this fork was made from was removed) is refused: nothing is written outside a home.
 */
async function realPath(path: string): Promise<string> {
	try {
		return await realpath(path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	const target = await readlink(path).catch(() => undefined);
	if (target === undefined) {
		await mkdir(dirname(path), { recursive: true, mode: 0o700 });
		return join(await realpath(dirname(path)), basename(path));
	}
	const file = resolve(dirname(path), target);
	try {
		return join(await realpath(dirname(file)), basename(file));
	} catch {
		throw new Error(
			`auth/providers.json links to ${file}, which is gone: the home this one shares its sign-in with was removed`,
		);
	}
}

/** The lock of the home whose `auth/providers.json` is at `path` (the real path): at its root, copied by nothing. */
export const lockOf = (path: string) => join(dirname(dirname(path)), "providers.lock");

/** Remove what a killed write left beside `path`: a draft whose process is gone. */
async function sweepDrafts(path: string): Promise<void> {
	const name = basename(path);
	for (const entry of await readdir(dirname(path)).catch(() => [])) {
		if (!entry.startsWith(`${name}.`)) continue;
		const pid = Number(/^\.(\d+)\.[0-9a-f]+\.tmp$/.exec(entry.slice(name.length))?.[1]);
		if (Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid && !alive(pid))
			await rm(join(dirname(path), entry), { force: true });
	}
}

/**
 * Whether `error`, thrown by a change's `fn`, is its provider's refresh failing: pi-ai wraps the provider's
 * `oauth.refresh()`, and only that, in a `ModelsError` coded `oauth` inside `modify` (`refreshStoredOAuthCredential`). By
 * where it failed, never by what it says: a lost network and a refused grant look alike here
 * (`./sign-in-trouble.ts` tells them apart by time); an abort, a key or anything of the store's own is not this.
 * test/sign-in-trouble.test.ts holds pi-ai to it.
 */
const refreshFailed = (error: unknown): boolean => error instanceof ModelsError && error.code === "oauth";

/** Whether `theirs` is an OAuth credential that outlives `ours`: a newer token, kept over an older one. */
function newer(theirs: Credential | undefined, ours: Credential): theirs is Credential {
	return theirs?.type === "oauth" && ours.type === "oauth" && theirs.expires > ours.expires;
}

const OAUTH_ERRORS = [
	"invalid_grant",
	"invalid_client",
	"invalid_request",
	"invalid_scope",
	"unauthorized_client",
	"unsupported_grant_type",
	"access_denied",
	"server_error",
	"temporarily_unavailable",
];

/**
 * A failed refresh's code, and nothing else of it: an OAuth error code the provider gave (RFC 6749), else its HTTP status,
 * else a timeout. Messages carry the provider's body, so none of their text is kept beyond a code from this list.
 */
export function failureOf(error: unknown): string {
	try {
		return codeOf(error);
	} catch {
		return "unknown";
	}
}

function codeOf(error: unknown): string {
	const chain: unknown[] = [];
	for (let next = error; next !== undefined && next !== null && chain.length < 8; next = (next as Error).cause)
		chain.push(next);
	const text = chain
		.map((each) => {
			try {
				return each instanceof Error ? each.message : String(each);
			} catch {
				return "";
			}
		})
		.join("\n");
	const code = OAUTH_ERRORS.find((each) => new RegExp(`\\b${each}\\b`).test(text));
	if (code !== undefined) return code;
	const status = /(?:status[=: ]\s*|\()([45]\d\d)\b/.exec(text)?.[1];
	if (status !== undefined) return `http_${status}`;
	if (
		chain.some((each) => each instanceof Error && (each.name === "TimeoutError" || /timed? ?out/i.test(each.message)))
	)
		return "timeout";
	if (chain.some((each) => each instanceof Error && each.name === "AbortError")) return "aborted";
	return "unknown";
}

/** Append `record` beside the credentials it is about; a record that cannot be written never fails the change. */
async function note(path: string, record: RefreshRecord): Promise<void> {
	const file = join(dirname(path), "refreshes.jsonl");
	try {
		if (((await stat(file).catch(() => undefined))?.size ?? 0) > RECORD_BYTES)
			await rename(file, join(dirname(path), "refreshes.1.jsonl"));
		await appendFile(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
	} catch {}
}

async function syncDirectory(directory: string): Promise<void> {
	// Windows does not expose directory fsync through Node; the file itself is flushed before the rename
	if (process.platform === "win32") return;
	const handle = await open(directory, "r");
	try {
		await handle.sync();
	} finally {
		await handle.close();
	}
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}
