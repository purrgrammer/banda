/** A release stages its computer without asking to reuse a kept native runtime: it always compiles its own. */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const bundle = vi.hoisted(() => ({ stage: vi.fn<(options: { reuseRuntime?: boolean }) => Promise<never>>() }));
vi.mock("../scripts/microvm-bundle.ts", () => ({ stageMicrovmBundle: bundle.stage }));

const homes: string[] = [];
afterEach(async () => {
	bundle.stage.mockReset();
	for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true });
});

class Staged extends Error {}

it("a release stages its computer without reusing a kept runtime", async () => {
	const { stageApp } = await import("../scripts/stage.ts");
	const root = await mkdtemp(join(tmpdir(), "banda-stage-runtime-"));
	homes.push(root);
	for (const directory of ["dist/cli", "web/dist", "box", "proxy"])
		await mkdir(join(root, directory), { recursive: true });
	await writeFile(join(root, "dist/cli/index.js"), "");
	await writeFile(join(root, "web/dist/index.html"), "");
	bundle.stage.mockRejectedValue(new Staged());
	await expect(
		stageApp(root, join(root, "out"), { platform: process.platform, arch: process.arch }),
	).rejects.toBeInstanceOf(Staged);
	expect(bundle.stage).toHaveBeenCalledOnce();
	expect(bundle.stage.mock.calls[0]?.[0].reuseRuntime).toBeUndefined();
});
