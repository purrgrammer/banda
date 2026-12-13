/**
 * Giving the page back and closing the enlarged browser say why they failed in banda's words (DESIGN.md "Copy"): a
 * relay's HTML 502 and a daemon that cannot be reached each read as banda's sentence, never "HTTP 502" or the
 * browser's "Failed to fetch". The request goes through the real `api.ts`, over a fake transport.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserView } from "../../../src/server/api.ts";

/** A relay in front of the daemon, answering with its own error page. */
const relay502 = async () =>
	new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", {
		status: 502,
		headers: { "content-type": "text/html" },
	});
/** No daemon to reach: fetch rejects as the browser does. */
const offline = async (): Promise<Response> => {
	throw new TypeError("Failed to fetch");
};

async function loaded(request: () => Promise<Response>) {
	vi.resetModules();
	vi.doMock("./transport.ts", () => ({ pickTransport: () => ({ identified: false, request, stream: request }) }));
	vi.stubGlobal("location", { hash: "#token=t", pathname: "/", search: "" });
	vi.stubGlobal("history", { replaceState: () => {} });
	vi.stubGlobal("addEventListener", () => {});
	const api = await import("./api.ts");
	const { BrowserSession, notGivenBack } = await import("./browser-session.ts");
	let current: BrowserView = { running: true, preparing: false, control: "owner", chat: 1 };
	const session = new BrowserSession({
		current: () => current,
		hold: (on) => api.holdBrowser(1, on),
		show: (view) => {
			current = view;
		},
		hide: () => {},
	});
	return { session, notGivenBack };
}

afterEach(() => {
	vi.doUnmock("./transport.ts");
	vi.unstubAllGlobals();
});

/** The daemon refuses, and says why. */
const refusing409 = async () =>
	new Response(JSON.stringify({ error: "the browser is busy with another chat" }), {
		status: 409,
		headers: { "content-type": "application/json" },
	});

const cases = [
	{
		name: "the daemon's own refusal",
		request: refusing409,
		words: "The browser is busy with another chat.",
	},
	{
		name: "a relay's HTML 502",
		request: relay502,
		words: "banda on this computer hit a problem. Try again in a moment.",
	},
	{
		name: "a daemon not reached",
		request: offline,
		words: "banda on this computer didn't answer. Check it's still running.",
	},
];

describe("the page not given back", () => {
	for (const { name, request, words } of cases) {
		for (const [how, press] of [
			["giving it back", (session: Awaited<ReturnType<typeof loaded>>["session"]) => session.control(false)],
			["closing", (session: Awaited<ReturnType<typeof loaded>>["session"]) => session.close()],
		] as const) {
			it(`says ${name} in banda's words, ${how}`, async () => {
				const { session, notGivenBack } = await loaded(request);
				const failed = await press(session).then(
					() => undefined,
					(error: unknown) => error,
				);
				expect(failed).toBeDefined();
				const shown = notGivenBack("Mara", failed);
				expect(shown).toBe(`Mara hasn't taken the page back. ${words}`);
				expect(shown).not.toContain("HTTP");
				expect(shown).not.toContain("Failed to fetch");
			});
		}
	}
});

describe("closing while the page is still the owner's", () => {
	it("says banda's own sentence", async () => {
		// the daemon answers the give-back, and the page is still the owner's
		const still = async () =>
			new Response(JSON.stringify({ running: true, preparing: false, control: "owner", chat: 1 }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		const { session, notGivenBack } = await loaded(still);
		const failed = await session.close().then(
			() => undefined,
			(error: unknown) => error,
		);
		expect(notGivenBack("Mara", failed)).toBe(
			"Mara hasn't taken the page back. The browser has not been given back yet.",
		);
	});
});
