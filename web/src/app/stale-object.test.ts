/**
 * An object's card whose account must sign in again: Connections' one sentence and the act that ends it, each by how
 * its connection's accounts are given, and never the try again of a read that merely failed.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { staleFix, staleWords } from "../../../src/core/stale.ts";
import type { ObjectShown } from "../../../src/server/objects.ts";

let ObjectReading: typeof import("./Objects.tsx").ObjectReading;

beforeAll(async () => {
	// the API client reads the page's address when it loads
	vi.stubGlobal("location", { hash: "", pathname: "/", search: "" });
	vi.stubGlobal("history", { replaceState: () => {} });
	vi.stubGlobal("addEventListener", () => {});
	({ ObjectReading } = await import("./Objects.tsx"));
});

afterAll(() => {
	vi.unstubAllGlobals();
});

const failed: Extract<ObjectShown, { shown: "failed" }> = {
	shown: "failed",
	key: "github:issue:acme/banda#7",
	connection: "github",
	service: "GitHub",
	account: "@alice",
	accountKey: "alice",
	name: "acme/banda #7",
	at: 0,
	why: "GitHub didn't answer.",
};
const drawn = (shown: ObjectShown) => renderToStaticMarkup(createElement(ObjectReading, { chat: 1, shown }));

describe("a card whose account must sign in again", () => {
	it("says the one sentence and offers to sign in again", () => {
		const html = drawn({ ...failed, why: staleWords("GitHub", "oauth"), stale: true });
		expect(html).toContain("Couldn&#x27;t read acme/banda #7");
		expect(html).toContain("GitHub needs a new sign-in");
		expect(html).toContain(`>${staleFix("oauth")}</button>`);
		expect(staleFix("oauth")).toBe("Sign in again");
	});
	it("keeps the card it has from before, dated as an old reading, with the sentence and the act beneath it", () => {
		const card = {
			shown: "card" as const,
			key: failed.key,
			connection: "github",
			service: "GitHub",
			account: "@alice",
			accountKey: "alice",
			name: failed.name,
			at: Date.now(),
			old: false,
			card: {
				card: "issue" as const,
				repo: "acme/banda",
				number: 7,
				title: "Keep objects as data",
				state: "open" as const,
				author: "alice",
				labels: [],
				comments: 2,
			},
		};
		const kept = drawn({ ...card, stale: true });
		expect(kept).toContain("Keep objects as data");
		expect(kept).toContain("GitHub needs a new sign-in");
		expect(kept).toContain(">Sign in again</button>");
		// a reading an hour old says when it is from; this one says so at once
		expect(kept).toMatch(/as of|As of/);
		const fresh = drawn(card);
		expect(fresh).toContain("Keep objects as data");
		expect(fresh).not.toContain("needs a new sign-in");
		expect(fresh).not.toMatch(/as of|As of/);
	});
	it("a read that merely failed offers no sign-in", () => {
		const html = drawn(failed);
		expect(html).toContain("GitHub as @alice: GitHub didn&#x27;t answer.");
		expect(html).not.toContain("Sign in again");
	});
	it("words a key by what the owner gives", () => {
		expect([staleWords("Brave", "key"), staleFix("key")]).toEqual(["Brave needs a new key", "Give a new key"]);
	});
});
