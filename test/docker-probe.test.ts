/**
 * Asking Docker's engine socket why it does not answer never holds the computer's start up: a socket or pipe that
 * neither answers nor refuses (a hung engine, a pipe on Windows) is given `SOCKET_WAIT_MS`, then says nothing, and the
 * failure is `failed`.
 */
import { EventEmitter } from "node:events";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { dockerReady, SOCKET_WAIT_MS } from "../src/box/container.ts";

// a socket that never connects nor fails, as a hung engine's
vi.mock("node:net", async (original) => ({
	...(await original<typeof import("node:net")>()),
	connect: () => Object.assign(new EventEmitter(), { destroy: () => {} }),
}));

const path = process.env.PATH;
const folders: string[] = [];
afterEach(async () => {
	process.env.PATH = path;
	for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

it("gives up on a socket that neither answers nor refuses, and calls the failure failed", async () => {
	const bin = await mkdtemp(join(tmpdir(), "banda-fake-docker-"));
	folders.push(bin);
	await writeFile(
		join(bin, "docker"),
		"#!/bin/sh\nif [ \"$1\" = context ]; then printf '%s' 'unix:///tmp/banda-hung.sock'; exit 0; fi\nexit 1\n",
	);
	await chmod(join(bin, "docker"), 0o755);
	process.env.PATH = `${bin}:${path}`;
	const started = Date.now();
	await expect(dockerReady()).rejects.toMatchObject({ problem: "failed" });
	expect(Date.now() - started).toBeGreaterThanOrEqual(SOCKET_WAIT_MS - 50);
	expect(Date.now() - started).toBeLessThan(SOCKET_WAIT_MS + 3_000);
});
