/** The home (DESIGN.md "Home"): `~/.banda`, `--home <dir>` or `BANDA_HOME`. */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ModelRef } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { DEFAULT_SEARCH, SEARCH_NAME } from "./core/search-names.ts";

export function resolveHome(flag?: string): string {
	return flag ?? process.env.BANDA_HOME ?? join(homedir(), ".banda");
}

export type Config = {
	/** The model new chats run with. */
	readonly model: ModelRef;
	/** What one file may weigh, in bytes, wherever it comes from or goes: an upload, a message's file, a document. */
	readonly files?: { readonly maxBytes?: number };
	/** The forges whose git fetches are reads, default the public ones banda lists. */
	readonly egress?: { readonly git?: readonly string[] };
	/**
	 * Where the owner's devices reach the daemon over Iroh (`server/remote.ts`): `reach` is `n0` (the default, n0's
	 * public relays), `loopback` (this computer only) or `off`; `relay` a relay's URL in place of n0's. `BANDA_REMOTE`
	 * overrides `reach`.
	 */
	readonly remote?: { readonly reach?: "n0" | "loopback" | "off"; readonly relay?: string };
	/**
	 * Where `web_search` searches (`searchSetting`): the owner's choice in Settings, which the app writes here. Read
	 * from the file at every search, never from a `Config` read at start, so a change is in effect at once.
	 */
	readonly web?: { readonly search?: { readonly provider?: string } };
};

/**
 * A credential the egress proxy sets for a host: the header and its whole value ("Bearer …"), over https only unless it
 * names `scheme: "http"` (a forge on the owner's own network).
 */
export type EgressCredential = {
	readonly host: string;
	readonly header: string;
	readonly value: string;
	readonly scheme?: "http";
};

/**
 * `<home>/auth/egress.json`: credentials the proxy sets for their hosts, so the box never holds them (DESIGN.md "The
 * box", Network): `{ "credentials": [{ "host", "header", "value", "scheme"? }] }`. Read at every push, so an edit takes effect at
 * the next one. A malformed file sets none, and says why.
 */
export async function egressCredentials(
	home: string,
	log: (line: string) => void = () => {},
): Promise<EgressCredential[]> {
	let text: string;
	try {
		text = await readFile(join(home, "auth", "egress.json"), "utf8");
	} catch {
		return [];
	}
	try {
		const parsed = JSON.parse(text) as { credentials?: unknown };
		const credentials = Array.isArray(parsed.credentials) ? parsed.credentials : [];
		return credentials.flatMap((c: unknown) => {
			const { host, header, value, scheme } = (c ?? {}) as Record<string, unknown>;
			return typeof host === "string" && typeof header === "string" && typeof value === "string" && host !== ""
				? [{ host: host.toLowerCase(), header, value, ...(scheme === "http" ? { scheme: "http" as const } : {}) }]
				: [];
		});
	} catch (error) {
		log(`auth/egress.json: ${(error as Error).message}`);
		return [];
	}
}

/**
 * Keep `credential` in `auth/egress.json`, replacing one for the same host and header: a key the owner let the daemon
 * keep from a page. Written whole and renamed into place, owner-only, so a crash leaves the old file or the new one.
 */
export async function keepEgressCredential(home: string, credential: EgressCredential): Promise<void> {
	const kept = (await egressCredentials(home)).filter(
		(c) => !(c.host === credential.host.toLowerCase() && c.header.toLowerCase() === credential.header.toLowerCase()),
	);
	kept.push({ ...credential, host: credential.host.toLowerCase() });
	await mkdir(join(home, "auth"), { recursive: true, mode: 0o700 });
	const path = join(home, "auth", "egress.json");
	const temporary = `${path}.${process.pid}.tmp`;
	await writeFile(temporary, `${JSON.stringify({ credentials: kept }, null, "\t")}\n`, { mode: 0o600 });
	await rename(temporary, path);
}

/** 50 MB. */
export const DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024;

