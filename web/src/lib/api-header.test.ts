/**
 * Every request the app makes to the daemon says the API it speaks (`x-banda-api`), whichever way it goes: a call, a
 * stream, a blob, an upload; and the device's transport hands the header on to the shell, which writes it on the
 * stream to the daemon. A request without it is a v0.1.0 app's to the daemon.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { API } from "../../../src/server/api.ts";
import { frameRequest } from "./iroh-http.ts";
import { type BandaPlugin, nativeTransport } from "./transport.ts";

async function loaded(identified: boolean) {
	vi.resetModules();
	const sent: { path: string; headers: Headers }[] = [];
	const answer = (path: string, init?: RequestInit) => {
		sent.push({ path, headers: new Headers(init?.headers) });
		return Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
	};
	vi.doMock("./transport.ts", () => ({ pickTransport: () => ({ identified, request: answer, stream: answer }) }));
	vi.stubGlobal("location", { hash: identified ? "" : "#token=t", pathname: "/", search: "" });
	vi.stubGlobal("history", { replaceState: () => {} });
	vi.stubGlobal("addEventListener", () => {});
	vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x" }));
	return { ...(await import("./api.ts")), sent };
}

afterEach(() => {
	vi.doUnmock("./transport.ts");
	vi.unstubAllGlobals();
});

describe("the API the app speaks", () => {
	it("is said on every request to the daemon, in a browser and on a device", async () => {
		for (const identified of [false, true]) {
			const app = await loaded(identified);
			await app.api("/status");
			await app.blobFile("a".repeat(64));
			await app.upload(new File(["x"], "x.txt", { type: "text/plain" }));
			await app.localPreview(new File(["x"], "x.txt", { type: "text/plain" })).catch(() => {});
			await app.sentFile(1, "m", 0);
			await app.image(1, 2, 0);
			await app.shellEvents(() => {}, new AbortController().signal);
			expect(app.sent.length, String(identified)).toBe(7);
			for (const { path, headers } of app.sent) expect(headers.get("x-banda-api"), path).toBe(String(API));
		}
	});

	it("goes through the device's shell to the stream it writes", async () => {
		const asked: { headers: Record<string, string> }[] = [];
		const plugin = {
			request: async (options: { headers: Record<string, string> }) => {
				asked.push(options);
				return { status: 200, headers: {}, body: "" };
			},
			stream: async (options: { headers: Record<string, string> }) => {
				asked.push(options);
				return { status: 204, headers: {} };
			},
			cancel: async () => {},
			addListener: async () => ({ remove: async () => {} }),
		} as unknown as BandaPlugin;
		const transport = nativeTransport(plugin, () => "s1");
		const headers = { "x-banda-api": String(API) };
		await transport.request("/api/status", { headers });
		await transport.stream("/api/events", { headers });
		expect(asked.map((each) => each.headers["x-banda-api"])).toEqual([String(API), String(API)]);
		// the browser's shell frames it onto the Iroh stream as it came
		const head = new TextDecoder().decode(frameRequest("GET", "/api/status", headers));
		expect(head).toContain(`\r\nx-banda-api: ${API}\r\n`);
	});
});
