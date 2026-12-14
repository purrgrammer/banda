/**
 * Whether a failed request reached its model provider is read from the request itself (DESIGN.md "Copy"), never from
 * the error's words: pi-ai words a refused connection "Connection error." and a timeout "Request timed out.", neither of
 * which means the provider is busy or a connection was lost. The provider here is pi-ai's own OpenAI adapter against a
 * server on loopback, never a live one.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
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

/** One request to a model at `baseUrl`, as a chat makes it (streamed, through `observeReach`), never retried. */
async function ask(baseUrl: string, timeoutMs?: number): Promise<AssistantMessage> {
	const models = observeReach(builtinModels({}));
	const openai = models.getModels("openai")[0] as Model<"openai-completions">;
	const stream = models.streamSimple(
		{ ...openai, baseUrl },
		{ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] },
		{ apiKey: "sk-test", maxRetries: 0, ...(timeoutMs === undefined ? {} : { timeoutMs }) },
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
});
