/**
 * The kinds of server the owner may add (`SERVER_KINDS`), without a daemon or a server: each address it suggests is
 * one banda would send to, a named local one is on this computer, and Atomic Chat's list of models is read by its
 * route alone, keyless, taking ids and nothing else.
 */
import { describe, expect, it } from "vitest";
import { destinationOf, isServerKind, SERVER_KINDS, type ServerKind } from "../src/core/custom-providers.ts";
import { listModels } from "../src/core/model-listing.ts";

const kinds = Object.keys(SERVER_KINDS) as ServerKind[];

describe("server kinds", () => {
	it("suggests an address banda sends to, on this computer for a named local server", () => {
		for (const kind of kinds) {
			expect(isServerKind(kind)).toBe(true);
			expect(destinationOf(SERVER_KINDS[kind].address)).not.toHaveProperty("error");
		}
		for (const kind of ["ollama", "lmstudio", "llamacpp", "vllm", "atomicchat"] as const)
			expect(destinationOf(SERVER_KINDS[kind].address)).toMatchObject({ place: "computer", secure: false });
	});

	it("offers Atomic Chat as chat completions on its local server", () => {
		expect(SERVER_KINDS.atomicchat).toEqual({
			label: "Atomic Chat",
			about: "Atomic Chat's local server.",
			api: "openai-completions",
			listing: "openai",
			address: "http://localhost:1337/v1",
		});
		expect(destinationOf(SERVER_KINDS.atomicchat.address)).toEqual({
			place: "computer",
			host: "localhost:1337",
			secure: false,
			url: "http://localhost:1337/v1",
		});
	});

	it("reads Atomic Chat's models by GET /models, with no key, taking only ids", async () => {
		const asked: { url: string; headers: Record<string, string> }[] = [];
		const fetch: typeof globalThis.fetch = async (input, init) => {
			asked.push({ url: String(input), headers: { ...(init?.headers as Record<string, string>) } });
			return Response.json({
				object: "list",
				data: [
					// what a local model may carry beside its id is a hint banda does not take
					{ id: "qwen3-8b", object: "model", owned_by: "atomic", context_length: 32_768, meta: { n_ctx: 8192 } },
					{ id: "llama-3.2-3b", object: "model", owned_by: "atomic" },
				],
			});
		};
		const listed = await listModels(
			{ kind: "atomicchat", baseUrl: `${SERVER_KINDS.atomicchat.address}/` },
			undefined,
			fetch,
		);
		expect(listed.routes).toEqual(["GET /models"]);
		expect(listed.models).toEqual([{ id: "qwen3-8b" }, { id: "llama-3.2-3b" }]);
		expect(asked).toHaveLength(1);
		expect(asked[0]?.url).toBe("http://localhost:1337/v1/models");
		expect(asked[0]?.headers.authorization).toBeUndefined();
	});
});
