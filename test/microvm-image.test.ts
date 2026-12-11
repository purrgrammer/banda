/**
 * The computer's images come only from the bundle's verified archives (src/box/microvm.ts `image`): an image already under
 * an image's name is used only when it is the bundle's, and one an earlier version loaded there is replaced, not
 * refused. Whether its files are all there is the runtime's to say, when a machine is made of it (`create`): should it
 * say the image is not cached (a cleaner took a layer, #157), the image is loaded again once and the machine made.
 */
import { describe, expect, it } from "vitest";
import { create, EarlierRuntimeFiles, image, StaleRuntime } from "../src/box/microvm.ts";
import type { MicrovmAssets } from "../src/box/microvm-assets.ts";

const asset = {
	archive: "/bundle/box.tar",
	ref: "banda-box:8abb9b1df49e",
	digest: "sha256:new",
} as MicrovmAssets["box"];
const manifest = "sha256:manifest";

/**
 * A runtime holding `held` under the box's name, whose archive loads `loads`, and whose `create`s fail in turn with
 * `creates` (`undefined` makes the machine; once they run out, every one does).
 */
async function runtime(
	held: string | undefined,
	{ loads = asset.digest, creates = [] as (string | undefined)[] } = {},
) {
	let present = held;
	const asked: string[] = [];
	const run = async (args: readonly string[]) => {
		asked.push(args.slice(0, 2).join(" "));
		if (args[0] === "create") {
			const failure = creates.shift();
			if (failure !== undefined) throw new Error(`The computer could not create: ${failure}`);
		}
		if (args[0] === "image" && args[1] === "inspect") {
			if (present === undefined) throw new Error(`image not found: ${asset.ref}`);
			return JSON.stringify({ digest: manifest, config: { digest: present }, architecture: "arm64", os: "linux" });
		}
		if (args[0] === "image" && args[1] === "remove") present = undefined;
		if (args[0] === "load") present = loads;
		return "";
	};
	const inspect = async (name: string) => {
		asked.push(`inspect ${name}`);
		return undefined;
	};
	const remove = async (name: string) => {
		asked.push(`remove ${name}`);
	};
	return {
		computer: { run, inspect, remove, assets: { target: "darwin-arm64" } } as unknown as Parameters<typeof create>[0],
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

	it("uses the image there when it is the bundle's, loading nothing", async () => {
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
		await expect(image(computer, asset, () => {}, signal)).rejects.toMatchObject({ problem: "bundle-corrupt" });
	});
});

describe("making a machine of an image", () => {
	// msb 0.7.14's own words, as `create --pull never` said them in the spike with a layer gone
	const notCached = `error: image error: image not cached: docker.io/library/${asset.ref}`;
	const make = (computer: Parameters<typeof create>[0], building = () => {}) =>
		create(computer, asset, manifest, "banda-microvm-0123456789-0123456789ab", ["--memory", "4G"], building, signal);

	it("makes it once, asking nothing more, when the runtime has the image", async () => {
		const { computer, asked } = await runtime(asset.digest);
		await make(computer);
		expect(asked).toEqual(["create --name"]);
	});

	it("loads the image again from its archive and makes it once more when the runtime says it is not cached", async () => {
		// the files went after `image` looked: the runtime refuses, and its database still says the image is there
		const { computer, asked } = await runtime(asset.digest, { creates: [notCached] });
		let built = 0;
		await make(computer, () => built++);
		expect(asked).toEqual([
			"create --name",
			...reloaded,
			"inspect banda-microvm-0123456789-0123456789ab",
			"create --name",
		]);
		expect(built).toBe(1);
	});

	it("says so to the owner, trying no third time, when the image is still not cached after loading it again", async () => {
		const { computer, asked } = await runtime(asset.digest, { creates: [notCached, notCached, undefined] });
		await expect(make(computer)).rejects.toThrow(
			"its image is missing from its runtime even after banda loaded it again from its own copy",
		);
		expect(asked.filter((command) => command === "create --name")).toHaveLength(2);
		const again = await runtime(asset.digest, { creates: [notCached, notCached] });
		await expect(make(again.computer)).rejects.toMatchObject({ problem: "restart" });
	});

	it("loads nothing again for any other refusal, which it passes on as it is", async () => {
		const { computer, asked } = await runtime(asset.digest, { creates: ["error: not enough memory"] });
		await expect(make(computer)).rejects.toThrow("The computer could not create: error: not enough memory");
		expect(asked).toEqual(["create --name"]);
	});

	it("never makes a machine of an archive that loads another image than the one it was asked for", async () => {
		const { computer, asked } = await runtime(asset.digest, { creates: [notCached], loads: "sha256:tampered" });
		await expect(make(computer)).rejects.toMatchObject({
			problem: "bundle-corrupt",
			message: expect.stringContaining("differs from its verified bundle"),
		});
		expect(asked.filter((command) => command === "create --name")).toHaveLength(1);
	});
});

describe("files an earlier version kept", () => {
	it("found while banda runs, ask for a restart, and are never taken for a runtime a start may reopen", () => {
		const earlier = new EarlierRuntimeFiles("/tmp/banda-msb-1-0");
		expect(earlier).not.toBeInstanceOf(StaleRuntime);
		expect(earlier).toMatchObject({ problem: "restart", message: expect.stringContaining("Restart banda") });
	});
});
