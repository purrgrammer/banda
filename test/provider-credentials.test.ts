import { type ChildProcess, execFile, spawn } from "node:child_process";
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { mkdir, open, realpath, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { Credential } from "@earendil-works/pi-ai";
import { Value } from "typebox/value";
import { afterEach, describe, expect, it, vi } from "vitest";
import { backupHome } from "../src/core/backup.ts";
import { FileLockTimeout } from "../src/core/file-lock.ts";
import { FileCredentialStore, failureOf, lockOf, RefreshRecord } from "../src/core/provider-credentials.ts";

const homes: string[] = [];
const home = () => {
	const next = mkdtempSync(join(tmpdir(), "banda-providers-"));
	homes.push(next);
	return next;
};
afterEach(() => {
	for (const next of homes.splice(0)) rmSync(next, { recursive: true, force: true });
});

it("keeps provider credentials atomically while listing only their non-secret status", async () => {
	const root = home();
	const credentials = new FileCredentialStore(root);
	await credentials.modify("openai", async () => ({ type: "api_key", key: "sk-not-in-status" }));
	expect(await credentials.list()).toEqual([{ providerId: "openai", type: "api_key" }]);
	expect(await credentials.read("openai")).toEqual({ type: "api_key", key: "sk-not-in-status" });
	expect(readFileSync(join(root, "auth", "providers.json"), "utf8")).toContain("sk-not-in-status");
	await credentials.delete("openai");
	expect(await credentials.list()).toEqual([]);
});

it("serializes provider refreshes", async () => {
	const credentials = new FileCredentialStore(home());
	await credentials.modify("openai", async () => ({ type: "api_key", key: "first" }));
	const suffix = (current: Awaited<ReturnType<typeof credentials.read>>) =>
		current?.type === "api_key" ? current.key : undefined;
	const one = credentials.modify("openai", async (current) => ({ type: "api_key", key: `${suffix(current)}-one` }));
	const two = credentials.modify("openai", async (current) => ({ type: "api_key", key: `${suffix(current)}-two` }));
	await Promise.all([one, two]);
	expect(await credentials.read("openai")).toEqual({ type: "api_key", key: "first-one-two" });
});

const run = (args: readonly string[]) =>
	new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
		execFile(process.execPath, args, { encoding: "utf8", timeout: 30_000 }, (error, stdout, stderr) =>
			resolve({ code: error === null ? 0 : ((error as { code?: number }).code ?? 1), stdout, stderr }),
		);
	});

const expired = (refresh: string): Credential => ({ type: "oauth", access: "old", refresh, expires: Date.now() - 1 });

/** A process that is gone, to stand for a killed writer. */
const deadPid = async () => {
	const child = spawn(process.execPath, ["-e", ""]);
	await new Promise((resolve) => child.once("exit", resolve));
	return child.pid as number;
};

