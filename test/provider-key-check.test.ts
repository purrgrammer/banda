/**
 * A provider's key is checked when it is saved, against a fake provider on loopback (never a real one, never a real
 * key): one that accepts it, refuses it (401 and 403), never answers, or is not there at all. A refused key is not
 * kept; one that could not be checked is kept and said to be unchecked, never called wrong; the key appears in no
 * answer, view or log.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createModels, fauxProvider } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import { checkKey, KEY_ROUTES } from "../src/core/check-key.ts";
import { KEY_REFUSED_STATUS, type KeyCheck, keyCheckWords } from "../src/core/key-check.ts";
import { FileCredentialStore } from "../src/core/provider-credentials.ts";
import { BadRequest } from "../src/server/http.ts";
import type { Area, Deps } from "../src/server/routes/area.ts";
import { providersArea } from "../src/server/routes/providers.ts";
import { tempHome } from "./helpers.ts";

const KEY = "gsk_fake-key-for-tests-0123456789";

type Seen = { readonly path: string; readonly authorization: string | undefined };

/** A fake provider: answers each request as `answer` says, and keeps what it was asked. */
async function fakeProvider(answer: (request: IncomingMessage, response: ServerResponse) => void) {
	const seen: Seen[] = [];
	const server: Server = createServer((request, response) => {
		seen.push({ path: request.url ?? "", authorization: request.headers.authorization });
		answer(request, response);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/openai/v1`;
	return {
		url,
		seen,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}
const status = (code: number) => (_: IncomingMessage, response: ServerResponse) =>
	response.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify({ data: [] }));

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const close of closing.splice(0)) await close();
});

/** The providers area over a Groq whose address is `baseUrl`, taking a key as pi-ai's key logins do. */
async function start(baseUrl: string, timeoutMs = 300) {
	const home = await tempHome();
	const credentials = new FileCredentialStore(home);
	const models = createModels({ credentials });
	const groq = fauxProvider({ provider: "groq", models: [{ id: "openai/gpt-oss-20b" }] });
	models.setProvider({
		...groq.provider,
		name: "Groq",
		baseUrl,
		auth: {
			apiKey: {
				name: "Groq key",
				login: async ({ prompt }: { prompt: (ask: { type: "secret"; message: string }) => Promise<string> }) => ({
					type: "api_key" as const,
					key: await prompt({ type: "secret", message: "Key" }),
				}),
				resolve: async ({ credential }: { credential?: { key?: string } }) =>
					credential?.key ? { auth: { apiKey: credential.key }, source: "stored credential" } : undefined,
			},
		},
	} as never);
	const logged: string[] = [];
	const area: Area = providersArea({ keyCheck: { timeoutMs } }).start!({
		home,
		models,
		changed: () => {},
		log: (line: string) => logged.push(line),
	} as unknown as Deps);
	const call = async (method: string, path: string, body: Record<string, unknown> = {}) => {
		const reply = await area.route!({
			method,
			path,
			url: new URL(`http://127.0.0.1/api${path}`),
			api: 1,
			json: async () => body,
			signal: new AbortController().signal,
		});
		if (reply === undefined || !("body" in reply)) throw new Error(`no answer for ${method} ${path}`);
		return reply.body as Record<string, unknown>;
	};
	/** Save the key as the app does (without using it: this area alone has no band to move). */
	const save = () => call("POST", "/providers/groq", { type: "api_key", key: KEY, use: false });
	const account = async () =>
		(
			(await call("GET", "/providers")) as unknown as {
				id: string;
				accounts: { id: string; connected: boolean; check?: KeyCheck }[];
			}[]
		)
			.find((each) => each.id === "groq")!
			.accounts.find((each) => each.id === "groq")!;
	return { save, account, credentials, logged, call };
}

