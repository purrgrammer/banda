/**
 * Whether a box's workspace has ever been made (`BoxSetup.exists`), asked without bringing it up: the host box's
 * folder, the computer's folder in the home, the container's volume. A workspace that never existed holds nothing, so
 * memory reads answer at once (`boxMemory`); one that exists is read through the box, waiting for it as any read does.
 */
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openBox } from "../src/box/box.ts";
import { containerBox, containerName, dockerAvailable } from "../src/box/container.ts";
import type { Docker } from "../src/box/docker-import.ts";
import { hostBox } from "../src/box/host.ts";
import { computerWorkspaceExists, microvmBox } from "../src/box/microvm.ts";
import { context } from "../src/core/store.ts";
import { boxMemory } from "../src/server/memory.ts";
import { tempHome, until } from "./helpers.ts";

describe("whether a box's workspace exists", () => {
	it("host: the workspace folder, made at its first bring-up", async () => {
		const home = await tempHome();
		const setup = hostBox(home);
		expect(await setup.exists?.()).toBe(false);
		await setup.ensure();
		expect(await setup.exists?.()).toBe(true);
	});

	it("computer: its workspace folder in the home's computer storage, asked without a bring-up", async () => {
		const home = await tempHome();
		const setup = microvmBox(home);
		expect(await setup.exists?.()).toBe(false);
		await mkdir(join(home, "computer", "workspace"), { recursive: true });
		expect(await setup.exists?.()).toBe(true);
		await setup.close?.();
	});

	it("container: its workspace volume, asked of Docker without a bring-up", async (test) => {
		if (!(await dockerAvailable())) return test.skip();
		const setup = containerBox(await tempHome());
		expect(await setup.exists?.()).toBe(false);
		await setup.close?.();
	});

	it("a box answers true once its workspace was made, asked again when its state moved; a setup that says nothing is read as existing", async () => {
		let asked = 0;
		let made = false;
		const box = openBox(
			{
				...hostBox(await tempHome()),
				exists: async () => {
					asked++;
					return made;
				},
			},
			() => {},
		);
		expect(await box.exists()).toBe(false);
		made = true;
		// asked again once the box's state moved (its bring-up ended), then known for good
		box.warm();
		await until(() => box.state().state === "up");
		expect(await box.exists()).toBe(true);
		expect(await box.exists()).toBe(true);
		expect(asked).toBe(2);
		await box.close();
		const silent = openBox({ ...hostBox(await tempHome()), exists: undefined }, () => {});
		expect(await silent.exists()).toBe(true);
		await silent.close();
	});

	it("memory of a workspace never made is none, at once, with no bring-up; one made is read through the box", async () => {
		const home = await tempHome();
		let brought = 0;
		const setup = hostBox(home);
		const box = openBox(
			{
				...setup,
				ensure: async (building, shutdown) => {
					brought++;
					return setup.ensure(building, shutdown);
				},
			},
			() => {},
		);
		const files = boxMemory({ env: () => box.env(), root: box.workspace, exists: () => box.exists() });
		expect(await files.read("memory/global.md", context)).toBeUndefined();
		expect(await files.list(context)).toEqual([]);
		expect(brought).toBe(0);
		await mkdir(join(home, "workspace", "memory"), { recursive: true });
		await files.write("memory/global.md", "- a fact\n", context);
		expect(brought).toBeGreaterThan(0);
		expect(await files.read("memory/global.md", context)).toContain("a fact");
		await box.close();
	});
});

describe("a workspace reached through a link, and the question asked once per state", () => {
	it("host and computer: a linked workspace exists, as every read of it goes through the link", async () => {
		const elsewhere = await tempHome();
		const home = await tempHome();
		await symlink(join(elsewhere, "real"), join(home, "workspace"));
		// a link to nothing is no workspace; to a folder, one
		expect(await hostBox(home).exists?.()).toBe(false);
		await mkdir(join(elsewhere, "real"), { recursive: true });
		expect(await hostBox(home).exists?.()).toBe(true);
		const computer = await tempHome();
		await mkdir(join(computer, "computer"), { recursive: true });
		await symlink(join(elsewhere, "real"), join(computer, "computer", "workspace"));
		const setup = microvmBox(computer);
		expect(await setup.exists?.()).toBe(true);
		await setup.close?.();
	});

	it("asks the setup once per state of the box, and again once the state moved", async () => {
		let asked = 0;
		let made = false;
		let bring!: () => void;
		const setup = hostBox(await tempHome());
		const box = openBox(
			{
				...setup,
				ensure: () =>
					new Promise<void>((resolve) => {
						bring = () => {
							made = true;
							resolve();
						};
					}),
				exists: async () => {
					asked++;
					return made;
				},
			},
			() => {},
		);
		// a bring-up under way: three reads, one question
		box.warm();
		expect(await Promise.all([box.exists(), box.exists(), box.exists()])).toEqual([false, false, false]);
		expect(asked).toBe(1);
		bring();
		await until(() => box.state().state === "up");
		expect(await box.exists()).toBe(true);
		expect(asked).toBe(2);
		expect(await box.exists()).toBe(true);
		expect(asked).toBe(2);
		await box.close();
	});
});

describe("a home that comes from the Docker computer", () => {
	/** A Docker that holds `volumes` of the home's box, as the import's own listing asks for them. */
	const holding = (home: string, volumes: readonly string[]): Docker => {
		const box = containerName(home);
		return async (args) => (args[0] === "volume" ? volumes.map((volume) => `${box}-${volume}`).join("\n") : "");
	};

	it("has its workspace before its first bring-up brings it from Docker, by the volume that bring-up reads", async () => {
		const home = await tempHome();
		// no computer folder yet, the workspace in Docker's volume: a workspace there is
		expect(await computerWorkspaceExists(home, holding(home, ["workspace", "work"]))).toBe(true);
		// Docker holds nothing of this home, or nothing of its workspace: none
		expect(await computerWorkspaceExists(home, holding(home, []))).toBe(false);
		expect(await computerWorkspaceExists(home, holding(home, ["work"]))).toBe(false);
		// the computer's folder made (the import done, or a fresh computer): the folder says, Docker is not asked
		await mkdir(join(home, "computer"), { recursive: true });
		expect(await computerWorkspaceExists(home, holding(home, ["workspace"]))).toBe(false);
		await mkdir(join(home, "computer", "workspace"), { recursive: true });
		expect(await computerWorkspaceExists(home, holding(home, []))).toBe(true);
	});
});
