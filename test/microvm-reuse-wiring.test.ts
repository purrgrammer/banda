/**
 * Only the development computer (`--prepare`) reuses a kept native runtime; the release's staging always compiles its
 * own. Driven through the staging code with the runtime build replaced by a spy, so no Docker or Rust is needed.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { imageSpecs } from "../src/box/container.ts";
import { MICROVM_PLATFORMS, microvmTarget } from "../src/box/microvm-assets.ts";

const staged = vi.hoisted(() => ({
	build: vi.fn<(options: { reuse?: boolean }) => Promise<never>>(),
	config: { name: "", bytes: Buffer.from("") },
	refs: [] as string[],
}));
vi.mock("../scripts/microvm-runtime.ts", () => ({ buildMicrovmRuntime: staged.build }));
vi.mock("node:child_process", async (original) => ({
	...(await original<typeof import("node:child_process")>()),
	execFileSync: (program: string, args: string[]) => {
		if (program === "tar" && args[0] === "-xOf")
			return args[2] === "manifest.json"
				? JSON.stringify([{ Config: staged.config.name, RepoTags: staged.refs }])
				: staged.config.bytes;
		if (program === "/usr/bin/codesign")
			return "<key>com.apple.security.hypervisor</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/>";
		return "";
	},
}));
vi.mock("../src/box/microvm-assets.ts", async (original) => {
	const actual = await original<typeof import("../src/box/microvm-assets.ts")>();
	const target = actual.microvmTarget(process);
	return {
		...actual,
		verifyBundleFile: async (directory: string, path: string) => join(directory, path),
		fileSha256: async () => (target === undefined ? "" : actual.MICROVM_PLATFORMS[target].sha256),
	};
});

const homes: string[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	staged.build.mockReset();
	for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true });
});

const target = microvmTarget(process);
const sum = (bytes: string) => createHash("sha256").update(bytes).digest("hex");
class Built extends Error {}

/** A checkout whose verified inputs are in place, so staging reaches the runtime build. */
async function checkout() {
	if (target === undefined) throw new Error("The development computer requires a native target.");
	const root = await mkdtemp(join(tmpdir(), "banda-reuse-wiring-"));
	homes.push(root);
	const arch = MICROVM_PLATFORMS[target].arch;
	const specs = [
		...(await imageSpecs({ arch, boxTarget: "boot" })),
		...(await imageSpecs({ arch, boxTarget: "browser" })),
	];
	const ref = (role: string) => specs.find((spec) => spec.tag.startsWith(`banda-${role}:`))?.tag ?? "";
	const config = Buffer.from(JSON.stringify({ architecture: arch === "arm64" ? "arm64" : "amd64", os: "linux" }));
	const digest = createHash("sha256").update(config).digest("hex");
	staged.config = { name: `${digest}.json`, bytes: config };
	staged.refs = ["box", "proxy", "browser"].map(ref);
	const images = join(root, "images");
	await mkdir(images);
	const browser = `banda-browser-${sum("browser")}.tar`;
	await writeFile(join(images, browser), "browser");
	const image = (role: "box" | "proxy") => ({
		archive: `${role}.tar`,
		sha256: sum(role),
		ref: ref(role),
		digest: `sha256:${digest}`,
	});
	await writeFile(
		join(images, "images.json"),
		JSON.stringify({
			target: `linux-${arch}`,
			box: image("box"),
			proxy: image("proxy"),
			browser: { archive: browser, sha256: sum("browser"), ref: ref("browser"), digest: `sha256:${digest}`, bytes: 7 },
		}),
	);
	await writeFile(join(root, "package.json"), JSON.stringify({ version: "0.0.0-test" }));
	await writeFile(join(root, "vendor.tar.gz"), "vendor");
	vi.stubEnv("BANDA_COMPUTER_IMAGES", images);
	vi.stubEnv("BANDA_MICROVM_ARCHIVE", join(root, "vendor.tar.gz"));
	staged.build.mockRejectedValue(new Built());
	return { root, out: join(root, "out"), target: { platform: process.platform, arch: process.arch } };
}

it.skipIf(target === undefined)("the development computer asks to reuse a kept runtime", async () => {
	const { prepareDevelopmentComputer } = await import("../scripts/microvm-bundle.ts");
	const c = await checkout();
	await expect(prepareDevelopmentComputer({ root: c.root, out: c.out })).rejects.toBeInstanceOf(Built);
	expect(staged.build).toHaveBeenCalledOnce();
	expect(staged.build.mock.calls[0]?.[0].reuse).toBe(true);
});

it.skipIf(target === undefined)("staging reuses only when asked", async () => {
	const { stageMicrovmBundle } = await import("../scripts/microvm-bundle.ts");
	const c = await checkout();
	await expect(stageMicrovmBundle({ ...c, reuseRuntime: true })).rejects.toBeInstanceOf(Built);
	await expect(stageMicrovmBundle(c)).rejects.toBeInstanceOf(Built);
	expect(staged.build.mock.calls.map(([options]) => options.reuse)).toEqual([true, false]);
});