describe("a provider's key, checked when it is saved", () => {
	it("is kept and said accepted when the provider lists its models with it", async () => {
		const provider = await fakeProvider(status(200));
		closing.push(provider.close);
		const s = await start(provider.url);
		expect(await s.save()).toEqual({ check: { result: "accepted" } });
		// one request, to the provider's own list of models, with the key as the provider takes it
		expect(provider.seen).toEqual([{ path: "/openai/v1/models", authorization: `Bearer ${KEY}` }]);
		expect(await s.credentials.read("groq")).toEqual({ type: "api_key", key: KEY });
		expect(await s.account()).toMatchObject({ connected: true, check: { result: "accepted" } });
	});

	it.each([401, 403])(
		"is not kept when the provider refuses it (%i), and says so in the owner's words",
		async (code) => {
			const provider = await fakeProvider(status(code));
			closing.push(provider.close);
			const s = await start(provider.url);
			const refused = await s.save().then(
				() => undefined,
				(error: unknown) => error,
			);
			expect(refused).toBeInstanceOf(BadRequest);
			expect((refused as BadRequest).status).toBe(KEY_REFUSED_STATUS);
			expect((refused as BadRequest).message).toBe(keyCheckWords({ result: "rejected", status: code }, "Groq"));
			expect((refused as BadRequest).message).not.toContain(KEY);
			expect(await s.credentials.read("groq")).toBeUndefined();
			expect(await s.account()).toMatchObject({ connected: false });
			expect((await s.account()).check).toBeUndefined();
		},
	);

	it("is kept and said unchecked when the provider doesn't answer in time, never called wrong", async () => {
		// a provider that takes the request and never answers it
		const provider = await fakeProvider(() => {});
		closing.push(provider.close);
		const s = await start(provider.url, 200);
		expect(await s.save()).toEqual({ check: { result: "unchecked", why: "timeout" } });
		expect(await s.credentials.read("groq")).toEqual({ type: "api_key", key: KEY });
		expect(await s.account()).toMatchObject({ connected: true, check: { result: "unchecked", why: "timeout" } });
	});

	it("is kept and said unchecked when the provider can't be reached at all", async () => {
		// a provider that was there and is gone: its port refuses the connection
		const provider = await fakeProvider(status(200));
		await provider.close();
		const s = await start(provider.url);
		expect(await s.save()).toEqual({ check: { result: "unchecked", why: "offline" } });
		expect(await s.credentials.read("groq")).toEqual({ type: "api_key", key: KEY });
	});

	it("is kept unchecked when the provider answers what says nothing of the key (an outage, a limit)", async () => {
		const provider = await fakeProvider(status(503));
		closing.push(provider.close);
		const s = await start(provider.url);
		expect(await s.save()).toEqual({ check: { result: "unchecked", why: "answer", status: 503 } });
		expect(await s.credentials.read("groq")).toEqual({ type: "api_key", key: KEY });
	});

	it("never shows the key: not in an answer, the view or a log", async () => {
		const provider = await fakeProvider(status(401));
		closing.push(provider.close);
		const s = await start(provider.url);
		const refused = await s.save().catch((error: unknown) => error);
		expect(String((refused as Error).message)).not.toContain(KEY);
		expect(JSON.stringify(await s.call("GET", "/providers"))).not.toContain(KEY);
		expect(s.logged.join("\n")).not.toContain(KEY);
	});
});

describe("checkKey", () => {
	it("keeps a key unchecked where banda knows no request that checks it", async () => {
		expect(await checkKey("https://example.invalid", undefined, KEY)).toEqual({ result: "unchecked", why: "no-check" });
		expect(await checkKey(undefined, KEY_ROUTES.groq, KEY)).toEqual({ result: "unchecked", why: "no-check" });
	});

	it("follows no redirect: the key goes to the provider's address alone", async () => {
		const elsewhere = await fakeProvider(status(200));
		closing.push(elsewhere.close);
		const provider = await fakeProvider((_, response) =>
			response.writeHead(302, { location: `${elsewhere.url}/models` }).end(),
		);
		closing.push(provider.close);
		expect(await checkKey(provider.url, KEY_ROUTES.groq, KEY)).toEqual({
			result: "unchecked",
			why: "answer",
			status: 302,
		});
		expect(elsewhere.seen).toEqual([]);
	});

	it("sends each provider's key the way its route takes it", async () => {
		const provider = await fakeProvider(status(200));
		closing.push(provider.close);
		const headers: Record<string, string>[] = [];
		const fetch: typeof globalThis.fetch = async (input, init) => {
			headers.push(Object.fromEntries(new Headers(init?.headers).entries()));
			return globalThis.fetch(input, init);
		};
		await checkKey(provider.url, KEY_ROUTES.anthropic, KEY, { fetch });
		await checkKey(provider.url, KEY_ROUTES.google, KEY, { fetch });
		expect(headers[0]).toMatchObject({ "x-api-key": KEY, "anthropic-version": "2023-06-01" });
		expect(headers[0]).not.toHaveProperty("authorization");
		expect(headers[1]).toMatchObject({ "x-goog-api-key": KEY });
		expect(provider.seen.map((each) => each.path)).toEqual(["/openai/v1/v1/models", "/openai/v1/models"]);
	});

	it("words a key that could not be checked as unchecked, never as wrong", () => {
		for (const why of ["no-check", "timeout", "offline", "answer"] as const) {
			const words = keyCheckWords({ result: "unchecked", why }, "Groq");
			expect(words).toMatch(/^Key saved/);
			expect(words).not.toMatch(/refused|wrong key|incorrect|invalid/i);
		}
	});
});
