/**
 * The private activity specimen's data, as the web app's dev server answers for it: only to the dev server's own pages
 * on this computer, never cached, never to another origin. The handler runs on a plain HTTP server: no Vite, no browser.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { activityHandler, sameDevOrigin } from "../web/scripts/activity-fixture.ts";
import type { RecordedActivity } from "../web/src/specimen/agent/recorded-types.ts";
import { fixture } from "./fixtures/recorded-activity.ts";
import { pbtRuns } from "./pbt.ts";

let server: Server;
let home: string;
let base: string;

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "banda-recorded-data-"));
	const path = join(home, "private.json");
	await writeFile(path, JSON.stringify(fixture), { mode: 0o600 });
	server = createServer(activityHandler(path));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
	await new Promise((resolve) => server?.close(resolve));
	if (home) await rm(home, { recursive: true, force: true });
});

it("private data is same-origin, no-store, and inaccessible to another origin", async () => {
	const response = await fetch(base);
	expect(response.status).toBe(200);
	expect(response.headers.get("cache-control")).toBe("no-store");
	expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
	expect(((await response.json()) as RecordedActivity).runs[0]?.prompt.tools).toHaveLength(22);
	expect((await fetch(base, { headers: { origin: "https://example.test" } })).status).toBe(403);
	expect((await fetch(base, { method: "POST" })).status).toBe(404);
});

it("is read only by a page of the dev server itself, on this computer", () => {
	const port = fc.option(fc.integer({ min: 1, max: 65_535 }).map(String), { nil: undefined });
	const host = fc.tuple(fc.constantFrom("127.0.0.1", "localhost", "example.test", "10.0.0.2", "127.0.0.1.evil"), port);
	fc.assert(
		fc.property(host, fc.option(fc.webUrl(), { nil: undefined }), fc.boolean(), ([name, at], other, own) => {
			const hostHeader = at === undefined ? name : `${name}:${at}`;
			const origin = own ? `http://${hostHeader}` : other;
			const loopback = name === "127.0.0.1" || name === "localhost";
			expect(sameDevOrigin(hostHeader, origin)).toBe(loopback && (!origin || origin === `http://${hostHeader}`));
		}),
		{ numRuns: pbtRuns(200) },
	);
});
