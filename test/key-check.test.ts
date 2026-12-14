/**
 * A key for one of pi-ai's providers is checked as it is saved, against a fake Anthropic behind pi-ai's own adapter
 * (the daemon's `fetch`, never the network): one short request with the key in it, before anything is stored. A key
 * it refuses is never saved and the one before it stays; one it took, or one banda could not ask about, is saved and
 * says how its check went, and Check asks again. The key never reaches the log, whatever the provider says back.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { join } from "node:path";
import type { AssistantMessage, CredentialStore, MutableModels } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askOnce, checkModelOf, keyCheckOf, noAnswerIn } from "../src/core/key-check.ts";
import { keyCheckWords } from "../src/core/key-check-words.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until } from "./helpers.ts";

const AMBIENT = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN"] as const;
const saved: Partial<Record<(typeof AMBIENT)[number], string>> = {};
beforeEach(() => {
	for (const name of AMBIENT) {
		saved[name] = process.env[name];
		delete process.env[name];
	}
});
afterEach(() => {
	for (const name of AMBIENT) {
		const value = saved[name];
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
});

const GOOD = "sk-ant-good-key-0123456789";
const BAD = "sk-ant-bad-key-9876543210";
const POOR = "sk-ant-poor-key-5555555555";
/** A key that answers with HTTP `status`, as a proxy or the provider does, echoing it every way a body can. */
const ANSWERING = (status: number) => `sk-ant-s${status}-key-1234567890`;
/** A key the fake answers after `ms`. */
const SLOW = (name: string, ms: number) => `sk-ant-good-${name}-d${ms}`;

