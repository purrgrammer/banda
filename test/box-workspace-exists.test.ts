/**
 * Whether a box's workspace has ever been made (`BoxSetup.exists`), asked without bringing it up: the host box's
 * folder, the computer's folder in the home, the container's volume. A workspace that never existed holds nothing, so
 * memory reads answer at once (`boxMemory`); one that exists is read through the box, waiting for it as any read does.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openBox } from "../src/box/box.ts";
import { containerBox, dockerAvailable } from "../src/box/container.ts";
import { hostBox } from "../src/box/host.ts";
import { microvmBox } from "../src/box/microvm.ts";
import { context } from "../src/core/store.ts";
import { boxMemory } from "../src/server/memory.ts";
import { tempHome } from "./helpers.ts";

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

	it("a box answers true once its workspace was made, and a setup that says nothing is read as existing", async () => {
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
