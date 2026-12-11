import { execFile, spawn } from "node:child_process";
import {
	lstatSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { mkdir, realpath, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Credential } from "@earendil-works/pi-ai";
import { Value } from "typebox/value";
import { afterEach, describe, expect, it } from "vitest";
import { FileLockTimeout } from "../src/core/file-lock.ts";
import { FileCredentialStore, failureOf, RefreshRecord } from "../src/core/provider-credentials.ts";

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

/** A process that lives until the test ends, and one that is gone: to stand for a lock's holder. */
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
			expect(records.map((record) => record.outcome).sort()).toEqual(["current", "ok"]);
		},
		30_000,
	);

	it("takes over a lock its holder left when it died", async () => {
		const root = home();
		const credentials = new FileCredentialStore(root, { waitMs: 2_000 });
		await credentials.modify("openai", async () => ({ type: "api_key", key: "first" }));
		const lock = join(await realpath(join(root, "auth")), "providers.json.lock");
		const pid = await deadPid();
		writeFileSync(lock, JSON.stringify({ pid, nonce: "0123456789abcdef" }));
		// and the draft and the half-written file a killed process leaves
		writeFileSync(`${lock}.${pid}.0123456789abcdef`, "");
		writeFileSync(join(root, "auth", `providers.json.${pid}.abcd1234.tmp`), "{");
		await credentials.modify("openai", async () => ({ type: "api_key", key: "second" }));
		expect(await credentials.read("openai")).toEqual({ type: "api_key", key: "second" });
		expect(readdirSync(join(root, "auth")).sort()).toEqual(["providers.json"]);
	});

	it("takes over a lock nobody touched, though its process lives (a reused pid)", async () => {
		const root = home();
		const credentials = new FileCredentialStore(root, { waitMs: 2_000 });
		await credentials.modify("openai", async () => ({ type: "api_key", key: "first" }));
		const lock = join(await realpath(join(root, "auth")), "providers.json.lock");
		writeFileSync(lock, JSON.stringify({ pid: process.ppid, nonce: "0123456789abcdef" }));
		const long = new Date(Date.now() - 60_000);
		utimesSync(lock, long, long);
		await credentials.modify("openai", async () => ({ type: "api_key", key: "second" }));
		expect(await credentials.read("openai")).toEqual({ type: "api_key", key: "second" });
	});

	it("waits a bounded time for a holder that lives, then fails without writing", async () => {
		const root = home();
		const credentials = new FileCredentialStore(root, { waitMs: 300 });
		await credentials.modify("openai", async () => ({ type: "api_key", key: "first" }));
		const lock = join(await realpath(join(root, "auth")), "providers.json.lock");
		writeFileSync(lock, JSON.stringify({ pid: process.ppid, nonce: "0123456789abcdef" }));
		await expect(credentials.modify("openai", async () => ({ type: "api_key", key: "second" }))).rejects.toThrow(
			FileLockTimeout,
		);
		const aborted = new AbortController();
		aborted.abort(new Error("gone"));
		await expect(
			credentials.modify("openai", async () => ({ type: "api_key", key: "third" }), { signal: aborted.signal }),
		).rejects.toThrow("gone");
		expect(await credentials.read("openai")).toEqual({ type: "api_key", key: "first" });
	});
});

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
	expect(records).toMatchObject([
		{ provider: "anthropic", outcome: "invalid_grant", pid: process.pid },
		{ provider: "anthropic", outcome: "current" },
		{ provider: "anthropic", outcome: "ok" },
	]);
	expect((records[0] as RefreshRecord).expiresInMs).toBeLessThan(0);
	expect(Date.parse((records[0] as RefreshRecord).at)).toBeGreaterThan(Date.now() - 60_000);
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