describe("across processes", () => {
	it.each([
		["the same file", false],
		["a forked home's link to it", true],
	])(
		"refreshes once and loses no write when two processes change %s at once",
		async (_, linked) => {
			const root = home();
			await new FileCredentialStore(root).modify("anthropic", async () => expired("r0"));
			const other = home();
			if (linked) {
				await mkdir(join(other, "auth"), { recursive: true });
				await symlink(await realpath(join(root, "auth", "providers.json")), join(other, "auth", "providers.json"));
			}
			const provider = home();
			const go = join(provider, "go");
			const started = [
				run(["test/fixtures/credential-refresh.ts", root, provider, go, "openai"]),
				run(["test/fixtures/credential-refresh.ts", linked ? other : root, provider, go, "google"]),
			];
			await new Promise((resolve) => setTimeout(resolve, 300));
			writeFileSync(go, "");
			const results = await Promise.all(started);
			for (const result of results) expect(result.stderr).toBe("");
			expect(results.map((result) => result.code)).toEqual([0, 0]);
			// one refresh at the provider; both processes hold the token it issued
			expect(readdirSync(provider).filter((name) => name.startsWith("issued-"))).toHaveLength(1);
			for (const result of results) expect(JSON.parse(result.stdout).refreshed.refresh).toBe("r0+");
			const stored = JSON.parse(readFileSync(join(root, "auth", "providers.json"), "utf8"));
			expect(stored.credentials.anthropic.refresh).toBe("r0+");
			expect(stored.credentials.openai).toEqual({ type: "api_key", key: "openai-key" });
			expect(stored.credentials.google).toEqual({ type: "api_key", key: "google-key" });
			if (linked) expect(lstatSync(join(other, "auth", "providers.json")).isSymbolicLink()).toBe(true);
			const records = readFileSync(join(root, "auth", "refreshes.jsonl"), "utf8")
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line));
			expect(records.map((record) => record.outcome).sort()).toEqual(["current", "ok", "started", "started"]);
		},
		30_000,
	);

	it("goes on at once, drafts swept, when the lock's holder was killed inside it", async () => {
		const root = home();
		const credentials = new FileCredentialStore(root, { waitMs: 10_000 });
		await credentials.modify("openai", async () => ({ type: "api_key", key: "first" }));
		const holder = await holding(root, 300);
		const pid = await deadPid();
		// what a killed write left: the dead process's draft, swept; the lock file itself stays
		writeFileSync(join(root, "auth", `providers.json.${pid}.abcd1234.tmp`), "{");
		const started = Date.now();
		await credentials.modify("openai", async () => ({ type: "api_key", key: "second" }));
		// the holder held the lock until it died, and nobody waited past that
		expect(Date.now() - started).toBeGreaterThanOrEqual(200);
		expect(holder.signalCode).toBe("SIGKILL");
		expect(await credentials.read("openai")).toEqual({ type: "api_key", key: "second" });
		expect(readdirSync(join(root, "auth")).sort()).toEqual(["providers.json"]);
		// the lock is at the home's root, beside daemon.lock, where nothing copies it
		expect(readdirSync(root).sort()).toEqual(["auth", "providers.lock"]);
	});

	it("waits a bounded time for a holder that lives, then fails without writing", async () => {
		const root = home();
		const credentials = new FileCredentialStore(root, { waitMs: 300 });
		await credentials.modify("openai", async () => ({ type: "api_key", key: "first" }));
		const holder = await holding(root, 60_000);
		try {
			await expect(credentials.modify("openai", async () => ({ type: "api_key", key: "second" }))).rejects.toThrow(
				FileLockTimeout,
			);
			const aborted = new AbortController();
			aborted.abort(new Error("gone"));
			await expect(
				credentials.modify("openai", async () => ({ type: "api_key", key: "third" }), { signal: aborted.signal }),
			).rejects.toThrow("gone");
			const abortedLater = new AbortController();
			setTimeout(() => abortedLater.abort(new Error("gone later")), 50);
			await expect(
				credentials.modify("openai", async () => ({ type: "api_key", key: "fourth" }), {
					signal: abortedLater.signal,
				}),
			).rejects.toThrow("gone later");
			expect(await credentials.read("openai")).toEqual({ type: "api_key", key: "first" });
		} finally {
			holder.kill("SIGKILL");
		}
		await new Promise((resolve) => holder.once("exit", resolve));
		await credentials.modify("openai", async () => ({ type: "api_key", key: "fifth" }));
		expect(await credentials.read("openai")).toEqual({ type: "api_key", key: "fifth" });
	});

	it("refuses a forked home whose source is gone rather than write outside any home", async () => {
		const fork = home();
		const gone = join(fork, "was-the-source");
		await mkdir(join(fork, "auth"), { recursive: true });
		await symlink(join(gone, "auth", "providers.json"), join(fork, "auth", "providers.json"));
		const credentials = new FileCredentialStore(fork);
		expect(await credentials.read("openai")).toBeUndefined();
		await expect(credentials.modify("openai", async () => ({ type: "api_key", key: "k" }))).rejects.toThrow(/gone/);
		expect(existsSync(gone)).toBe(false);
		expect(lstatSync(join(fork, "auth", "providers.json")).isSymbolicLink()).toBe(true);
		expect(readdirSync(join(fork, "auth"))).toEqual(["providers.json"]);
	});
});

/** A process that holds the credentials lock of `root` for `ms`, then kills itself inside it; resolves once it holds it. */
async function holding(root: string, ms: number): Promise<ChildProcess> {
	const code = `import { FileCredentialStore } from ${JSON.stringify(resolve("src/core/provider-credentials.ts"))};
await new FileCredentialStore(${JSON.stringify(root)}).modify("openai", async () => {
	console.log("holding");
	await new Promise((resolve) => setTimeout(resolve, ${ms}));
	process.kill(process.pid, "SIGKILL");
	return undefined;
});`;
	const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
	await new Promise((resolve) => child.stdout.once("data", resolve));
	return child;
}

