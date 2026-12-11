/**
 * The computer's images come only from the bundle's verified archives (src/box/microvm.ts `image`): an image already under
 * an image's name is used only when it is the bundle's and the runtime's files for it are all there, and one an earlier
 * version loaded there, or one whose files went (a cleaner took a layer, #157), is replaced, not refused. A fake runtime
 * whose `load` writes those files, as msb 0.7.14 lays them out, in a temp folder.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { image } from "../src/box/microvm.ts";
import type { MicrovmAssets } from "../src/box/microvm-assets.ts";

const asset = {
	archive: "/bundle/box.tar",
	ref: "banda-box:8abb9b1df49e",
	digest: "sha256:new",
} as MicrovmAssets["box"];
const sha = (text: string) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const manifest = sha("manifest");
const layers = [sha("layer-1"), sha("layer-2")];
const safe = (digest: string) => digest.replace(":", "_");

let files: string;
beforeEach(async () => {
	files = await mkdtemp(join(tmpdir(), "banda-microvm-image-"));
});
afterEach(async () => {
	await rm(files, { recursive: true, force: true });
});

/** The runtime's files for the image, as a load leaves them: each an EROFS image or a non-empty file. */
const paths = () => ({
	layer: join(files, "cache", "layers", `${safe(layers[1] ?? "")}.erofs`),
	fsmeta: join(files, "cache", "fsmeta", `${safe(manifest)}.erofs`),
	vmdk: join(files, "cache", "vmdk", `${safe(manifest)}.vmdk`),
	description: join(
		files,
		"cache",
		"manifests",
		`${createHash("sha256").update(`docker.io/library/${asset.ref}`).digest("hex")}.json`,
	),
});
async function store() {
	const erofs = Buffer.alloc(8192);
	erofs.writeUInt32LE(0xe0f5e1e2, 1024);
	for (const directory of ["layers", "fsmeta", "vmdk", "manifests"])
		await mkdir(join(files, "cache", directory), { recursive: true });
	for (const layer of layers) await writeFile(join(files, "cache", "layers", `${safe(layer)}.erofs`), erofs);
	await writeFile(paths().fsmeta, erofs);
	await writeFile(paths().vmdk, "# Disk DescriptorFile\n");
	await writeFile(paths().description, "{}");
}

/** A runtime holding `held` under the box's name, whose archive loads `loads` (with its files unless `stores` is false). */
async function runtime(held: string | undefined, { loads = asset.digest, stores = true } = {}) {
	let present = held;
	if (held !== undefined) await store();
	const asked: string[] = [];
	const run = async (args: readonly string[]) => {
		asked.push(args.slice(0, 2).join(" "));
		if (args[0] === "image" && args[1] === "inspect") {
			if (present === undefined) throw new Error(`image not found: ${asset.ref}`);
			return JSON.stringify({
				reference: asset.ref,
				digest: manifest,
				config: { digest: present },
				layers: layers.map((diff_id) => ({ diff_id })),
				architecture: "arm64",
				os: "linux",
			});
		}
		if (args[0] === "image" && args[1] === "remove") {
			present = undefined;
			await rm(join(files, "cache"), { recursive: true, force: true });
		}
		if (args[0] === "load") {
			present = loads;
			if (stores) await store();
		}
		return "";
	};
	return {
		computer: { run, files, assets: { target: "darwin-arm64" } } as unknown as Parameters<typeof image>[0],
		asked,
	};
}

const signal = new AbortController().signal;
const reloaded = ["image inspect", "image remove", "load --input", "image inspect"];

describe("the computer's images", () => {
	it("loads an image that is not there from its archive", async () => {
		const { computer, asked } = await runtime(undefined);
		let built = 0;
		expect(await image(computer, asset, () => built++, signal)).toBe(manifest);
		expect(asked).toEqual(["image inspect", "load --input", "image inspect"]);
		expect(built).toBe(1);
	});

	it("uses the image there when it is the bundle's and its files are all there, loading nothing", async () => {
		const { computer, asked } = await runtime(asset.digest);
		let built = 0;
		expect(await image(computer, asset, () => built++, signal)).toBe(manifest);
		expect(asked).toEqual(["image inspect"]);
		expect(built).toBe(0);
	});

	it("replaces an earlier version's image under the same name from the archive", async () => {
		const { computer, asked } = await runtime("sha256:old");
		expect(await image(computer, asset, () => {}, signal)).toBe(manifest);
		expect(asked).toEqual(reloaded);
	});

	it("refuses an archive that does not load the bundle's image", async () => {
		const { computer } = await runtime("sha256:old", { loads: "sha256:tampered" });
		await expect(image(computer, asset, () => {}, signal)).rejects.toThrow("differs from its verified bundle");
	});

	it.each([
		["a layer the cleaner took", (path: ReturnType<typeof paths>) => rm(path.layer)],
		["a layer cut short", (path: ReturnType<typeof paths>) => truncate(path.layer, 2000)],
		[
			"a layer that is not an EROFS image",
			(path: ReturnType<typeof paths>) => writeFile(path.layer, Buffer.alloc(4096)),
		],
		["its filesystem metadata", (path: ReturnType<typeof paths>) => rm(path.fsmeta)],
		["its disk descriptor", (path: ReturnType<typeof paths>) => rm(path.vmdk)],
		["its description under its name", (path: ReturnType<typeof paths>) => rm(path.description)],
	])("loads the bundle's image again when the database says it is there but %s is missing", async (_, lose) => {
		const { computer, asked } = await runtime(asset.digest);
		await lose(paths());
		let built = 0;
		expect(await image(computer, asset, () => built++, signal)).toBe(manifest);
		expect(asked).toEqual(reloaded);
		expect(built).toBe(1);
	});

	it("says so when loading leaves the runtime's files missing, instead of making a machine that cannot start", async () => {
		const { computer } = await runtime(undefined, { stores: false });
		await expect(image(computer, asset, () => {}, signal)).rejects.toThrow(
			"the runtime's files for it are missing after loading it",
		);
	});
});
