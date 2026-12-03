/**
 * What builds an app in the box (DESIGN.md "Work products beside the talk", `app`): the files banda writes under the
 * box's tools folder before each build, as data the box runs, never anything the box wrote. Vite, pinned to the version
 * banda itself builds with, is the one dependency installed there; the plugin that folds the build into one HTML file
 * is banda's own, so nothing else is fetched and the output's shape is banda's contract: everything inline, no request
 * at all once the page is loaded.
 *
 * The manifest's dependencies are installed beside the sources (`apps/<name>/node_modules`), once per set of them: a
 * marker holds the set installed, so a rebuild with the same manifest installs nothing. The output is
 * `apps/<name>/dist/index.html`, which `publish` reads back as the artifact's version.
 */
import { posix } from "node:path";
import type { BoxKind } from "./box.ts";

/** The vite banda builds apps with: the one banda builds its own web app with (package.json), moved in lockstep. */
export const VITE_VERSION = "7.3.7";

/** What a box's toolchain marker holds once it is installed. */
export const TOOLCHAIN = `vite@${VITE_VERSION}`;

/** The output a build leaves beside the manifest: the artifact's bytes. */
export const APP_OUTPUT = "dist/index.html";

/** The variables the build script reads; its arguments, in the box's environment. */
export type BuildEnvironment = {
	/** The toolchain's folder in the box. */
	readonly BANDA_APP_TOOLS: string;
	/** What the toolchain marker must hold (`TOOLCHAIN`). */
	readonly BANDA_APP_TOOLCHAIN: string;
	/** The app's folder: the manifest's. */
	readonly BANDA_APP_DIR: string;
	/** The entry, relative to the folder. */
	readonly BANDA_APP_ENTRY: string;
	/** The app's name, the page's title when it has no index.html of its own. */
	readonly BANDA_APP_NAME: string;
	/** The dependencies as `name@spec`, space separated; validated to hold no shell character. */
	readonly BANDA_APP_SPECS: string;
	/** A hash of the specs: what the dependencies marker holds once they are installed. */
	readonly BANDA_APP_DEPS: string;
};

/** Where the toolchain lives in a box of `kind`: the box's tools folder, or the host home's work folder. */
export const toolsDir = (kind: BoxKind, attachments: string) =>
	kind === "host" ? posix.join(posix.dirname(attachments), "tools", "app-build") : "/tools/app-build";

/** The toolchain's package.json: vite alone. */
export const PACKAGE_JSON = `${JSON.stringify({ name: "banda-app-build", private: true, dependencies: { vite: VITE_VERSION } }, null, "\t")}\n`;

/**
 * The build, as a POSIX shell script: node and npm must be on PATH (agents install software under /tools); the toolchain
 * is installed once per version, the dependencies once per set; then vite builds with banda's config. Every path and
 * spec it takes comes through its environment, validated by the daemon: nothing in it is interpolated.
 */
export const BUILD_SCRIPT = `#!/bin/sh
# banda builds an app here (src/box/app-build.ts writes this file): one HTML with everything inline, at dist/index.html.
set -eu
tools="$BANDA_APP_TOOLS"
for program in node npm; do
	if ! command -v "$program" >/dev/null 2>&1; then
		echo "$program is not installed: install Node.js (node and npm on PATH, under /tools) and publish again" >&2
		exit 2
	fi
done
if [ "$(cat "$tools/.installed" 2>/dev/null || true)" != "$BANDA_APP_TOOLCHAIN" ]; then
	echo "installing $BANDA_APP_TOOLCHAIN"
	(cd "$tools" && npm install --no-audit --no-fund --loglevel=error)
	printf %s "$BANDA_APP_TOOLCHAIN" > "$tools/.installed"
fi
cd "$BANDA_APP_DIR"
if [ "$(cat node_modules/.banda-deps 2>/dev/null || true)" != "$BANDA_APP_DEPS" ]; then
	echo "installing dependencies"
	rm -f node_modules/.banda-deps
	mkdir -p node_modules
	if [ -n "$BANDA_APP_SPECS" ]; then
		npm install --no-save --no-package-lock --no-audit --no-fund --loglevel=error $BANDA_APP_SPECS
	fi
	printf %s "$BANDA_APP_DEPS" > node_modules/.banda-deps
fi
rm -rf dist
node "$tools/node_modules/vite/bin/vite.js" build --config "$tools/vite.config.mjs" --logLevel warn
if [ ! -f dist/index.html ]; then
	echo "the build made no dist/index.html" >&2
	exit 3
fi
`;

