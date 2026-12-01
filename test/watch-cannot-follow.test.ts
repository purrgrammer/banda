import { createRegistry } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { GITHUB_OBJECTS } from "../scripts/github-objects.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineCore } from "../src/core/turn.ts";
import { cannotFollow } from "../src/core/watches.ts";
import { added, definition, shipping } from "./fixtures/shipped.ts";
import { blobStore, echoModels, FAUX_MODEL, FakeGateway, tempHome } from "./helpers.ts";

const NOW = new Date(2026, 10, 2, 9, 0).getTime();

/** A GitHub file as one accepted before `follow` existed: the same objects, none of them followable. */
function olderGithubFile(): string {
	const objects = Object.fromEntries(
		// the pull request kind as it was before `follow`: the kinds added since have no older form
		Object.entries(GITHUB_OBJECTS)
			.filter(([kind]) => kind === "pull_request")
			.map(([kind, entry]) => {
				const {
					follow: _,
					reads,
					...rest
				} = entry as { follow?: unknown; reads: { [as: string]: { follow?: unknown; unless?: unknown } } };
				// a read's `unless` is for a watch's look, which came with `follow`
				const plain = Object.fromEntries(
					Object.entries(reads).flatMap(([as, { follow, unless: _, ...read }]) =>
						follow === undefined ? [[as, read]] : [],
					),
				);
				return [kind, { ...rest, reads: plain }];
			}),
	);
	return JSON.stringify({
		service: "GitHub",
		about: "Pull requests, issues, checks",
		url: "https://example.com/mcp",
		auth: "oauth",
		scopes: ["repo"],
		account: "get_me.login",
		reads: ["get_me", "pull_request_read", "issue_read", "actions_get", "get_notification_details"],
		objects,
	});
}

describe("a link that cannot be followed", () => {
	it("says the connection's definition is the reason when it recognises the link, and that nothing does otherwise", async () => {
		const core = defineCore({ blobs: blobStore(), gateway: () => new FakeGateway(), model: () => FAUX_MODEL });
		const registry = createRegistry();
		registry.install(core.extension);
		const harness = await openStore(await tempHome(), { models: echoModels().models, registry });
		shipping(definition("github", olderGithubFile()));
		const words = await harness.commit(async (tx) => {
			await added(tx, "github", NOW);
			return {
				known: await cannotFollow(tx, "https://github.com/purrgrammer/banda/pull/24"),
				unknown: await cannotFollow(tx, "https://example.org/thing/1"),
			};
		}, context);
		expect(words.known).toBe("GitHub cannot follow a pull request");
		expect(words.unknown).toBe("no connection you have recognises that link");
		await harness.close(context);
	});

	it("names what can be followed, as each is written, when nothing recognises what was given", async () => {
		const core = defineCore({ blobs: blobStore(), gateway: () => new FakeGateway(), model: () => FAUX_MODEL });
		const registry = createRegistry();
		registry.install(core.extension);
		const harness = await openStore(await tempHome(), { models: echoModels().models, registry });
		shipping(definition("x"));
		const words = await harness.commit(async (tx) => {
			await added(tx, "x", NOW);
			// a search as a model first tries it: its words alone, with no form around them
			return cannotFollow(tx, '(x402 OR "Agentic Commerce Protocol") -is:retweet');
		}, context);
		expect(words).toContain("no connection you have recognises that link. What can be followed, as each is written:");
		expect(words).toContain("X, a post on X: x/post/{id} or https://x.com/*/status/{id}");
		expect(words).toContain("X, search: x/search/{query}");
		await harness.close(context);
	});
});
