/**
 * What `npm run try` holds before it opens anything: an install that is not the lockfile's is said, and every scene is
 * one that also runs against the code a branch started from, so it imports only types.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { expect, it } from "vitest";
import { mismatched } from "../scripts/dev/install.ts";
import type { Scene } from "../scripts/dev/scene.ts";
import { tempHome } from "./helpers.ts";

it("finds the package that is missing or of another version, and not one this platform leaves out", async () => {
	const root = await tempHome();
	const installed = async (path: string, version: string) => {
		await mkdir(join(root, path), { recursive: true });
		await writeFile(join(root, path, "package.json"), JSON.stringify({ version }));
	};
	await writeFile(
		join(root, "package-lock.json"),
		JSON.stringify({
			packages: {
				"": { version: "0.1.0" },
				"node_modules/a": { version: "1.0.0" },
				"node_modules/a/node_modules/b": { version: "2.0.0" },
				"node_modules/linux-only": { version: "1.0.0", optional: true },
			},
		}),
	);
	expect(mismatched(root)).toBe("node_modules/a");
	await installed("node_modules/a", "1.0.0");
	expect(mismatched(root)).toBe("node_modules/a/node_modules/b");
	await installed("node_modules/a/node_modules/b", "1.9.0");
	expect(mismatched(root)).toBe("node_modules/a/node_modules/b");
	await installed("node_modules/a/node_modules/b", "2.0.0");
	expect(mismatched(root)).toBeUndefined();
	await installed("node_modules/linux-only", "0.9.0");
	expect(mismatched(root)).toBe("node_modules/linux-only");
});

it("names each scene as its file, and every one imports only types", async () => {
	const folder = join(import.meta.dirname, "../scripts/dev/scenes");
	const files = await readdir(folder);
	expect(files.length).toBeGreaterThan(0);
	for (const file of files) {
		const { default: scene } = (await import(join(folder, file))) as { default: Scene };
		expect(`${scene.name}.ts`).toBe(basename(file));
		expect(await readFile(join(folder, file), "utf8"), file).not.toMatch(/^\s*import\s+(?!type\b)|\bimport\s*\(/m);
	}
});
