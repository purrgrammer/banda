/**
 * A key for one of pi-ai's providers is checked as it is saved, against a fake Anthropic behind pi-ai's own adapter
 * (the daemon's `fetch`, never the network): one short request with the key in it, before anything is stored. A key
 * it refuses is never saved and the one before it stays; one it took, or one banda could not ask about, is saved and
 * says how its check went, and Check asks again. The key never reaches the log, whatever the provider says back.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { keyCheckOf } from "../src/core/key-check.ts";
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

async function start(home: string) {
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
		expect(keyCheckOf(asked(failed("429 rate_limit_error"), [{ status: 429 }]))).toBe("declined");
		expect(keyCheckOf(asked(failed('401 {"message":"invalid x-api-key"}'), [{ status: 401 }]))).toBe("refused");
		// an answer that never came in time reached nobody, whatever its headers said
		expect(
			keyCheckOf(asked({ ...failed(""), stopReason: "aborted" } as AssistantMessage, [{ status: 200 }], true)),
		).toBe("unreachable");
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
