/**
 * An action on a routine names it in its path by the id its view gave, whole, and the body carries the action's own
 * fields alone: the API the app speaks (`x-banda-api`, every request) is how the daemon tells it from an app built when
 * a routine's id was its name alone. The app never reads an id's shape.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

async function loaded() {
	vi.resetModules();
	const sent: { path: string; init: RequestInit | undefined }[] = [];
	vi.doMock("../lib/transport.ts", () => ({
		pickTransport: () => ({
			identified: false,
			request: async (path: string, init?: RequestInit) => {
				sent.push({ path, init });
				return new Response(JSON.stringify({ routines: [] }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
			stream: async () => new Response(null, { status: 200 }),
		}),
	}));
	vi.stubGlobal("location", { hash: "#token=t", pathname: "/", search: "" });
	vi.stubGlobal("history", { replaceState: () => {} });
	vi.stubGlobal("addEventListener", () => {});
	const routines = await import("./routines.ts");
	const api = await import("../lib/api.ts");
	return { ...routines, ...api, sent };
}

afterEach(() => {
	vi.doUnmock("../lib/transport.ts");
	vi.unstubAllGlobals();
});

describe("an action on a routine", () => {
	it("names the routine in its path as its view gave it, its body the action's fields alone, with the API", async () => {
		const { actOnRoutine, API, sent } = await loaded();
		// an id the store minted, and the two forms from before it did: each sent as given
		await actOnRoutine("r2k9m4x7pqz", { action: "pause" });
		await actOnRoutine("curro/tea", { action: "accept", sha: "a".repeat(64), when: "every 2h" });
		await actOnRoutine("tea", { action: "decline" });
		await actOnRoutine("tea", { action: "run", key: "click-1" });
		expect(
			sent.map((each) => [
				each.path,
				each.init?.method,
				JSON.parse(String(each.init?.body)),
				new Headers(each.init?.headers).get("x-banda-api"),
			]),
		).toEqual([
			["/api/routines/r2k9m4x7pqz/pause", "POST", {}, String(API)],
			["/api/routines/curro/tea/accept", "POST", { sha: "a".repeat(64), when: "every 2h" }, String(API)],
			["/api/routines/tea/decline", "POST", {}, String(API)],
			["/api/routines/tea/run", "POST", { key: "click-1" }, String(API)],
		]);
	});
});
