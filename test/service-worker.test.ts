/**
 * The app's service worker (`web/public/sw.js`), run here with a worker's globals stood in for: it keeps the shell
 * under `/` from the shell's own navigation alone, and never touches an app artifact's frame (`/apps/…`), whose load
 * is a navigation too and whose bundle must not take the shell's place.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type FetchEvent = { request: Request & { mode?: string }; respondWith: (answer: Promise<Response>) => void };

function worker() {
	const kept = new Map<string, Response>();
	const listeners = new Map<string, (event: FetchEvent) => void>();
	const cache = {
		add: async () => {},
		put: async (key: string | Request, response: Response) => {
			kept.set(typeof key === "string" ? key : new URL(key.url).pathname, response);
		},
	};
	const scope = {
		location: { origin: "http://127.0.0.1:7788" },
		addEventListener: (type: string, listener: (event: FetchEvent) => void) => listeners.set(type, listener),
		skipWaiting: async () => {},
		clients: { claim: async () => {} },
	};
	const caches = {
		open: async () => cache,
		keys: async () => [],
		delete: async () => true,
		match: async (key: string | Request) => kept.get(typeof key === "string" ? key : new URL(key.url).pathname),
	};
	const served = (request: Request) => Promise.resolve(new Response(`served ${new URL(request.url).pathname}`));
	const source = readFileSync(new URL("../web/public/sw.js", import.meta.url), "utf8");
	new Function("self", "caches", "fetch", source)(scope, caches, served);
	/** Navigate to `path`: what the worker answered, or undefined when it left the request alone. */
	const navigate = async (path: string) => {
		let answer: Promise<Response> | undefined;
		const request = new Request(`${scope.location.origin}${path}`);
		Object.defineProperty(request, "mode", { value: "navigate" });
		listeners.get("fetch")?.({
			request,
			respondWith: (given) => {
				answer = given;
			},
		});
		return answer === undefined ? undefined : (await answer).text();
	};
	return { navigate, shell: async () => kept.get("/")?.clone().text() };
}

describe("the service worker", () => {
	it("keeps the shell from its own navigation, and leaves an app's frame alone", async () => {
		const w = worker();
		expect(await w.navigate("/")).toBe("served /");
		expect(await w.shell()).toBe("served /");
		// an app artifact's frame, and the specimen's stand-in: not intercepted, never kept
		const app = "/apps/0123456789abcdef/1/0123456789abcdef0123456789abcdef/";
		expect(await w.navigate(app)).toBeUndefined();
		expect(await w.navigate(`${app}total`)).toBeUndefined();
		expect(await w.navigate("/specimen/app.html")).toBeUndefined();
		expect(await w.shell()).toBe("served /");
		// any other navigation is answered, and never takes the shell's place
		expect(await w.navigate("/oauth/callback")).toBe("served /oauth/callback");
		expect(await w.shell()).toBe("served /");
	});
});
