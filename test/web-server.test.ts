/**
 * A browser test's page talks to the daemon the test names, and to no other: a test that names none is refused at
 * once, saying what to pass, rather than failing on a blank page at its timeout; a daemon and a proxy of the caller's
 * own are refused together, since one would silently replace the other; and a test's processes inherit no `BANDA_PORT`.
 */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { type WebServer, webServer } from "./helpers.ts";

/** Port 1: privileged, nothing listens there; never reached, since the server is refused before it starts. */
const DEAD = 1;

/** Why `webServer` refused, or undefined if it started (a server a planted fault let start is closed). */
const refusal = (started: Promise<WebServer>) =>
	started.then(
		async (server) => void (await server.close()),
		(error: Error) => error.message,
	);

describe("webServer", () => {
	it("refuses a test that names no daemon, and says what to pass", async () => {
		// @ts-expect-error the type requires `daemon`: a test that forgets it does not compile
		expect(await refusal(webServer({}))).toMatch(/pass \{ daemon: <port> \}.*or \{ daemon: null \}/);
	});

	it("refuses a daemon together with a proxy of the caller's own", async () => {
		const proxy = { "/api": "http://127.0.0.1:1" };
		expect(await refusal(webServer({ daemon: DEAD, server: { proxy } }))).toMatch(
			/server\.proxy only with \{ daemon: null \}/,
		);
	});
});

it("a test's child process sees no BANDA_PORT", () => {
	const seen = execFileSync(process.execPath, [
		"-e",
		"process.stdout.write(JSON.stringify(process.env.BANDA_PORT ?? null))",
	]);
	expect(JSON.parse(seen.toString())).toBeNull();
});
