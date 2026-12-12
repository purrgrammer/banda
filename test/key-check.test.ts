/**
 * A key for one of pi-ai's providers is checked as it is saved, against a fake Anthropic behind pi-ai's own adapter
 * (the daemon's `fetch`, never the network): one short request with the key in it, before anything is stored. A key
 * it refuses is never saved and the one before it stays; one it took, or one banda could not ask about, is saved and
 * says how its check went, and Check asks again. The key never reaches the log, whatever the provider says back.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AssistantMessage, CredentialStore, MutableModels } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkModelOf, keyCheckOf } from "../src/core/key-check.ts";
import { keyCheckWords } from "../src/core/key-check-words.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome } from "./helpers.ts";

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
	const type = { 500: "api_error", 429: "rate_limit_error", 403: "permission_error" }[status] ?? "api_error";
	return new Response(JSON.stringify({ type: "error", error: { type, message: `refused ${said}` } }), {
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
	/** The key auth/ keeps for `id`, if any. */
	const stored = async (id: string) => {
		const file = await readFile(join(home, "auth", "providers.json"), "utf8").catch(() => "{}");
		return (JSON.parse(file) as { credentials?: Record<string, { key?: string }> }).credentials?.[id]?.key;
	};
	return { daemon, call, stored, logs, ...anthropic };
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
			for (const status of [502, 500, 407, 429, 403]) {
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
			// pi-ai's retryable verdict does not cover a proxy's 407: read as any refusal that is no key's
			407: { checked: "declined", saved: true },
			429: { checked: "unreachable", saved: true },
			403: { checked: "declined", saved: true },
		});
		const files = await storeFiles(home);
		for (const status of [502, 500, 407, 429, 403])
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
			expect(price(picked!)).toBe(Math.min(...models.getModels(id).map(price)));
			expect(price(picked!)).toBeLessThan(price(models.getModels(id)[0]!));
		}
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
});
