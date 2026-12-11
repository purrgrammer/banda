/**
 * What the app is told about the box when it does not come up: Docker missing, stopped, out of reach or too old, each
 * with its code, set where docker failed; and that it is being built, the first run.
 */
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type BoxState, openBox } from "../src/box/box.ts";
import { DOCKER_MIN, dockerReady, engineTooOld } from "../src/box/container.ts";
import { ComputerError, problemOf } from "../src/box/problem.ts";

describe("Docker's trouble, by its engine's socket", () => {
	it("says the oldest engine the box runs on", () => {
		expect(engineTooOld(`${DOCKER_MIN}.0.0`)).toBeUndefined();
		expect(engineTooOld("27.3.1")).toBeUndefined();
		expect(engineTooOld("24.0.7")).toBe(
			`Docker is too old: the computer needs Docker Engine ${DOCKER_MIN} or later, and this one is 24.0.7. Update Docker, and it starts by itself.`,
		);
		expect(engineTooOld("")).toMatch(/this one is unknown/);
	});
});

describe("dockerReady, against a docker that answers so", () => {
	const path = process.env.PATH;
	const servers: Server[] = [];
	const folders: string[] = [];
	afterEach(async () => {
		process.env.PATH = path;
		for (const server of servers.splice(0)) await new Promise((done) => server.close(done));
		for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
	});
	/** A folder of this test's own for a socket, at a short path (a socket's path holds 104 bytes on a Mac). */
	const folder = async () => {
		const made = await mkdtemp("/tmp/banda-sock-");
		folders.push(made);
		return made;
	};
	/**
	 * A `docker` on the path whose `version` prints `version` (failing, with words that say nothing, when it is empty)
	 * and whose current context names `host`.
	 */
	async function fakeDocker(version: string, host: string) {
		const bin = await mkdtemp(join(tmpdir(), "banda-fake-docker-"));
		folders.push(bin);
		const script = join(bin, "docker");
		await writeFile(
			script,
			`#!/bin/sh\nif [ "$1" = context ]; then printf '%s' '${host}'; exit 0; fi\n${
				version === "" ? "echo 'something went wrong' >&2; exit 1" : `printf '%s' '${version}'`
			}\n`,
		);
		await chmod(script, 0o755);
		process.env.PATH = `${bin}:${path}`;
	}
	/** A socket that listens, at a short path; `mode` its file's permissions. */
	async function listening(mode = 0o600) {
		const socket = join(await folder(), "docker.sock");
		const server = createServer((connection) => connection.destroy());
		servers.push(server);
		await new Promise<void>((done) => server.listen(socket, done));
		await chmod(socket, mode);
		return socket;
	}

	it("is missing", async () => {
		process.env.PATH = await mkdtemp(join(tmpdir(), "banda-no-docker-"));
		folders.push(process.env.PATH);
		await expect(dockerReady()).rejects.toMatchObject({
			problem: "docker-missing",
			message: expect.stringMatching(/^Docker isn't installed/),
		});
	});

	it("is stopped: its socket is not there", async () => {
		await fakeDocker("", `unix://${join(tmpdir(), "banda-no-such-docker.sock")}`);
		await expect(dockerReady()).rejects.toMatchObject({
			problem: "docker-stopped",
			message: expect.stringMatching(/^Docker isn't running/),
		});
	});

	it("is stopped: its socket is there, and nothing listens on it", async () => {
		// a socket left by an engine that was killed, as Docker Desktop's is once it quits
		const socket = join(await folder(), "docker.sock");
		spawnSync(process.execPath, [
			"-e",
			`require("node:net").createServer().listen(${JSON.stringify(socket)}, () => process.kill(process.pid, "SIGKILL"))`,
		]);
		await fakeDocker("", `unix://${socket}`);
		await expect(dockerReady()).rejects.toMatchObject({ problem: "docker-stopped" });
	});

	it("is out of this user's reach: its socket refuses them", async () => {
		await fakeDocker("", `unix://${await listening(0o000)}`);
		await expect(dockerReady()).rejects.toMatchObject({
			problem: "docker-denied",
			message: expect.stringMatching(/^banda can't use Docker/),
		});
	});

	it("fails otherwise, with no code of its own: its socket answers, or is no socket", async () => {
		await fakeDocker("", `unix://${await listening()}`);
		await expect(dockerReady()).rejects.toMatchObject({ problem: "failed" });
		await fakeDocker("", "tcp://127.0.0.1:2375");
		await expect(dockerReady()).rejects.toMatchObject({ problem: "failed" });
	});

	it("is too old", async () => {
		await fakeDocker("24.0.7", "");
		await expect(dockerReady()).rejects.toThrow(/needs Docker Engine 25 or later, and this one is 24\.0\.7/);
		await expect(dockerReady()).rejects.toMatchObject({ problem: "docker-old" });
	});

	it("is new enough", async () => {
		await fakeDocker("27.3.1", "");
		await expect(dockerReady()).resolves.toBeUndefined();
	});
});

describe("the box's state", () => {
	it("says it is built while it is, and why it is off when it fails, by the failure's code", async () => {
		const seen: BoxState[] = [];
		let fail: (error: Error) => void = () => {};
		const box = openBox(
			{
				kind: "container",
				workspace: "/workspace",
				attachments: "/work/attachments",
				command: ["true"],
				ensure: (building) => {
					building?.();
					return new Promise((_, reject) => {
						fail = reject;
					});
				},
			},
			() => {},
		);
		box.watch(() => seen.push(box.state()));
		const up = box.ensure().catch(() => undefined);
		expect(box.state()).toEqual({ state: "building" });
		fail(new ComputerError("docker-stopped", "Docker isn't running: start Docker Desktop."));
		await up;
		expect(box.state()).toEqual({
			state: "offline",
			problem: "docker-stopped",
			why: "Docker isn't running: start Docker Desktop.",
		});
		expect(seen.map((s) => s.state)).toEqual(["building", "offline"]);
		await box.close();
	});
});

describe("starting the box, as the owner asks", () => {
	/** A box whose bring-ups the test settles one by one, counting them. */
	function controlled() {
		const tries: { resolve: () => void; reject: (error: unknown) => void }[] = [];
		const box = openBox(
			{
				kind: "microvm",
				workspace: "/workspace",
				attachments: "/work/attachments",
				command: ["true"],
				ensure: () => new Promise<void>((resolve, reject) => void tries.push({ resolve, reject })),
			},
			() => {},
		);
		return { box, tries };
	}

	it("calls a write the disk had no room for no-space, as the system said it, on the error or what it wraps", () => {
		const full = Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
		expect(problemOf(full)).toBe("no-space");
		expect(problemOf(new Error("The computer could not bring its earlier files", { cause: full }))).toBe("no-space");
		expect(problemOf(Object.assign(new Error("EACCES"), { code: "EACCES" }))).toBe("failed");
		// a code the thrower set is the thrower's; a `failed` one says no more than what it wraps
		expect(problemOf(new ComputerError("restart", "x", { cause: full }))).toBe("restart");
		expect(problemOf(new ComputerError("failed", "x", { cause: full }))).toBe("no-space");
		expect(problemOf(new ComputerError("failed", "x"))).toBe("failed");
	});

	it("calls anything that carries no code failed", async () => {
		const { box, tries } = controlled();
		const up = box.ensure().catch(() => undefined);
		tries[0]?.reject(new Error("msb: something nobody named"));
		await up;
		expect(box.state()).toEqual({ state: "offline", problem: "failed", why: "msb: something nobody named" });
		await box.close();
	});

	it("says it is starting until it is up or off again, and does nothing new while it is up or on its way", async () => {
		const { box, tries } = controlled();
		const seen: string[] = [];
		box.watch(() => seen.push(box.state().state));
		const first = box.ensure().catch(() => undefined);
		// on its way: it joins that bring-up, and settles with it
		let joined = false;
		const joining = box.start().then(() => (joined = true));
		expect(tries).toHaveLength(1);
		await Promise.resolve();
		expect(joined).toBe(false);
		tries[0]?.reject(new ComputerError("bundle-missing", "The bundled computer is missing."));
		await first;
		await joining;
		expect(joined).toBe(true);
		expect(box.state()).toMatchObject({ state: "offline", problem: "bundle-missing" });
		// off: it starts, and settles (never rejecting) once that attempt is over
		let settled = false;
		const started = box.start().then(() => (settled = true));
		expect(box.state()).toEqual({ state: "starting" });
		expect(tries).toHaveLength(2);
		void box.start();
		expect(tries).toHaveLength(2);
		await Promise.resolve();
		expect(settled).toBe(false);
		tries[1]?.reject(new ComputerError("bundle-missing", "The bundled computer is missing."));
		await started;
		expect(box.state()).toMatchObject({ state: "offline", problem: "bundle-missing" });
		const up = box.start();
		tries[2]?.resolve();
		await up;
		expect(box.state().state).toBe("up");
		await box.start();
		expect(tries).toHaveLength(3);
		expect(seen).toEqual(["offline", "starting", "offline", "starting", "up"]);
		await box.close();
	});
});
