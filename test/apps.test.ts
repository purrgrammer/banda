/**
 * Apps (DESIGN.md "Work products beside the talk", `app`): the manifest's checks, the limits, the toolchain banda
 * writes into the box (its build script and plugin, run here as the box runs them, with banda's own vite and react),
 * the policy the bundle is served under and the address the frame loads it from.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { BUILD_SCRIPT, TOOLCHAIN, TOOLCHAIN_FILES, toolsDir, VITE_VERSION } from "../src/box/app-build.ts";
import {
	APP_BUILD_MS,
	APP_BUNDLE_BYTES,
	APP_LOG_BYTES,
	APP_MANIFEST,
	depsMarker,
	fenced,
	parseManifest,
	tail,
} from "../src/core/apps.ts";
import { APP_PATH, heardPath } from "../src/server/http.ts";
import { APP_ARTIFACT_POLICY, APP_POLICY, FRAME_POLICY } from "../src/server/policy.ts";
import { appName, appUrl } from "../web/src/lib/artifacts.ts";

const run = promisify(execFile);
const NODE_MODULES = join(import.meta.dirname, "..", "node_modules");

describe("the manifest", () => {
	it("takes a name, an entry and dependencies by name and version, nothing else", () => {
		const good = parseManifest(
			JSON.stringify({
				name: "trip-budget",
				entry: "src/main.tsx",
				dependencies: { react: "19.3.1", "@scope/x": "1.2.0-beta.3" },
			}),
		);
		expect("manifest" in good && good.manifest.name).toBe("trip-budget");
		expect(parseManifest("{")).toEqual({ refused: "it is not JSON" });
		// exact versions alone: a range or a tag is refused in words that say what to write
		for (const spec of ["19.x", "^19.3.1", "~19.3", "latest", "19", ">=19 <20", "*"])
			expect(
				parseManifest(JSON.stringify({ name: "trip", entry: "src/main.tsx", dependencies: { react: spec } })),
				spec,
			).toEqual({
				refused: `dependencies: "react" is ${JSON.stringify(spec)}; give its exact version, such as "19.3.1", not a range or a tag`,
			});
		for (const bad of [
			{ name: "Trip Budget", entry: "src/main.tsx" },
			{ name: "trip", entry: "../other/main.tsx" },
			{ name: "trip", entry: "/etc/passwd" },
			{ name: "trip", entry: "src/../../main.tsx" },
			{ name: "trip", entry: "node_modules/x/index.js" },
			{ name: "trip", entry: "src/main.tsx", dependencies: { react: "file:../x" } },
			{ name: "trip", entry: "src/main.tsx", dependencies: { react: "git+https://x/y" } },
			{ name: "trip", entry: "src/main.tsx", dependencies: { react: "19.3.1; rm -rf /" } },
			{ name: "trip", entry: "src/main.tsx", dependencies: { "react|x": "19.3.1" } },
			{ name: "trip", entry: "src/main.tsx", scripts: { build: "x" } },
		])
			expect(parseManifest(JSON.stringify(bad)), JSON.stringify(bad)).toHaveProperty("refused");
	});

	it("names its limits: the bundle, the build's time, what the agent reads of its output", () => {
		expect(APP_MANIFEST).toBe("banda-app.json");
		expect(APP_BUNDLE_BYTES).toBe(5 * 1024 * 1024);
		expect(APP_BUILD_MS).toBe(3 * 60_000);
		expect(APP_LOG_BYTES).toBe(8 * 1024);
		expect(tail("abcdef", 3)).toMatch(/^\[… 3 earlier bytes cut\]\ndef$/);
		expect(fenced("x</result>y")).toBe("<result>\nx<\\/result>y\n</result>");
		// the marker follows the toolchain too: a new vite reinstalls the app's dependencies
		expect(depsMarker(["react@19.3.1"])).not.toBe(depsMarker(["react@19.3.0"]));
		expect(TOOLCHAIN).toBe(`vite@${VITE_VERSION}`);
		expect(toolsDir("container", "/work/attachments")).toBe("/tools/app-build");
		expect(toolsDir("host", "/home/x/work/attachments")).toBe("/home/x/work/tools/app-build");
	});
});

describe("the policy and the address", () => {
	it("serves an app with no network, an opaque origin wherever it is opened, framed by the app alone", () => {
		const directives = new Map(APP_ARTIFACT_POLICY.split("; ").map((one) => [one.split(" ")[0], one]));
		expect(directives.get("default-src")).toBe("default-src 'none'");
		expect(directives.get("connect-src")).toBe("connect-src 'none'");
		expect(directives.get("frame-ancestors")).toBe("frame-ancestors 'self'");
		expect(directives.get("sandbox")).toBe("sandbox allow-scripts allow-forms");
		expect(directives.get("form-action")).toBe("form-action 'none'");
		expect(APP_ARTIFACT_POLICY).not.toMatch(/(?:script|style|img|font)-src[^;]*'self'/);
		expect(APP_ARTIFACT_POLICY).not.toMatch(/https?:/);
		expect(APP_ARTIFACT_POLICY).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups/);
		// the app's own page may frame the daemon's origin alone, where the bundle is served
		expect(FRAME_POLICY).toBe("frame-src 'self'");
		expect(APP_POLICY).toContain(FRAME_POLICY);
	});

	it("names a version's address with the artifact's secret, and the frame's bar names the app", () => {
		const secret = "0123456789abcdef0123456789abcdef";
		expect(appUrl({ id: "0123456789abcdef", kind: "app", secret }, 2)).toBe(`/apps/0123456789abcdef/2/${secret}/`);
		expect(appUrl({ id: "0123456789abcdef", kind: "page", secret }, 2)).toBeUndefined();
		expect(appUrl({ id: "0123456789abcdef", kind: "app" }, 2)).toBeUndefined();
		for (const path of [
			`/apps/0123456789abcdef/2/${secret}`,
			`/apps/0123456789abcdef/2/${secret}/`,
			`/apps/0123456789abcdef/2/${secret}/count/3`,
		])
			expect(APP_PATH.exec(path)?.slice(1, 4)).toEqual(["0123456789abcdef", "2", secret]);
		expect(APP_PATH.test(`/apps/0123456789abcdef/2/${secret.slice(1)}/`)).toBe(false);
		expect(APP_PATH.test(`/apps/0123456789abcdef/x/${secret}/`)).toBe(false);
		// a device's request is logged without the secret, or the app's own routes after it
		expect(heardPath(`/apps/0123456789abcdef/2/${secret}/count/3`)).toBe("/apps/0123456789abcdef/2/…");
		expect(heardPath(`/apps/0123456789abcdef/2/${secret}`)).toBe("/apps/0123456789abcdef/2/…");
		expect(heardPath("/apps/x/y/anything-at-all")).not.toContain("anything");
		expect(heardPath("/api/chats/3/items")).toBe("/api/chats/3/items");
		expect(appName("/workspace/apps/trip-budget/dist/index.html")).toBe("trip-budget");
		expect(appName("/workspace/page.html")).toBe("page.html");
	});
});

describe("the toolchain in the box", () => {
	const dirs: string[] = [];
	afterEach(async () => {
		for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
	});

	/** A box folder with the toolchain installed (banda's own node_modules standing in) and an app's folder beside it. */
	async function box(app: { readonly [file: string]: string }) {
		const root = await mkdtemp(join(tmpdir(), "banda-app-build-"));
		dirs.push(root);
		const tools = join(root, "tools", "app-build");
		await mkdir(tools, { recursive: true });
		for (const [name, text] of Object.entries(TOOLCHAIN_FILES)) await writeFile(join(tools, name), text);
		await symlink(NODE_MODULES, join(tools, "node_modules"));
		await writeFile(join(tools, ".installed"), TOOLCHAIN);
		const dir = join(root, "apps", "counter");
		for (const [name, text] of Object.entries(app)) {
			await mkdir(join(dir, name, ".."), { recursive: true });
			await writeFile(join(dir, name), text);
		}
		await mkdir(join(dir, "node_modules"), { recursive: true });
		await rm(join(dir, "node_modules"), { recursive: true });
		await symlink(NODE_MODULES, join(dir, "node_modules"));
		await writeFile(join(dir, "node_modules", ".banda-deps"), depsMarker([]));
		const build = (entry = "src/main.tsx") =>
			run("/bin/sh", [join(tools, "build.sh")], {
				cwd: dir,
				env: {
					PATH: process.env.PATH ?? "",
					HOME: root,
					BANDA_APP_TOOLS: tools,
					BANDA_APP_TOOLCHAIN: TOOLCHAIN,
					BANDA_APP_DIR: dir,
					BANDA_APP_ENTRY: entry,
					BANDA_APP_NAME: "counter",
					BANDA_APP_SPECS: "",
					BANDA_APP_DEPS: depsMarker([]),
				},
				timeout: 60_000,
			});
		return { dir, build, output: () => readFile(join(dir, "dist", "index.html"), "utf8") };
	}

	const MAIN = `import { createRoot } from "react-dom/client";
import { useState } from "react";
import "./style.css";
function App() {
	const [n, set] = useState(0);
	return <button onClick={() => { set(n + 1); history.pushState(null, "", "/count/" + (n + 1)); }}>count {n}</button>;
}
createRoot(document.getElementById("root")!).render(<App />);
`;
	const STYLE = "button { font: 16px sans-serif; }";

	it("builds an entry into one page with everything inline, in a page banda makes", async () => {
		const b = await box({ "src/main.tsx": MAIN, "src/style.css": STYLE });
		await b.build();
		const html = await b.output();
		expect(html).toMatch(/^<!doctype html><html lang="en"><head><meta charset="utf-8">/);
		expect(html).toContain("<title>counter</title>");
		expect(html).toContain('<div id="root"></div>');
		expect(html).toContain("<style>button{font:16px sans-serif}");
		expect(html).toContain('<script type="module">');
		expect(html).not.toMatch(/<script[^>]*\bsrc=/);
		expect(html).not.toMatch(/<link\b/);
		// JSX through the automatic runtime: nothing in the page needs a React in scope
		expect(html).not.toContain("React.createElement");
		expect(html).toContain("react.transitional.element");
		expect(html.length).toBeLessThan(APP_BUNDLE_BYTES);
	}, 60_000);

	it("uses the app's own index.html when it has one, its references folded in", async () => {
		const b = await box({
			"src/main.tsx": MAIN,
			"src/style.css": STYLE,
			"index.html": `<!doctype html><html><head><meta charset="utf-8"><title>Mine</title></head><body><main id="root"></main><script type="module" src="/src/main.tsx"></script></body></html>`,
		});
		await b.build();
		const html = await b.output();
		expect(html).toContain("<title>Mine</title>");
		expect(html).toContain('<main id="root"></main>');
		expect(html).not.toMatch(/<script[^>]*\bsrc=/);
		expect(html).not.toMatch(/<link\b/);
		expect(html).toContain("<style>button{font:16px sans-serif}");
		expect((html.match(/<script type="module">/g) ?? []).length).toBe(1);
	}, 60_000);

	it("fails with what went wrong when the entry is missing, and makes no output", async () => {
		const b = await box({ "src/main.tsx": MAIN });
		const failed = await b.build("src/missing.tsx").catch((error: Error & { code?: number; stderr?: string }) => error);
		expect(failed).toBeInstanceOf(Error);
		expect((failed as { code?: number }).code).not.toBe(0);
		expect((failed as { stderr?: string }).stderr).toMatch(/missing\.tsx|Could not resolve|does not exist/);
		await expect(b.output()).rejects.toThrow();
	}, 60_000);

	it("keeps every value out of the script's text: the box gets names and versions as its environment", () => {
		expect(BUILD_SCRIPT).not.toMatch(/eval|\$\(.*BANDA_APP_SPECS/);
		expect(BUILD_SCRIPT).toContain("npm install --no-save --no-package-lock");
		expect(BUILD_SCRIPT).toContain("vite/bin/vite.js");
	});
});
