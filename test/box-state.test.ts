/**
 * What the app is told about the box when it does not come up: Docker missing, stopped, out of reach or too old, each
 * with its code, set where docker failed; and that it is being built, the first run.
 */
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type BoxState, openBox } from "../src/box/box.ts";
import { DOCKER_MIN, dockerReady, dockerTrouble, engineTooOld } from "../src/box/container.ts";
import { ComputerError } from "../src/box/problem.ts";
import { until } from "./helpers.ts";

describe("Docker's trouble, in plain words", () => {
	it("names a missing Docker, a stopped one and one out of this user's reach", () => {
		expect(dockerTrouble({ code: "ENOENT" }, "")).toMatchObject({
			problem: "docker-missing",
			message: expect.stringMatching(/^Docker isn't installed/),
		});
		expect(
			dockerTrouble(
				{ code: 1 },
				"Cannot connect to the Docker daemon at unix:///Users/x/.docker/run/docker.sock. Is the docker daemon running?",
			),
		).toMatchObject({ problem: "docker-stopped", message: expect.stringMatching(/^Docker isn't running/) });
		expect(
			dockerTrouble(
				{ code: 1 },
				'error during connect: Get "http://%2F%2F.%2Fpipe%2Fdocker_engine/v1.45/version": open //./pipe/docker_engine: The system cannot find the file specified.',
			),
		).toMatchObject({ problem: "docker-stopped" });
		expect(
			dockerTrouble(
				{ code: 1 },
				"permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock",
			),
		).toMatchObject({ problem: "docker-denied", message: expect.stringMatching(/^banda can't use Docker/) });
		expect(dockerTrouble({ code: 1 }, "Error response from daemon: No such container: x")).toBeUndefined();
	});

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
	afterEach(() => {
		process.env.PATH = path;
	});
	/** A `docker` on the path that prints `stdout` and `stderr` and exits with `code`. */
	async function fakeDocker(stdout: string, stderr: string, code: number) {
		const bin = await mkdtemp(join(tmpdir(), "banda-fake-docker-"));
		const script = join(bin, "docker");
		await writeFile(script, `#!/bin/sh\nprintf '%s' '${stdout}'\nprintf '%s' '${stderr}' >&2\nexit ${code}\n`);
		await chmod(script, 0o755);
		process.env.PATH = `${bin}:${path}`;
	}

	it("is stopped", async () => {
		await fakeDocker(
			"",
			"Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?",
			1,
		);
		await expect(dockerReady()).rejects.toThrow(/^Docker isn't running/);
		await expect(dockerReady()).rejects.toMatchObject({ problem: "docker-stopped" });
	});

	it("is too old", async () => {
		await fakeDocker("24.0.7", "", 0);
		await expect(dockerReady()).rejects.toThrow(/needs Docker Engine 25 or later, and this one is 24\.0\.7/);
		await expect(dockerReady()).rejects.toMatchObject({ problem: "docker-old" });
	});

	it("fails otherwise, with no code of its own", async () => {
		await fakeDocker("", "Error response from daemon: something else", 1);
		await expect(dockerReady()).rejects.toMatchObject({ problem: "failed" });
	});

	it("is new enough", async () => {
		await fakeDocker("27.3.1", "", 0);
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

	it("calls anything that carries no code failed", async () => {
		const { box, tries } = controlled();
		const up = box.ensure().catch(() => undefined);
		tries[0]?.reject(new Error("msb: something nobody named"));
		await up;
		expect(box.state()).toEqual({ state: "offline", problem: "failed", why: "msb: something nobody named" });
		await box.close();
	});

	it("says it is starting until it is up or off again, and does nothing while it is up or on its way", async () => {
		const { box, tries } = controlled();
		const seen: string[] = [];
		box.watch(() => seen.push(box.state().state));
		box.start();
		expect(tries).toHaveLength(0);
		const first = box.ensure().catch(() => undefined);
		tries[0]?.reject(new ComputerError("bundle-missing", "The bundled computer is missing."));
		await first;
		expect(box.state()).toMatchObject({ state: "offline", problem: "bundle-missing" });
		box.start();
		expect(box.state()).toEqual({ state: "starting" });
		expect(tries).toHaveLength(2);
		box.start();
		expect(tries).toHaveLength(2);
		tries[1]?.reject(new ComputerError("bundle-missing", "The bundled computer is missing."));
		await until(() => box.state().state === "offline");
		box.start();
		tries[2]?.resolve();
		await until(() => box.state().state === "up");
		box.start();
		expect(tries).toHaveLength(3);
		expect(seen).toEqual(["offline", "starting", "offline", "starting", "up"]);
		await box.close();
	});
});