/** What one file may weigh, from the config; a value that is not a positive whole number of bytes is refused. */
export function maxFileBytes(config: Config): number {
	const value = config.files?.maxBytes;
	if (value === undefined) return DEFAULT_MAX_FILE_BYTES;
	if (!Number.isSafeInteger(value) || value <= 0)
		throw new Error(`config.json: files.maxBytes must be a positive whole number of bytes, not ${value}`);
	return value;
}

/** The model banda runs when config.json names none: not the owner's pick, so first run still asks them. */
export const DEFAULT_MODEL: ModelRef = { provider: "anthropic", modelId: "claude-opus-5-5" };
const DEFAULT_CONFIG: Config = { model: DEFAULT_MODEL };

/** `<home>/config.json`; absent fields take their defaults. */
export async function readConfig(home: string): Promise<Config> {
	let text: string;
	try {
		text = await readFile(join(home, "config.json"), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return DEFAULT_CONFIG;
		throw error;
	}
	return { ...DEFAULT_CONFIG, ...(JSON.parse(text) as Partial<Config>) };
}

/**
 * `web` in config.json, as far as banda reads it: `{ "search": { "provider": "duckduckgo" | "<a search connection's
 * name>" } }`. Checked on every read; what does not fit says nothing.
 */
export const WebSettings = Type.Object({
	search: Type.Optional(Type.Object({ provider: Type.Optional(Type.String({ pattern: SEARCH_NAME })) })),
});

/**
 * config.json is there but the owner's search setting could not be read from it (a permission, too many open files,
 * not JSON, a `web` that does not fit): what they chose is not known, so no search may go anywhere for it. The message
 * says why, in banda's words: never the file's text.
 */
export class SettingUnreadable extends Error {}

/**
 * Where the owner chose to search (`web.search.provider` in config.json): `duckduckgo`, or the name of a search
 * provider's connection. Read from the file each time, so a change is in effect at the next search. Only a file that
 * is not there, or says nothing of `web`, chooses nothing (DuckDuckGo); one that cannot be read throws
 * `SettingUnreadable`, and is never written over for it.
 */
export async function searchSetting(home: string): Promise<string> {
	let text: string;
	try {
		text = await readFile(join(home, "config.json"), "utf8");
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "ENOENT") return DEFAULT_SEARCH;
		throw new SettingUnreadable(`config.json could not be read (${code ?? "unknown error"})`);
	}
	let config: unknown;
	try {
		config = JSON.parse(text);
	} catch {
		throw new SettingUnreadable("config.json is not JSON");
	}
	if (typeof config !== "object" || config === null || Array.isArray(config))
		throw new SettingUnreadable("config.json is not a JSON object");
	const web = (config as { web?: unknown }).web;
	if (web === undefined) return DEFAULT_SEARCH;
	if (!Value.Check(WebSettings, web))
		throw new SettingUnreadable(`config.json: "web" does not say a search provider banda reads`);
	return web.search?.provider ?? DEFAULT_SEARCH;
}

let settingWrites: Promise<unknown> = Promise.resolve();

/** Whether process `pid` is running (one this user may not signal is running too). */
function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** The leftover temporaries a sweep could not remove, by name and why: each said once. */
const unswept = new Set<string>();

/**
 * Remove the `config.json.<pid>.tmp` a process killed between writing and renaming left: only those of a process that
 * is gone, never one a running process may still rename into place. Best effort: what cannot be removed (a directory,
 * a file it may not touch) is left, said once to `log`, and never stops the write.
 */
async function sweepTemporaries(home: string, log: (line: string) => void): Promise<void> {
	let names: string[];
	try {
		names = await readdir(home);
	} catch {
		return;
	}
	for (const name of names) {
		const pid = /^config\.json\.([1-9][0-9]{0,9})\.tmp$/.exec(name)?.[1];
		if (pid === undefined || Number(pid) === process.pid || alive(Number(pid))) continue;
		try {
			await unlink(join(home, name));
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code ?? "unknown error";
			if (code === "ENOENT" || unswept.has(`${name} ${code}`)) continue;
			unswept.add(`${name} ${code}`);
			log(`${name} is left from a write that was stopped, and could not be removed (${code}): remove it by hand`);
		}
	}
}