/** `key` as a provider might echo it: raw, URL-encoded and base64. */
const echoed = (key: string) => `${key} ${encodeURIComponent(key)} ${Buffer.from(key).toString("base64")}`;
/** A response of `status` that echoes `key` in its body, a header and its location. */
function echoing(status: number, key: string): Response {
	const said = echoed(key);
	const headers = { "x-echo": key, location: `https://console.example/keys?k=${encodeURIComponent(key)}` };
	if (status === 502)
		return new Response(`<html><body>502 Bad Gateway nginx ${said}</body></html>`, {
			status,
			headers: { ...headers, "content-type": "text/html" },
		});
	if (status === 407) return new Response(`Proxy Authentication Required ${said}`, { status, headers });
	const type =
		{ 500: "api_error", 429: "rate_limit_error", 403: "permission_error", 401: "authentication_error" }[status] ??
		"api_error";
	// a 401 worded as a connection lost would be ("network"), which only its status tells from one
	const words = status === 401 ? "invalid x-api-key (network policy)" : "refused";
	return new Response(JSON.stringify({ type: "error", error: { type, message: `${words} ${said}` } }), {
		status,
		headers: { ...headers, "content-type": "application/json" },
	});
}

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** Anthropic's answer, streamed as its API streams one. */
function answered(): Response {
	const events: [string, unknown][] = [
		[
			"message_start",
			{
				type: "message_start",
				message: {
					id: "msg_1",
					type: "message",
					role: "assistant",
					model: "m",
					content: [],
					stop_reason: null,
					usage: { input_tokens: 10, output_tokens: 1 },
				},
			},
		],
		["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
		["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK" } }],
		["content_block_stop", { type: "content_block_stop", index: 0 }],
		["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } }],
		["message_stop", { type: "message_stop" }],
	];
	const body = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
	return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

/**
 * A fake Anthropic: it knows `GOOD` and `POOR` (an account with no credit), refuses any other key, echoing it as some
 * providers do, and is out of reach while `offline`. Every request it is sent is counted, with the key it carried.
 */
function fakeAnthropic() {
	const sent: { url: string; key: string | null; maxTokens: number }[] = [];
	const state = { offline: false };
	const fetcher: typeof fetch = async (input, init) => {
		const url = String(input instanceof Request ? input.url : input);
		if (!url.startsWith("https://api.anthropic.com/")) throw new TypeError(`not a fake of ${url}`);
		const key = new Headers(init?.headers).get("x-api-key");
		sent.push({ url, key, maxTokens: JSON.parse(String(init?.body ?? "{}")).max_tokens });
		if (state.offline)
			throw Object.assign(new TypeError("fetch failed"), {
				cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
			});
		const status = /^sk-ant-s(\d{3})-/.exec(key ?? "")?.[1];
		if (status !== undefined) return echoing(Number(status), key ?? "");
		const delay = /^sk-ant-good-.*-d(\d+)$/.exec(key ?? "")?.[1];
		if (delay !== undefined) {
			await new Promise((resolve) => setTimeout(resolve, Number(delay)));
			return answered();
		}
		if (key === GOOD) return answered();
		if (key === POOR)
			return json(400, {
				type: "error",
				error: { type: "invalid_request_error", message: "Your credit balance is too low to access the API." },
			});
		return json(401, { type: "error", error: { type: "authentication_error", message: `invalid x-api-key ${key}` } });
	};
	return { fetcher, sent, state };
}

async function start(home: string, models?: (credentials: CredentialStore) => MutableModels) {
	const web = join(home, "web");
	await mkdir(web, { recursive: true });
	await writeFile(join(web, "index.html"), "<!doctype html><title>banda</title>");
	const anthropic = fakeAnthropic();
	const logs: string[] = [];
	const daemon = await startDaemon({
		home,
		port: 0,
		log: (line) => logs.push(line),
		box: hostBox(home),
		web,
		fetch: anthropic.fetcher,
		...(models === undefined ? {} : { models }),
	});
	const token = (await readDaemonFile(home))!.token!;
	const call = async (path: string, body?: object) => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: { authorization: `Bearer ${token}` },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		return { status: response.status, body: (await response.json()) as Record<string, unknown> };
	};
	/** Sign account `id` out, as Settings does; when it answered, in ms from `since`. */
	const remove = async (id: string, since: number) => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api/providers/${encodeURIComponent(id)}`, {
			method: "DELETE",
			headers: { authorization: `Bearer ${token}` },
		});
		await response.json();
		return { status: response.status, at: Date.now() - since };
	};
	/** The key auth/ keeps for `id`, if any. */
	const stored = async (id: string) => {
		const file = await readFile(join(home, "auth", "providers.json"), "utf8").catch(() => "{}");
		return (JSON.parse(file) as { credentials?: Record<string, { key?: string }> }).credentials?.[id]?.key;
	};
	return { daemon, call, remove, stored, logs, token, ...anthropic };
}

describe("a provider's key, checked as it is saved", () => {
	it("is saved once its provider answered; a key it refuses is not, and the key saved before it stays", async () => {
		const home = await tempHome();
		const s = await start(home);
		try {
			expect(await s.call("/providers/anthropic", { type: "api_key", key: GOOD })).toEqual({
				status: 200,
				body: { checked: "answered" },
			});
			expect(await s.stored("anthropic")).toBe(GOOD);
			// one short request with the key in it, never retried
			expect(s.sent).toEqual([{ url: expect.any(String), key: GOOD, maxTokens: 64 }]);

			const refused = await s.call("/providers/anthropic", { type: "api_key", key: BAD });
			expect(refused).toEqual({
				status: 400,
				body: { error: "Anthropic refused this key. Copy it whole, or make a new one." },
			});
			expect(await s.stored("anthropic")).toBe(GOOD);
			expect(s.sent).toHaveLength(2);
		} finally {
			await s.daemon.close();
		}
		// what the provider said is the log's, without the key it echoed
		expect(s.logs.some((line) => line.includes("invalid x-api-key"))).toBe(true);
		expect(s.logs.filter((line) => line.includes(BAD))).toEqual([]);
		expect(await readFile(join(home, "auth", "providers.json"), "utf8")).not.toContain(BAD);
	});

	it("an account added with a key its provider refuses is not kept", async () => {
		const home = await tempHome();
		const s = await start(home);
		try {
			await s.call("/providers/anthropic", { type: "api_key", key: GOOD });
			const refused = await s.call("/providers/anthropic/accounts", { label: "Work", type: "api_key", key: BAD });
			expect(refused.status).toBe(400);
			const rows = (await s.call("/providers")).body as unknown as { id: string; accounts: { id: string }[] }[];
			expect(rows.find((row) => row.id === "anthropic")?.accounts.map((account) => account.id)).toEqual(["anthropic"]);
		} finally {
			await s.daemon.close();
		}
		expect(s.logs.filter((line) => line.includes(BAD))).toEqual([]);
	});

	it("a key the provider took but whose request it refused is saved, and says so", async () => {
		const s = await start(await tempHome());
		try {
			expect(await s.call("/providers/anthropic", { type: "api_key", key: POOR })).toEqual({
				status: 200,
				body: { checked: "declined" },
			});
			expect(await s.stored("anthropic")).toBe(POOR);
		} finally {
			await s.daemon.close();
		}
	});

	it("a key banda could not ask about is saved unchecked, and Check asks again", async () => {
		const s = await start(await tempHome());
		try {
			s.state.offline = true;
			expect(await s.call("/providers/anthropic", { type: "api_key", key: GOOD })).toEqual({
				status: 200,
				body: { checked: "unreachable" },
			});
			expect(await s.stored("anthropic")).toBe(GOOD);
			s.state.offline = false;
			expect(await s.call("/providers/anthropic/check", {})).toEqual({ status: 200, body: { checked: "answered" } });
			expect(s.sent.at(-1)?.key).toBe(GOOD);
			// nothing saved here for another provider: there is nothing to check
			expect((await s.call("/providers/openai/check", {})).status).toBe(400);
		} finally {
			await s.daemon.close();
		}
	});
});

describe("how a key's check ended", () => {
	const failed = (errorMessage: string): AssistantMessage =>
		({ role: "assistant", stopReason: "error", errorMessage, content: [] }) as unknown as AssistantMessage;
	const asked = (answer: AssistantMessage, seen: { status?: number; code?: string }[], timedOut = false) => ({
		answer,
		seen,
		timedOut,
		started: 0,
	});

	it("reads a refused key as every model failure is read, and reaching the provider from the request alone", () => {
		// pi-ai words a network gone as it words a busy server ("Connection error."): only the request tells them apart
		expect(keyCheckOf(asked(failed("Connection error.: connect ECONNREFUSED"), [{ code: "ECONNREFUSED" }]))).toBe(
			"unreachable",
		);
		// a provider busy or a gateway failing judged no key: it was not reached; anything else it said took the key
		expect(keyCheckOf(asked(failed("429 rate_limit_error"), [{ status: 429 }]))).toBe("unreachable");
		expect(keyCheckOf(asked(failed("403 permission_error"), [{ status: 403 }]))).toBe("declined");
		expect(keyCheckOf(asked(failed('401 {"message":"invalid x-api-key"}'), [{ status: 401 }]))).toBe("refused");
		// HTTP's own meaning first: a 401 is the key refused, however its words read (mutant: words before the status)
		expect(keyCheckOf(asked(failed("401 invalid x-api-key (network policy)"), [{ status: 401 }]))).toBe("refused");
		// a refusal worded as the key's under another status is the key refused, as Gemini's 400 is (mutant: key words ignored)
		expect(keyCheckOf(asked(failed("400 API key not valid. Please pass a valid API key."), [{ status: 400 }]))).toBe(
			"refused",
		);
		// no request went out at all (a client that failed before sending): nothing reached the provider, whatever the
		// words say (mutant: only a request seen to fail counts as not reached)
		expect(keyCheckOf(asked(failed("403 permission_error"), []))).toBe("unreachable");
		// a 407 is a proxy refusing banda: the provider never saw the key (mutant: 407 read by its words)
		expect(keyCheckOf(asked(failed("407 Proxy Authentication Required"), [{ status: 407 }]))).toBe("unreachable");
		// a connection lost after the provider answered judged no key (mutant: "connection lost" read as declined)
		expect(keyCheckOf(asked(failed("terminated"), [{ status: 200 }]))).toBe("unreachable");
		// an answer that never came in time reached nobody, whatever its headers said
		expect(
			keyCheckOf(asked({ ...failed(""), stopReason: "aborted" } as AssistantMessage, [{ status: 200 }], true)),
		).toBe("unreachable");
		// a refusal that came after time ran out is not trusted to be the key's (mutant: the timeout guard on "refused")
		expect(keyCheckOf(asked(failed('401 {"message":"invalid x-api-key"}'), [{ status: 401 }], true))).toBe(
			"unreachable",
		);
	});

	it("says each end in the owner's words, never the provider's", () => {
		expect(
			(["answered", "refused", "declined", "unreachable"] as const).map((check) => keyCheckWords("Anthropic", check)),
		).toEqual([
			"Saved. Anthropic answered.",
			"Anthropic refused this key. Copy it whole, or make a new one.",
			"Saved. Anthropic took the key but refused the request.",
			"Saved without checking: banda couldn't reach Anthropic.",
		]);
	});
});

describe("what a key's check says of each answer", () => {
	/** Every file in `home` but the credentials file, which holds a saved key by design. */
	const storeFiles = async (home: string) => {
		const found: string[] = [];
		for (const entry of await readdir(home, { recursive: true, withFileTypes: true }))
			if (entry.isFile() && join(entry.parentPath, entry.name) !== join(home, "auth", "providers.json"))
				found.push(await readFile(join(entry.parentPath, entry.name), "latin1"));
		return found.join("\n");
	};

	it("a proxy or a provider failing judged no key; only a refusal that is no key's took it, and no key leaks", async () => {
		const home = await tempHome();
		const s = await start(home);
		const said: Record<string, unknown> = {};
		const bodies: string[] = [];
		try {
			for (const status of [502, 500, 407, 429, 403, 401]) {
				const key = ANSWERING(status);
				const answer = await s.call("/providers/anthropic", { type: "api_key", key });
				bodies.push(JSON.stringify(answer));
				said[status] = { ...answer.body, saved: (await s.stored("anthropic")) === key };
			}
		} finally {
			await s.daemon.close();
		}
		expect(said).toEqual({
			502: { checked: "unreachable", saved: true },
			500: { checked: "unreachable", saved: true },
			// a proxy refused banda: the provider never saw the key
			407: { checked: "unreachable", saved: true },
			429: { checked: "unreachable", saved: true },
			403: { checked: "declined", saved: true },
			// a 401 is the key refused, though its words read as a connection lost: never stored
			401: { error: "Anthropic refused this key. Copy it whole, or make a new one.", saved: false },
		});
		// one request each, never retried, however busy the provider says it is (mutant: retries)
		for (const status of [502, 500, 407, 429, 403, 401])
			expect(s.sent.filter((request) => request.key === ANSWERING(status))).toHaveLength(1);
		const files = await storeFiles(home);
		for (const status of [502, 500, 407, 429, 403, 401])
			for (const form of echoed(ANSWERING(status)).split(" ")) {
				expect(s.logs.filter((line) => line.includes(form))).toEqual([]);
				expect(bodies.filter((body) => body.includes(form))).toEqual([]);
				expect(files.includes(form)).toBe(false);
			}
	});
});

describe("two Saves at once", () => {
	it("the last Save pressed is the one stored, however long the first one's check takes", async () => {
		const s = await start(await tempHome());
		try {
			const first = s.call("/providers/anthropic", { type: "api_key", key: SLOW("first", 600) });
			await new Promise((resolve) => setTimeout(resolve, 100));
			const last = s.call("/providers/anthropic", { type: "api_key", key: SLOW("last", 50) });
			expect(await Promise.all([first, last])).toEqual([
				{ status: 200, body: { checked: "answered" } },
				{ status: 200, body: { checked: "answered" } },
			]);
			expect(await s.stored("anthropic")).toBe(SLOW("last", 50));
		} finally {
			await s.daemon.close();
		}
	});

	it("one key on two new accounts at once is stored once, and the other Save is refused in words", async () => {
		const s = await start(await tempHome());
		const twice = SLOW("twice", 300);
		try {
			await s.call("/providers/anthropic", { type: "api_key", key: GOOD });
			const x = s.call("/providers/anthropic/accounts", { label: "X", type: "api_key", key: twice });
			await new Promise((resolve) => setTimeout(resolve, 50));
			const y = s.call("/providers/anthropic/accounts", { label: "Y", type: "api_key", key: twice });
			expect(await Promise.all([x, y])).toEqual([
				{ status: 200, body: { id: "anthropic@x", checked: "answered" } },
				{ status: 409, body: { error: "that key is connected already, as X" } },
			]);
			expect(await s.stored("anthropic@y")).toBeUndefined();
		} finally {
			await s.daemon.close();
		}
	});
});

describe("a Save, a sign-in and a sign-out take turns", () => {
	const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
	const since = (start: number) => (answer: { status: number; body: Record<string, unknown> }) => ({
		...answer,
		at: Date.now() - start,
	});

	it("a sign-out during a Save's check comes after it, so the key is gone (mutant: sign-out out of turn)", async () => {
		const s = await start(await tempHome());
		try {
			const start0 = Date.now();
			const save = s.call("/providers/anthropic", { type: "api_key", key: SLOW("out", 500) }).then(since(start0));
			await wait(100);
			const out = await s.remove("anthropic", start0);
			const saved = await save;
			expect(saved.body).toEqual({ checked: "answered" });
			expect(out.at).toBeGreaterThanOrEqual(saved.at);
			expect(await s.stored("anthropic")).toBeUndefined();
			// an added account: its Save is stored, then signed out, never answered with nothing stored
			await s.call("/providers/anthropic", { type: "api_key", key: GOOD });
			const start1 = Date.now();
			const add = s
				.call("/providers/anthropic/accounts", { label: "Work", type: "api_key", key: SLOW("work", 500) })
				.then(since(start1));
			await wait(100);
			const gone = await s.remove("anthropic@work", start1);
			const added = await add;
			expect(added.body).toEqual({ id: "anthropic@work", checked: "answered" });
			expect(gone.at).toBeGreaterThanOrEqual(added.at);
			expect(await s.stored("anthropic@work")).toBeUndefined();
		} finally {
			await s.daemon.close();
		}
	});

	it("a sign-in during a Save's check waits for it, and gets an account of its own (mutant: sign-in out of turn)", async () => {
		const home = await tempHome();
		const signingIn = (credentials: CredentialStore) => {
			const made = builtinModels({ credentials });
			const login = made.login.bind(made);
			made.login = (async (id: string, type: string, callbacks: Parameters<typeof made.login>[2], ...rest: never[]) => {
				if (type !== "oauth") return login(id, type as never, callbacks, ...rest);
				callbacks.notify?.({ type: "auth_url", url: "https://example.invalid/authorize" });
				// the owner never finishes: the attempt waits until it is ended
				await new Promise((_, reject) =>
					callbacks.signal?.addEventListener("abort", () => reject(callbacks.signal?.reason), { once: true }),
				);
			}) as typeof made.login;
			return made;
		};
		const s = await start(home, signingIn);
		try {
			const keyed = s.call("/providers/anthropic/accounts", {
				label: "Keyed",
				type: "api_key",
				key: SLOW("keyed", 400),
			});
			await wait(100);
			const signed = s.call("/providers/anthropic/accounts", { label: "Signed", type: "oauth" });
			expect(await keyed).toEqual({ status: 200, body: { id: "anthropic", checked: "answered" } });
			expect(await signed).toEqual({
				status: 200,
				body: { id: "anthropic@signed", url: "https://example.invalid/authorize" },
			});
			expect(s.logs.filter((line) => line.includes("a newer sign-in replaced this one"))).toEqual([]);
			const file = JSON.parse(await readFile(join(home, "auth", "providers.json"), "utf8"));
			expect(file.accounts?.anthropic?.label).toBe("Keyed");
		} finally {
			await s.daemon.close();
		}
	});

	it("a Save takes its turn as it arrives, before its body is read (mutant: the body read first)", async () => {
		const s = await start(await tempHome());
		try {
			const start0 = Date.now();
			// the Save's body comes slowly, as from a slow network: the sign-out pressed after it still comes after it
			// (node:http, since fetch holds the headers back until the body's first bytes)
			const request = httpRequest(`http://127.0.0.1:${s.daemon.port}/api/providers/anthropic`, {
				method: "POST",
				headers: { authorization: `Bearer ${s.token}` },
			});
			const save = new Promise<{ status: number; body: unknown }>((resolve, reject) => {
				request.on("error", reject);
				request.on("response", (response) => {
					let text = "";
					response.on("data", (chunk) => {
						text += chunk;
					});
					response.on("end", () => resolve({ status: response.statusCode ?? 0, body: JSON.parse(text) }));
				});
			});
			request.flushHeaders();
			const send = () => request.end(JSON.stringify({ type: "api_key", key: GOOD }));
			await wait(100);
			const out = s.remove("anthropic", start0);
			await wait(100);
			send();
			expect(await save).toEqual({ status: 200, body: { checked: "answered" } });
			await out;
			expect(await s.stored("anthropic")).toBeUndefined();
		} finally {
			await s.daemon.close();
		}
	});

	it("what follows a sign-in waits for a Save in its turn (mutant: the sign-in's label out of turn)", async () => {
		const home = await tempHome();
		const signingIn = (credentials: CredentialStore) => {
			const made = builtinModels({ credentials });
			const login = made.login.bind(made);
			made.login = (async (id: string, type: string, callbacks: Parameters<typeof made.login>[2], ...rest: never[]) => {
				if (type !== "oauth") return login(id, type as never, callbacks, ...rest);
				callbacks.notify?.({ type: "auth_url", url: "https://example.invalid/authorize" });
				const code = await callbacks.prompt({ type: "text", message: "Paste the code" });
				await credentials.modify(id, async () => ({
					type: "oauth",
					access: `access-${code}`,
					refresh: "refresh",
					expires: Date.now() + 86_400_000,
				}));
			}) as typeof made.login;
			return made;
		};
		const s = await start(home, signingIn);
		const label = async () =>
			JSON.parse(await readFile(join(home, "auth", "providers.json"), "utf8")).accounts?.["anthropic@signed"]?.label;
		try {
			await s.call("/providers/anthropic", { type: "api_key", key: GOOD });
			expect((await s.call("/providers/anthropic/accounts", { label: "Signed", type: "oauth" })).body).toMatchObject({
				id: "anthropic@signed",
			});
			// a Save of the plain account holds the backend's turn while the sign-in finishes
			const save = s.call("/providers/anthropic", { type: "api_key", key: SLOW("held", 600) });
			await wait(100);
			expect(
				(await s.call(`/providers/${encodeURIComponent("anthropic@signed")}/answer`, { value: "c1" })).status,
			).toBe(200);
			await wait(150);
			expect(await label()).toBeUndefined();
			expect(await save).toEqual({ status: 200, body: { checked: "answered" } });
			await until(async () => (await label()) === "Signed");
		} finally {
			await s.daemon.close();
		}
	});

	it("an /accounts Save takes its turn as it arrives, before its body is read (mutant: /accounts reads the body first)", async () => {
		const s = await start(await tempHome());
		try {
			// the Add's body comes slowly: the sign-out pressed after it still comes after it, so nothing stays stored
			const request = httpRequest(`http://127.0.0.1:${s.daemon.port}/api/providers/anthropic/accounts`, {
				method: "POST",
				headers: { authorization: `Bearer ${s.token}` },
			});
			const add = new Promise<{ status: number; body: unknown }>((resolve, reject) => {
				request.on("error", reject);
				request.on("response", (response) => {
					let text = "";
					response.on("data", (chunk) => {
						text += chunk;
					});
					response.on("end", () => resolve({ status: response.statusCode ?? 0, body: JSON.parse(text) }));
				});
			});
			request.flushHeaders();
			await wait(100);
			const out = s.remove("anthropic", Date.now());
			await wait(100);
			request.end(JSON.stringify({ label: "Work", type: "api_key", key: GOOD }));
			expect(await add).toEqual({ status: 200, body: { id: "anthropic", checked: "answered" } });
			await out;
			expect(await s.stored("anthropic")).toBeUndefined();
		} finally {
			await s.daemon.close();
		}
	});

	it("a sign-in signed out of before it completes behind a Save follows up nothing (mutant: no credential guard)", async () => {
		const home = await tempHome();
		const signingIn = (credentials: CredentialStore) => {
			const made = builtinModels({ credentials });
			const login = made.login.bind(made);
			made.login = (async (id: string, type: string, callbacks: Parameters<typeof made.login>[2], ...rest: never[]) => {
				if (type !== "oauth") return login(id, type as never, callbacks, ...rest);
				callbacks.notify?.({ type: "auth_url", url: "https://example.invalid/authorize" });
				const code = await callbacks.prompt({ type: "text", message: "Paste the code" });
				await credentials.modify(id, async () => ({
					type: "oauth",
					access: `access-${code}`,
					refresh: "refresh",
					expires: Date.now() + 86_400_000,
				}));
			}) as typeof made.login;
			return made;
		};
		const s = await start(home, signingIn);
		const signed = encodeURIComponent("anthropic@signed");
		try {
			await s.call("/providers/anthropic", { type: "api_key", key: GOOD });
			await s.call("/providers/anthropic/accounts", { label: "Signed", type: "oauth" });
			// a Save holds the turn; the sign-out pressed meanwhile waits behind it, and the sign-in completes behind both
			const save = s.call("/providers/anthropic", { type: "api_key", key: SLOW("held", 600) });
			await wait(100);
			const out = s.remove("anthropic@signed", Date.now());
			await wait(50);
			expect((await s.call(`/providers/${signed}/answer`, { value: "c1" })).status).toBe(200);
			expect(await save).toEqual({ status: 200, body: { checked: "answered" } });
			expect((await out).status).toBe(200);
			// a Save pressed now comes after what followed the sign-in
			expect(await s.call("/providers/anthropic", { type: "api_key", key: GOOD })).toEqual({
				status: 200,
				body: { checked: "answered" },
			});
			expect(s.logs.filter((line) => line.includes("sign-in:"))).toEqual([]);
			expect(await s.stored("anthropic@signed")).toBeUndefined();
		} finally {
			await s.daemon.close();
		}
	});

	it("a sign-in signed out of with a key in the environment leaves the provider the owner is on (mutant: no ambient guard)", async () => {
		const home = await tempHome();
		const signingIn = (credentials: CredentialStore) => {
			const made = builtinModels({ credentials });
			const login = made.login.bind(made);
			made.login = (async (id: string, type: string, callbacks: Parameters<typeof made.login>[2], ...rest: never[]) => {
				if (type !== "oauth") return login(id, type as never, callbacks, ...rest);
				callbacks.notify?.({ type: "auth_url", url: "https://example.invalid/authorize" });
				const code = await callbacks.prompt({ type: "text", message: "Paste the code" });
				await credentials.modify(id, async () => ({
					type: "oauth",
					access: `access-${code}`,
					refresh: "refresh",
					expires: Date.now() + 86_400_000,
				}));
			}) as typeof made.login;
			return made;
		};
		// the environment's key keeps plain anthropic connected after its sign-in is signed out of
		process.env.ANTHROPIC_API_KEY = GOOD;
		const s = await start(home, signingIn);
		const work = encodeURIComponent("anthropic@work");
		try {
			await s.call("/providers/anthropic/accounts", { label: "Work", type: "api_key", key: SLOW("work", 10) });
			expect((await s.call("/tiers")).body.provider).toMatchObject({ id: "anthropic@work" });
			await s.call("/providers/anthropic", { type: "oauth" });
			// a Save holds the turn; the sign-out pressed meanwhile waits behind it, and the sign-in completes behind both
			const save = s.call(`/providers/${work}`, { type: "api_key", key: SLOW("held", 600) });
			await wait(100);
			const out = s.remove("anthropic", Date.now());
			await wait(50);
			expect((await s.call("/providers/anthropic/answer", { value: "c1" })).status).toBe(200);
			expect(await save).toEqual({ status: 200, body: { checked: "answered" } });
			expect((await out).status).toBe(200);
			// a Save pressed now, which uses nothing, comes after what followed the sign-in
			const after = { type: "api_key", key: SLOW("after", 10), use: false };
			expect((await s.call(`/providers/${work}`, after)).status).toBe(200);
			expect((await s.call("/tiers")).body.provider).toMatchObject({ id: "anthropic@work" });
		} finally {
			await s.daemon.close();
		}
	});

	it("a sign-in that completes after a sign-out ended it does not wait for the sign-out's turn (mutant: no quiet guard)", async () => {
		const home = await tempHome();
		const stubborn = (credentials: CredentialStore) => {
			const made = builtinModels({ credentials });
			const login = made.login.bind(made);
			made.login = (async (id: string, type: string, callbacks: Parameters<typeof made.login>[2], ...rest: never[]) => {
				if (type !== "oauth") return login(id, type as never, callbacks, ...rest);
				callbacks.notify?.({ type: "auth_url", url: "https://example.invalid/authorize" });
				// it hears the abort, yet completes a moment later, its credential stored
				await new Promise((resolve) => callbacks.signal?.addEventListener("abort", resolve, { once: true }));
				await wait(80);
				await credentials.modify(id, async () => ({
					type: "oauth",
					access: "access-late",
					refresh: "refresh",
					expires: Date.now() + 86_400_000,
				}));
			}) as typeof made.login;
			return made;
		};
		const s = await start(home, stubborn);
		try {
			await s.call("/providers/anthropic", { type: "api_key", key: GOOD });
			await s.call("/providers/anthropic/accounts", { label: "Signed", type: "oauth" });
			const out = await Promise.race([
				s.remove("anthropic@signed", Date.now()),
				wait(3000).then(() => ({ status: 0, at: 3000 })),
			]);
			expect(out.status).toBe(200);
			expect(await s.stored("anthropic@signed")).toBeUndefined();
		} finally {
			await s.daemon.close();
		}
	});

	it("one key Saved on an account and Added to another at once is stored once (mutant: a turn per account)", async () => {
		const s = await start(await tempHome());
		const twice = SLOW("both", 300);
		try {
			await s.call("/providers/anthropic", { type: "api_key", key: GOOD });
			await s.call("/providers/anthropic/accounts", { label: "X", type: "api_key", key: SLOW("x", 10) });
			const x = s.call(`/providers/${encodeURIComponent("anthropic@x")}`, { type: "api_key", key: twice });
			await wait(50);
			const y = s.call("/providers/anthropic/accounts", { label: "Y", type: "api_key", key: twice });
			expect(await Promise.all([x, y])).toEqual([
				{ status: 200, body: { checked: "answered" } },
				{ status: 409, body: { error: "that key is connected already, as X" } },
			]);
		} finally {
			await s.daemon.close();
		}
	});
});