/**
 * Vite's config for an app: its folder as the root, its own index.html as the entry when it has one, else the
 * manifest's entry in a page banda makes; every asset inlined, one script, one stylesheet, folded into one file by
 * the plugin beside it.
 */
export const VITE_CONFIG = `// banda builds an app with this config (src/box/app-build.ts writes this file).
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { singleFile } from "./single-file.mjs";

// the real path: vite names the page it emits by its place under the root, which a link in the path would break
const root = realpathSync(process.env.BANDA_APP_DIR);
const entry = process.env.BANDA_APP_ENTRY;
const name = process.env.BANDA_APP_NAME;
const html = resolve(root, "index.html");

export default defineConfig({
	root,
	base: "./",
	configFile: false,
	envFile: false,
	publicDir: false,
	logLevel: "warn",
	cacheDir: resolve(root, "node_modules/.vite"),
	// JSX through React's automatic runtime: no React in scope needed, as @vitejs/plugin-react would set it
	esbuild: { jsx: "automatic" },
	build: {
		outDir: resolve(root, "dist"),
		emptyOutDir: true,
		assetsInlineLimit: () => true,
		cssCodeSplit: false,
		modulePreload: false,
		sourcemap: false,
		reportCompressedSize: false,
		rollupOptions: {
			input: existsSync(html) ? html : resolve(root, entry),
			output: { inlineDynamicImports: true, manualChunks: undefined },
		},
	},
	plugins: [singleFile({ name })],
});
`;

/**
 * The plugin that folds a build into one HTML file: the one script inline as a module, every stylesheet inline, in the
 * app's own index.html with its references to them removed, or in a page banda makes with a root element. Anything
 * that cannot be inlined fails the build, so the output never refers to another file.
 */
export const SINGLE_FILE_PLUGIN = `// banda folds an app's build into one file with this plugin (src/box/app-build.ts writes this file).
const escapeHtml = (text) =>
	String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function singleFile({ name }) {
	return {
		name: "banda:single-file",
		apply: "build",
		enforce: "post",
		generateBundle(_options, bundle) {
			const files = Object.values(bundle);
			const chunks = files.filter((file) => file.type === "chunk");
			const styles = files.filter((file) => file.type === "asset" && file.fileName.endsWith(".css"));
			const pages = files.filter((file) => file.type === "asset" && file.fileName.endsWith(".html"));
			const others = files.filter((file) => !chunks.includes(file) && !styles.includes(file) && !pages.includes(file));
			if (chunks.length !== 1) throw new Error(\`the app built into \${chunks.length} scripts; one is expected\`);
			if (pages.length > 1) throw new Error("the app built more than one page; one index.html is expected");
			if (others.length > 0)
				throw new Error(\`the app has files that cannot be inlined: \${others.map((file) => file.fileName).join(", ")}\`);
			const script = \`<script type="module">\${chunks[0].code.replaceAll("</script", "<\\\\/script")}</script>\`;
			const style = styles
				.map((asset) => \`<style>\${String(asset.source).replaceAll("</style", "<\\\\/style")}</style>\`)
				.join("");
			let html;
			if (pages.length === 1) {
				html = String(pages[0].source)
					.replace(/<script\\b[^>]*\\bsrc=["'][^"']*["'][^>]*><\\/script>/gi, "")
					.replace(/<link\\b[^>]*\\brel=["'](?:stylesheet|modulepreload)["'][^>]*>/gi, "")
					.replace(/<link\\b[^>]*\\bhref=["'][^"']*\\.css["'][^>]*>/gi, "");
				html = html.includes("</head>") ? html.replace("</head>", \`\${style}</head>\`) : style + html;
				html = html.includes("</body>") ? html.replace("</body>", \`\${script}</body>\`) : html + script;
			} else {
				html = \`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>\${escapeHtml(name)}</title>\${style}</head><body><div id="root"></div>\${script}</body></html>\`;
			}
			for (const key of Object.keys(bundle)) delete bundle[key];
			this.emitFile({ type: "asset", fileName: "index.html", source: html });
		},
	};
}
`;

/** The toolchain's files, by name: written into the tools folder before each build. */
export const TOOLCHAIN_FILES: { readonly [name: string]: string } = {
	"package.json": PACKAGE_JSON,
	"build.sh": BUILD_SCRIPT,
	"vite.config.mjs": VITE_CONFIG,
	"single-file.mjs": SINGLE_FILE_PLUGIN,
};
