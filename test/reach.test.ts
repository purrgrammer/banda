/**
 * Whether a failed request reached its model provider is read from the request itself (DESIGN.md "Copy"), never from
 * the error's words: pi-ai words a refused connection "Connection error." and a timeout "Request timed out.", neither of
 * which means the provider is busy or a connection was lost. The provider here is pi-ai's own OpenAI adapter against a
 * server on loopback, never a live one.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, describe, expect, it } from "vitest";
import { answerWords } from "../src/core/model-failure.ts";
import { MODEL_WORDS } from "../src/core/model-words.ts";
import { observeReach, REACH, reached, reachedOf } from "../src/core/reach.ts";

const servers: Server[] = [];
afterEach(async () => {
	for (const server of servers.splice(0)) {
		server.closeAllConnections();
		await new Promise((done) => server.close(done));
	}
});

/** A server on loopback that answers every request with `status`, or accepts it and never answers. */
async function serve(status: number | "never"): Promise<string> {
	const server = createServer((_request, response) => {
		if (status === "never") return;
		response.writeHead(status, { "content-type": "application/json" });
		response.end(JSON.stringify({ error: { message: `status ${status}`, type: "server_error" } }));
	});
	servers.push(server);
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
}

/** An address on loopback where nothing listens: a port the OS gave out, then closed. */
async function closed(): Promise<string> {
	const server = createServer();
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const { port } = server.address() as AddressInfo;
	await new Promise((done) => server.close(done));
	return `http://127.0.0.1:${port}/v1`;
}

/**
 * One request to a model at `baseUrl`, as a chat makes it (streamed, through `observeReach`), never retried; `how`
 * picks pi-ai's entry, `streamSimple` (a chat's) or `stream`.
 */
async function ask(
	baseUrl: string,
	timeoutMs?: number,
	how: "streamSimple" | "stream" = "streamSimple",
	fetch?: typeof globalThis.fetch,
): Promise<AssistantMessage> {
	const models = observeReach(builtinModels({}));
	const openai = models.getModels("openai")[0] as Model<"openai-completions">;
	const stream = models[how](
		{ ...openai, baseUrl },
		{ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] },
		{
			apiKey: "sk-test",
			maxRetries: 0,
			...(timeoutMs === undefined ? {} : { timeoutMs }),
			...(fetch === undefined ? {} : { fetch }),
		},
	);
	return stream.result();
}

describe("whether a request reached its model provider", () => {
	it("is told from the request: refused, or no answer in time, is banda not reaching the provider", async () => {
		for (const message of [await ask(await closed()), await ask(await serve("never"), 300)]) {
			expect(message.stopReason).toBe("error");
			expect(reachedOf(message)).toBe(false);
			expect(answerWords(message)).toBe(MODEL_WORDS.unreachable);
		}
	});

	it("says a provider that answered 429 or 503 is busy, as before", async () => {
		for (const status of [429, 503]) {
			const message = await ask(await serve(status));
			expect(reachedOf(message)).toBe(true);
			expect(answerWords(message)).toBe(MODEL_WORDS.busy);
		}
	});

	it("is the provider's answer, any status but a proxy's 407; unknown when no request went through fetch", () => {
		expect(reached([{ code: "ECONNREFUSED" }])).toBe(false);
		expect(reached([{ status: 503 }, { code: "ENOTFOUND" }])).toBe(false);
		expect(reached([{ status: 407 }])).toBe(false);
		expect(reached([{ code: "ECONNRESET" }, { status: 500 }])).toBe(true);
		expect(reached([])).toBeUndefined();
	});

	it("leaves the provider's words to say the rest when nothing was recorded", () => {
		const failed = (diagnostics?: AssistantMessage["diagnostics"]) =>
			({
				role: "assistant",
				stopReason: "error",
				errorMessage: "Connection error.",
				...(diagnostics === undefined ? {} : { diagnostics }),
			}) as AssistantMessage;
		expect(reachedOf(failed())).toBeUndefined();
		expect(answerWords(failed([{ type: REACH, timestamp: 0, details: { reached: false } }]))).toBe(
			MODEL_WORDS.unreachable,
		);
	});

	it("is told the same through pi-ai's `stream` as through `streamSimple`", async () => {
		const message = await ask(await closed(), undefined, "stream");
		expect(reachedOf(message)).toBe(false);
		expect(answerWords(message)).toBe(MODEL_WORDS.unreachable);
	});

	it("sends each request through the fetch its caller gave, never another caller's", async () => {
		const busy = await serve(503);
		const counting = () => {
			const counted = { requests: 0 };
			const fetch: typeof globalThis.fetch = (input, init) => {
				counted.requests++;
				return globalThis.fetch(input, init);
			};
			return { counted, fetch };
		};
		const [first, second] = [counting(), counting()];
		expect(reachedOf(await ask(busy, undefined, "streamSimple", first.fetch))).toBe(true);
		expect(reachedOf(await ask(busy, undefined, "streamSimple", second.fetch))).toBe(true);
		expect([first.counted.requests, second.counted.requests]).toEqual([1, 1]);
	});

	it("keeps what each request saw its own while several run at once", async () => {
		const [away, busy] = await Promise.all([closed(), serve(503)]);
		const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => ask(i % 2 === 0 ? away : busy)));
		expect(answers.map(reachedOf)).toEqual([false, true, false, true, false, true]);
	});

	it("keeps one client for Anthropic's workload identity: its token is exchanged once, not per request", async () => {
		let exchanges = 0;
		const server = createServer((request, response) => {
			request.resume();
			request.on("end", () => {
				if (request.url?.endsWith("/oauth/token")) {
					exchanges++;
					response.writeHead(200, { "content-type": "application/json" });
					response.end(JSON.stringify({ access_token: "federated", token_type: "Bearer", expires_in: 3600 }));
					return;
				}
				response.writeHead(503, { "content-type": "application/json" });
				response.end(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "busy" } }));
			});
		});
		servers.push(server);
		await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
		const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		const folder = await mkdtemp(join(tmpdir(), "banda-federation-"));
		try {
			const identity = join(folder, "token");
			await writeFile(identity, "header.payload.signature");
			const env = {
				ANTHROPIC_FEDERATION_RULE_ID: "fdrl_test",
				ANTHROPIC_ORGANIZATION_ID: "org_test",
				ANTHROPIC_SERVICE_ACCOUNT_ID: "svac_test",
				ANTHROPIC_IDENTITY_TOKEN_FILE: identity,
			};
			const models = observeReach(builtinModels({}));
			const anthropic = { ...(models.getModels("anthropic")[0] as Model<"anthropic-messages">), baseUrl };
			for (let i = 0; i < 3; i++) {
				const message = await models
					.streamSimple(
						anthropic,
						{ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] },
						{
							env,
							maxRetries: 0,
						},
					)
					.result();
				expect(reachedOf(message)).toBe(true);
			}
			expect(exchanges).toBe(1);
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	});
});