it("never writes an older token over a newer one a process that skipped the lock stored meanwhile", async () => {
	const root = home();
	const file = join(root, "auth", "providers.json");
	const credentials = new FileCredentialStore(root);
	await credentials.modify("anthropic", async () => expired("r0"));
	const newer: Credential = { type: "oauth", access: "theirs", refresh: "r1", expires: Date.now() + 7_200_000 };
	const result = await credentials.modify("anthropic", async () => {
		// an earlier build's daemon, which takes no lock, refreshes and writes the whole file meanwhile
		writeFileSync(file, JSON.stringify({ credentials: { anthropic: newer, openai: { type: "api_key", key: "k" } } }));
		return { type: "oauth", access: "ours", refresh: "r1-other", expires: Date.now() + 3_600_000 };
	});
	expect(result).toEqual(newer);
	expect(await credentials.read("anthropic")).toEqual(newer);
	// and what it wrote of other providers stays, whichever token is kept
	await credentials.modify("anthropic", async () => {
		writeFileSync(file, JSON.stringify({ credentials: { anthropic: newer, google: { type: "api_key", key: "g" } } }));
		return { ...newer, refresh: "r2", expires: newer.expires + 1 };
	});
	expect(await credentials.read("google")).toEqual({ type: "api_key", key: "g" });
	expect(await credentials.read("anthropic")).toMatchObject({ refresh: "r2" });
});

it("records each OAuth refresh with its outcome and never a token", async () => {
	const root = home();
	const credentials = new FileCredentialStore(root);
	await credentials.modify("anthropic", async () => ({ ...expired("secret-refresh"), access: "secret-access" }));
	await credentials
		.modify("anthropic", async () => {
			throw new Error(
				'Anthropic token refresh failed. url=https://x; details=status=400; body={"error":"invalid_grant","error_description":"secret-body"}',
			);
		})
		.catch(() => {});
	await credentials.modify("anthropic", async () => undefined);
	await credentials.modify("anthropic", async () => ({ ...expired("secret-next"), expires: Date.now() + 60_000 }));
	// an API key's write is no refresh
	await credentials.modify("openai", async () => ({ type: "api_key", key: "secret-key" }));
	const text = readFileSync(join(root, "auth", "refreshes.jsonl"), "utf8");
	expect(text).not.toMatch(/secret|https|Bearer/);
	const records = text
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line) as unknown);
	for (const record of records) expect(Value.Check(RefreshRecord, record)).toBe(true);
	// a refresh starts on record before the provider is asked: a start with no end is a process that died with the answer
	expect(records).toMatchObject([
		{ provider: "anthropic", outcome: "started", pid: process.pid },
		{ provider: "anthropic", outcome: "invalid_grant", pid: process.pid },
		{ provider: "anthropic", outcome: "started" },
		{ provider: "anthropic", outcome: "current" },
		{ provider: "anthropic", outcome: "started" },
		{ provider: "anthropic", outcome: "ok" },
	]);
	expect((records[1] as RefreshRecord).expiresInMs).toBeLessThan(0);
	expect(Date.parse((records[1] as RefreshRecord).at)).toBeGreaterThan(Date.now() - 60_000);
	expect(statSync(join(root, "auth", "refreshes.jsonl")).mode & 0o777).toBe(0o600);
});

it("names a failed refresh by its code alone", () => {
	expect(failureOf(new Error("outer", { cause: new Error('x (400): {"error":"invalid_grant"}') }))).toBe(
		"invalid_grant",
	);
	expect(failureOf(new Error("OpenAI Codex token refresh failed (401): Unauthorized"))).toBe("http_401");
	expect(failureOf(new Error("HTTP request failed. status=503; url=u; body=b"))).toBe("http_503");
	expect(failureOf(new DOMException("The operation was aborted due to timeout", "TimeoutError"))).toBe("timeout");
	expect(failureOf(new Error("socket hang up"))).toBe("unknown");
	// and never throws, whatever it is given
	const hostile = new Error("x");
	hostile.cause = {
		toString: () => {
			throw new Error("no");
		},
	};
	expect(failureOf(hostile)).toBe("unknown");
	const cyclic = new Error("a");
	cyclic.cause = cyclic;
	expect(failureOf(cyclic)).toBe("unknown");
	expect(failureOf(Object.create(null))).toBe("unknown");
	const trap = new Error("x");
	Object.defineProperty(trap, "cause", {
		get() {
			throw new Error("no cause for you");
		},
	});
	expect(failureOf(trap)).toBe("unknown");
});

it("rolls the record over past its cap, keeping the older half once", async () => {
	const root = home();
	const credentials = new FileCredentialStore(root);
	await credentials.modify("anthropic", async () => expired("r"));
	const file = join(root, "auth", "refreshes.jsonl");
	writeFileSync(file, "x".repeat(256 * 1024 + 1));
	await credentials.modify("anthropic", async () => undefined);
	expect(statSync(join(root, "auth", "refreshes.1.jsonl")).size).toBe(256 * 1024 + 1);
	expect(
		readFileSync(file, "utf8")
			.split("\n")
			.filter((line) => line !== ""),
	).toHaveLength(2);
});

