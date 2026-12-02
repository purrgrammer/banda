/**
 * The newer catalog banda adds to pi-ai's built-in providers: its models are offered beside the installed ones, the
 * installed ones are untouched, and a request on an added model goes out through the provider's own API with the
 * added entry's fields.
 */
import { type Api, InMemoryCredentialStore, type Model } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newerModels, withNewerModels } from "../src/core/model-catalog.ts";

const nowhere = { env: async () => undefined, fileExists: async () => false };

afterEach(() => vi.unstubAllGlobals());

describe("the newer model catalog", () => {
	it("offers the newer models beside the installed ones, which stay as they were", () => {
		const before = builtinModels({ authContext: nowhere });
		const after = withNewerModels(builtinModels({ authContext: nowhere }));
		expect(after.getModel("anthropic", "claude-fable-5-2")?.name).toBe("Claude Fable 5.2");
		expect(after.getModel("openai", "gpt-6.2-sol")?.api).toBe("openai-responses");
		expect(after.getModel("google", "gemini-4-carbon")?.api).toBe("google-generative-ai");
		for (const provider of before.getProviders()) {
			const own = before.getModels(provider.id);
			const now = after.getModels(provider.id);
			expect(now.slice(0, own.length)).toEqual(own);
			expect(now.length).toBe(own.length + newerModels(provider.id).length);
		}
	});

	it("adds only chat models the installed catalog does not already have", () => {
		const installed = builtinModels({ authContext: nowhere });
		for (const provider of installed.getProviders()) {
			const own = new Set(installed.getModels(provider.id).map((model) => model.id));
			for (const model of newerModels(provider.id)) {
				expect(own.has(model.id)).toBe(false);
				expect(model.provider).toBe(provider.id);
				expect((model as { type?: string }).type ?? "chat").toBe("chat");
			}
		}
	});

	it("sends a request on an added model through its provider's API, with the added entry's fields", async () => {
		const credentials = new InMemoryCredentialStore();
		await credentials.modify("anthropic", async () => ({ type: "api_key", key: "sk-test" }));
		const models = withNewerModels(builtinModels({ credentials, authContext: nowhere }));
		const sent: { url: string; body: Record<string, unknown> }[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
				const url = input instanceof Request ? input.url : String(input);
				const body = input instanceof Request ? await input.text() : String(init?.body ?? "{}");
				sent.push({ url, body: JSON.parse(body) });
				return new Response(
					JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "stop" } }),
					{
						status: 400,
						headers: { "content-type": "application/json" },
					},
				);
			}),
		);
		const model = models.getModel("anthropic", "claude-fable-5-2") as Model<Api>;
		const reply = await models.completeSimple(model, {
			messages: [{ role: "user", content: "hi", timestamp: Date.now() }],
		});
		expect(reply.stopReason).toBe("error");
		expect(sent.length).toBeGreaterThan(0);
		expect(sent[0].url).toContain("api.anthropic.com");
		expect(sent[0].body.model).toBe("claude-fable-5-2");
	});
});
