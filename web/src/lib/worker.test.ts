/**
 * Whether the worker can have answered a frame with a page (`pageServed`): what the app asks the browser each time a
 * page's frame loads, here with the browser's answers given.
 */
import { afterEach, expect, it, vi } from "vitest";
import { PAGES } from "./artifacts.ts";
import { framesAnswered, pageServed, pageShown, storePage } from "./worker.ts";

function browser(registration: unknown, stored: readonly string[]) {
	vi.stubGlobal("navigator", { serviceWorker: { controller: null, getRegistration: async () => registration } });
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

it("in the phone's shell, which has no worker, the shell keeps the page and answers its frame", async () => {
	browser(undefined, []);
	expect(framesAnswered()).toBe(false);
	const kept = new Map<string, string>();
	vi.stubGlobal("Capacitor", {
		isNativePlatform: () => true,
		Plugins: {
			Banda: {
				storePage: async ({ path, document }: { path: string; document: string }) => void kept.set(path, document),
				pageServed: async ({ path }: { path: string }) => ({ served: kept.has(path) }),
			},
		},
	});
	expect(framesAnswered()).toBe(true);
	expect(await pageServed("/page/a/1")).toBe(false);
	await storePage("/page/a/1", "<p>a</p>");
	expect(kept.get("/page/a/1")).toBe("<p>a</p>");
	expect(await pageServed("/page/a/1")).toBe(true);
	expect(await pageServed("/page/a/2")).toBe(false);
});

it("a page's frame is shown only once the page is stored where the frame is answered from", () => {
	expect(pageShown(true, false, false)).toBe("nothing");
	expect(pageShown(true, true, false)).toBe("frame");
	for (const stored of [false, true]) {
		expect(pageShown(false, stored, false)).toBe("inline");
		expect(pageShown(true, stored, true)).toBe("inline");
	}
});