// This pins the calls and their order against the real file: fsync of the draft while providers.json still holds the
// old credential, then of the folder once it holds the new. Durability itself (what survives a power loss) is not
// something a test on a running kernel can see.
it("calls fsync on the draft before the rename and on the folder after it", async () => {
	const root = home();
	const file = join(root, "auth", "providers.json");
	const credentials = new FileCredentialStore(root);
	await credentials.modify("openai", async () => ({ type: "api_key", key: "old" }));
	const synced: string[] = [];
	const probe = await open(join(root, "probe"), "w");
	const sync = vi.spyOn(Object.getPrototypeOf(probe) as { sync: () => Promise<void> }, "sync");
	await probe.close();
	sync.mockImplementation(async function (this: unknown) {
		synced.push(readFileSync(file, "utf8").includes('"new"') ? "after rename" : "before rename");
	});
	try {
		await credentials.modify("openai", async () => ({ type: "api_key", key: "new" }));
	} finally {
		sync.mockRestore();
	}
	expect(synced).toEqual(["before rename", "after rename"]);
});

it("keeps the lock while the daemon backs its home up in the same process", async () => {
	// POSIX lets every lock a process holds on a file go when the process closes any descriptor of it: a backup that
	// copied the lock file would let a second process in. The lock lives where a backup copies by name, not by tree.
	const root = home();
	const credentials = new FileCredentialStore(root);
	await credentials.modify("openai", async () => ({ type: "api_key", key: "k" }));
	writeFileSync(join(root, "format"), "1\n");
	writeFileSync(join(root, "durable.db"), "");
	const other = () =>
		run([
			"--input-type=module",
			"-e",
			`import { FileCredentialStore } from ${JSON.stringify(resolve("src/core/provider-credentials.ts"))};
try {
	await new FileCredentialStore(${JSON.stringify(root)}, { waitMs: 800 }).modify("google", async () => ({ type: "api_key", key: "g" }));
	console.log("entered");
} catch (error) {
	console.log(error.name);
}`,
		]);
	await credentials.modify("openai", async (current) => {
		await backupHome(root, join(root, "..", `${basename(root)}-backup`));
		expect((await other()).stdout.trim()).toBe("FileLockTimeout");
		return current;
	});
	expect(await credentials.read("google")).toBeUndefined();
	rmSync(join(root, "..", `${basename(root)}-backup`), { recursive: true, force: true });
});

it("refuses a lock file it cannot lock with, naming it", async () => {
	const root = home();
	const credentials = new FileCredentialStore(root, { waitMs: 300 });
	await credentials.modify("openai", async () => ({ type: "api_key", key: "k" }));
	const lock = lockOf(join(root, "auth", "providers.json"));
	// a lock file an earlier build wrote as text
	writeFileSync(lock, "{}");
	await expect(credentials.modify("openai", async () => ({ type: "api_key", key: "x" }))).rejects.toThrow(
		/providers\.lock cannot be used as a lock: .*not a database/,
	);
	// one nobody can write: SQLite would open it read-only, and a read-only transaction excludes nobody
	writeFileSync(lock, "");
	chmodSync(lock, 0o400);
	await expect(credentials.modify("openai", async () => ({ type: "api_key", key: "x" }))).rejects.toThrow(
		/providers\.lock cannot be used as a lock: .*EACCES/,
	);
	expect(await credentials.read("openai")).toEqual({ type: "api_key", key: "k" });
});

it("keeps a re-login the owner made over a token that would outlive it", async () => {
	const root = home();
	const credentials = new FileCredentialStore(root);
	const far: Credential = { type: "oauth", access: "a", refresh: "r-far", expires: Date.now() + 7_200_000 };
	await credentials.modify("anthropic", async () => far);
	// nothing changed the file meanwhile: what fn returns is the owner's wish, however soon it expires
	const relogin: Credential = { type: "oauth", access: "b", refresh: "r-new", expires: Date.now() + 3_600_000 };
	expect(await credentials.modify("anthropic", async () => relogin)).toEqual(relogin);
	expect(await credentials.read("anthropic")).toEqual(relogin);
});

it("drops only a forked home's link when its last credential goes", async () => {
	const root = home();
	await new FileCredentialStore(root).modify("openai", async () => ({ type: "api_key", key: "k" }));
	const fork = home();
	await mkdir(join(fork, "auth"), { recursive: true });
	await symlink(await realpath(join(root, "auth", "providers.json")), join(fork, "auth", "providers.json"));
	await new FileCredentialStore(fork).delete("openai");
	expect(readdirSync(join(fork, "auth"))).toEqual([]);
	expect(await new FileCredentialStore(root).read("openai")).toEqual({ type: "api_key", key: "k" });
});