describe("Check and the model it asks", () => {
	it("asks a preset's Quick model, else the cheapest by pi-ai's prices", () => {
		const models = builtinModels({});
		// openai's cheapest is not its Quick model (mutant: the Quick-model pick)
		expect(checkModelOf(models, "openai")?.id).toBe("gpt-6-luna");
		expect(checkModelOf(models, "anthropic")?.id).toBe("claude-haiku-5-5");
		for (const id of ["opencode", "kimi-coding", "radius"]) {
			const price = ({ cost }: { cost: { input: number; output: number } }) => cost.input + cost.output;
			const picked = checkModelOf(models, id);
			expect(picked).toBeDefined();
			expect(price(picked!)).toBe(
				Math.min(
					...models
						.getModels(id)
						.map(price)
						.filter((each) => each > 0),
				),
			);
			expect(price(picked!)).toBeLessThan(price(models.getModels(id)[0]!));
		}
		// a price of 0 is pi-ai not knowing it, never the cheapest (mutant: weighing unknown prices)
		expect(checkModelOf(models, "opencode")?.id).toBe("gpt-5-nano");
		// input and output added, not input alone (mutant: input only)
		expect(checkModelOf(models, "vercel-ai-gateway")?.id).toBe("mistral/mistral-nemo");
		// the first of equal price (mutant: the last)
		expect(checkModelOf(models, "radius")?.id).toBe("claude-haiku-5-5");
		// no model with a price: the first
		expect(checkModelOf(models, "nvidia")?.id).toBe(models.getModels("nvidia")[0]?.id);
	});

	it("checks no key from the environment, a sign-in or a cloud's form (mutant: the Check route's guard)", async () => {
		const home = await tempHome();
		await mkdir(join(home, "auth"), { recursive: true });
		const far = Date.now() + 86_400_000;
		await writeFile(
			join(home, "auth", "providers.json"),
			JSON.stringify({
				credentials: {
					"anthropic@work": { type: "oauth", access: "a", refresh: "r", expires: far },
					azure: { type: "api_key", key: "k" },
				},
				accounts: { "anthropic@work": { label: "Work" } },
			}),
		);
		process.env.ANTHROPIC_API_KEY = GOOD;
		const s = await start(home);
		try {
			for (const id of ["anthropic", "anthropic@work", "azure"])
				expect((await s.call(`/providers/${encodeURIComponent(id)}/check`, {})).status).toBe(400);
			expect(s.sent).toEqual([]);
		} finally {
			await s.daemon.close();
		}
	});

	it("a cloud's form is saved unchecked (mutant: skipping cloud forms)", async () => {
		const s = await start(await tempHome());
		try {
			expect(
				await s.call("/providers/azure", { type: "api_key", fields: { key: "k", resource: "my-resource" } }),
			).toEqual({ status: 200, body: {} });
		} finally {
			await s.daemon.close();
		}
	});

	it("a check whose request throws logs the key it sent scrubbed exactly (mutant: the error path's redaction)", async () => {
		// a key no pattern would take for one
		const plain = "hunter2.plain";
		const home = await tempHome();
		await mkdir(join(home, "auth"), { recursive: true });
		await writeFile(
			join(home, "auth", "providers.json"),
			JSON.stringify({ credentials: { anthropic: { type: "api_key", key: plain } } }),
		);
		const throwing = (credentials: CredentialStore) => {
			const made = builtinModels({ credentials });
			return new Proxy(made, {
				get: (target, name) =>
					name === "completeSimple"
						? () => Promise.reject(new Error(`the gateway echoed ${plain}`))
						: (Reflect.get(target, name) as unknown) instanceof Function
							? (Reflect.get(target, name) as (...args: unknown[]) => unknown).bind(target)
							: Reflect.get(target, name),
			});
		};
		const s = await start(home, throwing);
		try {
			expect(await s.call("/providers/anthropic/check", {})).toEqual({ status: 200, body: { checked: "unreachable" } });
		} finally {
			await s.daemon.close();
		}
		expect(s.logs.some((line) => line.includes("key check: the gateway echoed"))).toBe(true);
		expect(s.logs.filter((line) => line.includes(plain))).toEqual([]);
	});

	/** Models whose request throws, echoing the key it was sent, after `before` ran. */
	const echoingThrow =
		(before: () => Promise<void> = async () => {}) =>
		(credentials: CredentialStore) => {
			const made = builtinModels({ credentials });
			made.completeSimple = (async (_model: unknown, _context: unknown, options?: { apiKey?: string }) => {
				await before();
				throw new Error(`the gateway echoed ${options?.apiKey}`);
			}) as typeof made.completeSimple;
			return made;
		};

	it("a Save whose check throws logs the key it is giving scrubbed (mutant: the sent key left out)", async () => {
		const sent = "hunter3.sent";
		const s = await start(await tempHome(), echoingThrow());
		try {
			expect(await s.call("/providers/anthropic", { type: "api_key", key: sent })).toEqual({
				status: 200,
				body: { checked: "unreachable" },
			});
		} finally {
			await s.daemon.close();
		}
		expect(s.logs.some((line) => line.includes("key check: the gateway echoed"))).toBe(true);
		expect(s.logs.filter((line) => line.includes(sent))).toEqual([]);
	});

	it("words that could not be scrubbed are not logged (mutant: the fallback logs them raw)", async () => {
		const sent = "hunter4.sent";
		const home = await tempHome();
		await mkdir(join(home, "auth"), { recursive: true });
		// the keys held can't be read, so nothing can be scrubbed of them
		const s = await start(
			home,
			echoingThrow(() => writeFile(join(home, "auth", "providers.json"), "{ not json")),
		);
		try {
			await s.call("/providers/anthropic", { type: "api_key", key: sent });
		} finally {
			await s.daemon.close();
		}
		expect(s.logs).toContain("anthropic key check: (its words could not be scrubbed, so they are not logged)");
		expect(s.logs.filter((line) => line.includes(sent))).toEqual([]);
	});

	it("a request that ignores its deadline still ends at it, timed out (mutants: no race; the race throws)", async () => {
		const models = builtinModels({});
		const never = { completeSimple: () => new Promise<never>(() => {}) } as unknown as Parameters<typeof askOnce>[0];
		const asked = await askOnce(never, models.getModel("anthropic", "claude-haiku-5-5")!, { ms: 50 });
		expect(asked).toMatchObject({
			timedOut: true,
			answer: { stopReason: "aborted", errorMessage: "no answer in 50 ms" },
		});
		expect(keyCheckOf(asked)).toBe("unreachable");
	});

	it("a request to a server that never answers is aborted at the deadline, its socket closed (mutants: no signal; a late signal)", async () => {
		// the request's socket is the one its bytes came on; a connection the client opens beside it carries none
		const sockets: Socket[] = [];
		const requests = new Set<Socket>();
		const server = createServer((socket) => {
			sockets.push(socket);
			socket.once("data", () => requests.add(socket));
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as AddressInfo).port;
		try {
			const models = builtinModels({});
			const model = { ...models.getModel("anthropic", "claude-haiku-5-5")!, baseUrl: `http://127.0.0.1:${port}` };
			// asked and closed by the deadline give or take a second, never just before the suite gives up (mutant: a
			// late signal)
			let timer: NodeJS.Timeout | undefined;
			const late = new Promise<"late">((resolve) => {
				timer = setTimeout(() => resolve("late"), 200 + 1000);
			});
			const closed = (async () => {
				const asked = await askOnce(models, model, { apiKey: GOOD, ms: 200 });
				expect(asked).toMatchObject({ timedOut: true, answer: { stopReason: "aborted" } });
				expect(requests.size).toBe(1);
				await until(() => [...requests].every((socket) => socket.destroyed || socket.readableEnded));
				return "closed" as const;
			})();
			expect(await Promise.race([closed, late]).finally(() => clearTimeout(timer))).toBe("closed");
		} finally {
			for (const socket of sockets) socket.destroy();
			await new Promise((resolve) => server.close(resolve));
		}
	});

	it("says no answer in whole seconds, else in milliseconds, for every check (mutant: rounding to seconds)", () => {
		expect([noAnswerIn(30_000), noAnswerIn(1500), noAnswerIn(1499), noAnswerIn(50)]).toEqual([
			"no answer in 30 s",
			"no answer in 1500 ms",
			"no answer in 1499 ms",
			"no answer in 50 ms",
		]);
	});
});