/**
 * Keep the owner's choice of search provider in config.json, the rest of the file as it was: written whole, on disk,
 * and renamed into place (what a killed write left behind swept first), one write at a time, and only a name `searchSetting` reads back. The default is kept by saying nothing. A file that is not a JSON object is left as
 * it is, and the error says so: it is the owner's to mend.
 */
export function keepSearchSetting(
	home: string,
	provider: string,
	fault: (point: string) => void = () => {},
	log: (line: string) => void = () => {},
): Promise<void> {
	// what is written is what is read: a name the setting does not take would be kept and then never be in effect
	if (!Value.Check(WebSettings, { search: { provider } }))
		return Promise.reject(new Error(`web search cannot be set to "${provider}": it is no search provider's name`));
	const write = settingWrites.then(async () => {
		const path = join(home, "config.json");
		let config: Record<string, unknown> = {};
		let text: string | undefined;
		try {
			text = await readFile(path, "utf8");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
		if (text !== undefined) {
			let parsed: unknown;
			try {
				parsed = JSON.parse(text);
			} catch {
				parsed = undefined;
			}
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
				throw new Error("config.json is not a JSON object: mend it, then choose again");
			config = parsed as Record<string, unknown>;
		}
		const was = config.web;
		const web: Record<string, unknown> =
			typeof was === "object" && was !== null && !Array.isArray(was) ? { ...(was as Record<string, unknown>) } : {};
		if (provider === DEFAULT_SEARCH) delete web.search;
		else web.search = { provider };
		if (Object.keys(web).length === 0) delete config.web;
		else config.web = web;
		await mkdir(home, { recursive: true });
		await sweepTemporaries(home, log);
		const temporary = `${path}.${process.pid}.tmp`;
		const file = await open(temporary, "w", 0o600);
		try {
			await file.writeFile(`${JSON.stringify(config, null, "\t")}\n`);
			await file.sync();
		} finally {
			await file.close();
		}
		fault("search-setting:written");
		await rename(temporary, path);
		// Windows does not expose directory fsync through Node; the file itself is flushed before the rename.
		if (process.platform === "win32") return;
		const directory = await open(home, "r");
		try {
			await directory.sync();
		} finally {
			await directory.close();
		}
	});
	settingWrites = write.catch(() => undefined);
	return write;
}

/** `<home>/daemon.json`: the running daemon's pid, and once it listens, its port and token. Owner-only. */
export type DaemonFile = { readonly pid: number; readonly port?: number; readonly token?: string };

export const daemonFile = (home: string) => join(home, "daemon.json");

export async function readDaemonFile(home: string): Promise<DaemonFile | undefined> {
	try {
		return JSON.parse(await readFile(daemonFile(home), "utf8")) as DaemonFile;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

/**
 * `<home>/auth/token`: the owner's token for the daemon's API, made on first use and kept, so a restart does not sign
 * the browser out. Deleting the file rotates it at the next start. Owner-only.
 */
export async function ownerToken(home: string): Promise<string> {
	const path = join(home, "auth", "token");
	try {
		const token = (await readFile(path, "utf8")).trim();
		if (/^[\w-]{43}$/.test(token)) return token;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	await mkdir(join(home, "auth"), { recursive: true, mode: 0o700 });
	const token = randomBytes(32).toString("base64url");
	await writeFile(path, `${token}\n`, { mode: 0o600 });
	return token;
}

/** A stable installation ID for provider sign-in flows. It is not a credential. */
export async function deviceId(home: string): Promise<string> {
	const path = join(home, "auth", "device-id");
	try {
		const id = (await readFile(path, "utf8")).trim();
		if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return id;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	await mkdir(join(home, "auth"), { recursive: true, mode: 0o700 });
	const id = randomUUID();
	await writeFile(path, `${id}\n`, { mode: 0o600 });
	return id;
}

/** The web UI's link. The token rides in the fragment, which the browser never sends; the UI keeps it and drops it. */
export const webLink = (port: number, token: string) => `http://127.0.0.1:${port}/#token=${token}`;
