/**
 * Whether the worker can have answered a frame with a page (`pageServed`): what the app asks the browser each time a
 * page's frame loads, here with the browser's answers given.
 */
import { afterEach, expect, it, vi } from "vitest";
import { PAGES } from "./artifacts.ts";
import { pageServed } from "./worker.ts";

function browser(registration: unknown, stored: readonly string[]) {
	vi.stubGlobal("navigator", { serviceWorker: { getRegistration: async () => registration } });
	vi.stubGlobal("caches", {
		open: async (name: string) => ({
			match: async (path: string) => (name === PAGES && stored.includes(path) ? new Response("") : undefined),
		}),
	});
}

afterEach(() => vi.unstubAllGlobals());

it("a page is served where a worker is active for the app and its cache holds the page", async () => {
	browser({ active: { state: "activated" } }, ["/page/a/1"]);
	expect(await pageServed("/page/a/1")).toBe(true);
	expect(await pageServed("/page/a/2")).toBe(false);
});

it("a page is not served by a worker that is gone, or that is not active yet", async () => {
	browser(undefined, ["/page/a/1"]);
	expect(await pageServed("/page/a/1")).toBe(false);
	browser({ active: null, installing: { state: "installing" } }, ["/page/a/1"]);
	expect(await pageServed("/page/a/1")).toBe(false);
});
