import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { FLAT_EYES_VERSION, flattenEyes, installedVersion, SOCKET_MODULE } from "../web/scripts/flat-eyes.ts";

const root = dirname(createRequire(import.meta.url).resolve("open-bot-avatar/package.json"));
const modules = ["dist/dom/materials/socket.js", "src/dom/materials/socket.ts"].map((file) => join(root, file));

describe("fluffy and glass draw flat's eye silhouette (web/scripts/flat-eyes.ts)", () => {
	it("is written against the installed open-bot-avatar: a bump must re-check the rewrite", () => {
		expect(installedVersion(), "open-bot-avatar changed version: check web/scripts/flat-eyes.ts against it").toBe(
			FLAT_EYES_VERSION,
		);
	});

	it("finds the socket module where the build loads it, built and as source", () => {
		for (const file of modules) expect(SOCKET_MODULE.test(file), file).toBe(true);
	});

	it("rewrites every part of the bead's shape in both, and nothing else", () => {
		for (const file of modules) {
			const code = readFileSync(file, "utf8");
			const out = flattenEyes(code);
			expect(out).toContain("return 1;");
			expect(out).toContain("const taper = 1;");
			expect(out).toContain("const cant = 0;");
			expect(out.length).toBeLessThan(code.length);
		}
	});

	it("keeps an eye's full height where the library buries part of it", async () => {
		const file = modules[0] as string;
		const code = flattenEyes(readFileSync(file, "utf8"));
		// a data URL has no directory: its one relative import points at the library's own
		const url = `data:text/javascript,${encodeURIComponent(code.replaceAll("'../eye.js'", `'${pathToFileURL(join(dirname(file), "../eye.js")).href}'`))}`;
		const original = (await import(pathToFileURL(file).href)) as { exposedHeight: (w: number, h: number) => number };
		const flat = (await import(url)) as { exposedHeight: (w: number, h: number) => number };
		expect(original.exposedHeight(4, 12)).toBeLessThan(1);
		for (const [w, h] of [
			[4, 12],
			[12, 4],
			[6, 6],
		] as const)
			expect(flat.exposedHeight(w, h), `${w}×${h}`).toBe(1);
	});

	it("fails naming itself when the module no longer holds what it rewrites", () => {
		expect(() => flattenEyes("export function exposedHeight() { return 0.7; }")).toThrow(/flat-eyes\.ts/);
	});
});
