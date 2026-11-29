/**
 * The kinds of server the owner may add (`SERVER_KINDS`), without a daemon or a server: each address it suggests is
 * one banda would send to, one on localhost is on this computer and no other is, Atomic Chat speaks chat completions
 * on port 1337, and its list of models is read from its OpenAI route, keeping ids and nothing else.
 */
import { describe, expect, it } from "vitest";
import { destinationOf, isServerKind, SERVER_KINDS, type ServerKind } from "../src/core/custom-providers.ts";
import { listModels } from "../src/core/model-listing.ts";

const kinds = Object.keys(SERVER_KINDS) as ServerKind[];
const local = kinds.filter((kind) => SERVER_KINDS[kind].address.startsWith("http://localhost"));

describe("server kinds", () => {
	it("suggests an address banda sends to, on this computer exactly when it is on localhost", () => {
		expect(local).toContain("atomicchat");
		for (const kind of kinds) {
			expect(isServerKind(kind)).toBe(true);
			const destination = destinationOf(SERVER_KINDS[kind].address);
			expect(destination).not.toHaveProperty("error");
			if (local.includes(kind)) expect(destination).toMatchObject({ place: "computer", secure: false });
			else expect(destination).not.toMatchObject({ place: "computer" });
		}
	});

	it("offers Atomic Chat as chat completions on localhost:1337/v1", () => {
		expect(SERVER_KINDS.atomicchat.api).toBe("openai-completions");
		expect(SERVER_KINDS.atomicchat.listing).toBe("openai");
		expect(destinationOf(SERVER_KINDS.atomicchat.address)).toEqual({
			place: "computer",
			host: "localhost:1337",
			secure: false,
			url: "http://localhost:1337/v1",
		});
	});

	it("lists Atomic Chat's models from <address>/models, keeping ids only", async () => {
		const asked: string[] = [];
		const fetch: typeof globalThis.fetch = async (input) => {
			asked.push(String(input));
			return Response.json({
				object: "list",
				data: [
					// the window a local model runs with: OpenAI's route names ids alone, so this reader leaves it
					{ id: "qwen3-8b", object: "model", owned_by: "llama.cpp", context_length: 32_768, meta: { n_ctx: 32_768 } },
					{ id: "gpt-remote", object: "model", owned_by: "remote" },
				],
			});
		};
		const listed = await listModels(
			{ kind: "atomicchat", baseUrl: `${SERVER_KINDS.atomicchat.address}/` },
			undefined,
			fetch,
		);
		expect(listed.routes).toEqual(["GET /models"]);
		expect(listed.models).toEqual([{ id: "qwen3-8b" }, { id: "gpt-remote" }]);
		expect(asked).toEqual(["http://localhost:1337/v1/models"]);
	});
});
