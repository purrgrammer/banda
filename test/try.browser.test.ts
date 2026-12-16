/**
 * Every scene of `npm run try` gets there, at both widths, so the way agents see the app does not rot: on the app as it
 * is built and the daemon serves it, with the fact it claims in the store. Light only: the colour scheme changes
 * neither. The command around it (the throwaway environment, the folder, `--base`) is its own run's to show.
 */
import { mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { capture } from "../scripts/dev/capture.ts";
import type { Scene } from "../scripts/dev/scene.ts";
import { webBuild } from "../scripts/dev/web-build.ts";
import { tempHome } from "./helpers.ts";
import { hasChrome } from "./smoke/chrome.ts";

const SCENES = join(import.meta.dirname, "../scripts/dev/scenes");
const names = (await readdir(SCENES)).map((file) => file.replace(/\.ts$/, ""));

let web = "";
beforeAll(async () => {
	if (hasChrome()) web = await webBuild();
});

it.skipIf(!hasChrome()).each(names)(
	"gets to %s at both widths, with its fact stored and its images taken",
	async (name) => {
		const root = await tempHome();
		const out = join(root, "out");
		await mkdir(out);
		const { default: scene } = (await import(join(SCENES, `${name}.ts`))) as { default: Scene };
		const { frames, facts, errors } = await capture(scene, { root, web, out, schemes: ["light"] });
		expect(errors).toEqual([]);
		expect(Object.keys(facts)).toEqual(["desktop", "phone"]);
		expect(frames).toEqual(expect.arrayContaining([`${name}-desktop-light.png`, `${name}-phone-light.png`]));
		for (const frame of frames) expect((await stat(join(out, frame))).size, frame).toBeGreaterThan(1000);
	},
	120_000,
);
