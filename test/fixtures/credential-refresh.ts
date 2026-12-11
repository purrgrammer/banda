/**
 * A process that refreshes a stored OAuth credential the way pi-ai does (`refreshStoredOAuthCredential`: inside
 * `modify`, the expiry checked again once the lock is held) against a fake provider that rotates its refresh token:
 * a token spent twice answers `invalid_grant`. Run with `node test/fixtures/credential-refresh.ts <home> <provider dir>
 * <go file> <other provider id>`; it waits for the go file so every process starts at once, refreshes, and writes a
 * credential of its own under `<other provider id>`, then prints what it stored as JSON.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Credential } from "@earendil-works/pi-ai";
import { FileCredentialStore } from "../../src/core/provider-credentials.ts";

const [home, provider, go, other] = process.argv.slice(2) as [string, string, string, string];

/** The fake provider's token endpoint: spends `refresh` once, atomically across processes, and issues the next. */
export async function rotate(directory: string, refresh: string): Promise<Credential> {
	try {
		await mkdir(join(directory, `spent-${refresh}`));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST")
			throw new Error(`token refresh failed (400): {"error":"invalid_grant","error_description":"reused"}`);
		throw error;
	}
	// a provider takes a while to answer: long enough for another process to read the same expired credential
	await new Promise((resolve) => setTimeout(resolve, 200));
	const next = `${refresh}+`;
	await writeFile(join(directory, `issued-${Date.now()}-${process.pid}`), next);
	return { type: "oauth", access: `access-${next}`, refresh: next, expires: Date.now() + 3_600_000 };
}

if (process.argv[1]?.endsWith("credential-refresh.ts")) {
	while (!existsSync(go)) await new Promise((resolve) => setTimeout(resolve, 5));
	const store = new FileCredentialStore(home);
	const expiresSoon = (credential: Credential) =>
		credential.type === "oauth" && Date.now() + 300_000 >= credential.expires;
	const [refreshed] = await Promise.all([
		store.modify("anthropic", async (current) => {
			if (current?.type !== "oauth" || !expiresSoon(current)) return undefined;
			return rotate(provider, current.refresh);
		}),
		store.modify(other, async () => ({ type: "api_key", key: `${other}-key` })),
	]);
	console.log(
		JSON.stringify({ refreshed, file: JSON.parse(await readFile(join(home, "auth", "providers.json"), "utf8")) }),
	);
}
