// The web UI's build: `npm run build:web` writes web/dist, which the daemon serves. `npm run web:dev` serves it with
// hot reload and passes the API through to a daemon on BANDA_PORT (default 7787).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { APP_POLICY, FRAME_POLICY, HOSTED_POLICY, INERT_POLICY } from "../src/server/policy.ts";
import { activityFixture } from "./scripts/activity-fixture.ts";
import { flatEyes } from "./scripts/flat-eyes.ts";
import { PAGE_POLICY, PAGES } from "./src/lib/artifacts.ts";

const daemon = `http://127.0.0.1:${process.env.BANDA_PORT ?? "7787"}`;

/**
 * Whether this build is the one the app's own origin serves (web/vercel.json sets `BANDA_HOSTED`). What only that
 * build does, being a device through a browser's own Iroh endpoint, is written behind `__BANDA_HOSTED__`, so the build
 * the daemon serves and the one the phone's shell carries are made without that code and its WebAssembly.
 */
const hosted = process.env.BANDA_HOSTED === "1";

/**
 * The build the app is, shown in Settings so a report can say which one it was: the package's version and the commit
 * it was built from. Vercel and Actions name the commit; elsewhere git does; a tree with no git (a source archive)
 * names none.
 */
function buildVersion(): { version: string; commit: string | undefined } {
	const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8")) as {
		version: string;
	};
	const named = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA;
	if (named) return { version, commit: named.slice(0, 7) };
	try {
		const commit = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
			cwd: import.meta.dirname,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		return { version, commit: commit === "" ? undefined : commit };
	} catch {
		return { version, commit: undefined };
	}
}

/**
 * The headers a frame is answered with: a page the app wrote, sandboxed by its own policy, and anything else, inert.
 * The browser's service worker answers with them (`web/public/sw.js`), and so does the phone's shell, which has no
 * worker (`mobile/android/app/src/main/java/app/banda/Pages.kt`), from `frames.json` in the build.
 */
const framed = (policy: string) => ({
	"content-type": "text/html; charset=utf-8",
	"content-security-policy": policy,
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
	"cache-control": "no-store",
});
export const FRAMES = { page: framed(`sandbox allow-scripts; ${PAGE_POLICY}`), inert: framed(INERT_POLICY) };

/**
 * Stamps the service worker's cache name with the build's id (a hash of its files' names), so each build caches anew,
 * and gives it the pages' cache and the frames' headers, which a file served as it is cannot import; the headers also
 * go into `frames.json`, for the phone's shell.
 */
export function stampWorker(): Plugin {
	let id = "dev";
	let outDir = "";
	return {
		name: "banda:stamp-worker",
		apply: "build",
		configResolved: (config) => {
			outDir = resolve(config.root, config.build.outDir);
		},
		generateBundle: (_options, bundle) => {
			id = createHash("sha256").update(Object.keys(bundle).sort().join("\n")).digest("hex").slice(0, 12);
		},
		closeBundle: async () => {
			const path = join(outDir, "sw.js");
			const worker = (await readFile(path, "utf8"))
				.replaceAll("__BUILD__", id)
				.replaceAll("__PAGES__", PAGES)
				.replaceAll('"__FRAMES__"', JSON.stringify(JSON.stringify(FRAMES)));
			await writeFile(path, worker);
			await writeFile(join(outDir, "frames.json"), JSON.stringify(FRAMES));
		},
	};
}

/**
 * Writes the app's policy into the built `index.html` as a `<meta>`: the daemon sends it as a header, and the phone's
 * shell, which serves the bundled files itself, sends none. Only the build: the dev server's inline script needs more.
 */
export function policyMeta(): Plugin {
	return {
		name: "banda:policy-meta",
		apply: "build",
		// right after the charset: a meta policy holds only for what comes after it
		transformIndexHtml: (html) => {
			const charset = '<meta charset="utf-8" />';
			if (!html.includes(charset)) throw new Error("index.html has no charset meta to put the policy after");
			return html.replace(
				charset,
				`${charset}\n\t\t<meta http-equiv="Content-Security-Policy" content="${hosted ? HOSTED_POLICY : APP_POLICY}" />`,
			);
		},
	};
}

/**
 * The page asks every few seconds whether its icon changed, since the daemon draws it from the agent's face. The app's
 * own origin serves one drawing, which changes only with a deploy, so the page built for it does not ask.
 */
export function stillIcon(): Plugin {
	return {
		name: "banda:still-icon",
		apply: "build",
		transformIndexHtml: (html) => {
			if (!hosted) return html;
			const asks = '<script src="/icon-refresh.js" defer></script>';
			if (!html.includes(asks)) throw new Error("index.html no longer asks after its icon the way this build removes");
			return html.replace(asks, "");
		},
	};
}

/** The files of emojibase-data's English locale the emoji picker reads. */
export const EMOJIBASE_FILES = ["data.json", "messages.json"] as const;

/** The pinned emojibase-data: its version and its English locale's directory. */
export function emojibase(): { readonly version: string; readonly dir: string } {
	const manifest = createRequire(import.meta.url).resolve("emojibase-data/package.json");
	const { version } = JSON.parse(readFileSync(manifest, "utf8")) as { version: string };
	return { version, dir: join(dirname(manifest), "en") };
}

/**
 * Vendors the emoji picker's data (DESIGN.md "Everything the face needs ships with the app"): the build copies
 * emojibase-data's English files to `<outDir>/emojibase/<version>/en/`, the dev server serves the same path from
 * node_modules, and `__EMOJIBASE__` is that path, which the picker fetches from (frimousse falls back to a CDN
 * without it). The version is in the path, so a bump busts every cache, the service worker's included.
 */
export function vendorEmojibase(): Plugin {
	const { version, dir } = emojibase();
	const base = `/emojibase/${version}`;
	let outDir = "";
	return {
		name: "banda:vendor-emojibase",
		config: () => ({ define: { __EMOJIBASE__: JSON.stringify(base) } }),
		configResolved: (config) => {
			// the dev server closes its bundle too: only a build writes the files
			if (config.command === "build") outDir = resolve(config.root, config.build.outDir);
		},
		configureServer: (server) => {
			server.middlewares.use(`${base}/en`, (req, res, next) => {
				const name = (req.url ?? "").split("?")[0]?.replace(/^\//, "") ?? "";
				if (!(EMOJIBASE_FILES as readonly string[]).includes(name)) return next();
				res.setHeader("content-type", "application/json");
				createReadStream(join(dir, name)).pipe(res);
			});
		},
		closeBundle: async () => {
			if (outDir === "") return;
			const to = join(outDir, "emojibase", version, "en");
			await mkdir(to, { recursive: true });
			for (const name of EMOJIBASE_FILES) await copyFile(join(dir, name), join(to, name));
		},
	};
}

export default defineConfig({
	root: import.meta.dirname,
	plugins: [
		react(),
		tailwindcss(),
		stampWorker(),
		policyMeta(),
		stillIcon(),
		vendorEmojibase(),
		flatEyes(),
		activityFixture(process.env.BANDA_ACTIVITY_FIXTURE),
	],
	define: { __BANDA_HOSTED__: JSON.stringify(hosted), __BANDA_BUILD__: JSON.stringify(buildVersion()) },
	// shadcn's components import each other through `@/`
	resolve: {
		alias: [
			{ find: "@", replacement: `${import.meta.dirname}/src` },
			// the browser's endpoint and its WebAssembly go into the hosted build alone
			...(hosted
				? []
				: [
						{
							find: /^.*\/iroh\/pkg\/banda_iroh_web\.js$/,
							replacement: `${import.meta.dirname}/src/lib/no-endpoint.ts`,
						},
					]),
		],
	},
	build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
	server: {
		port: 5173,
		// the daemon's frame policy (the rest of its policy would refuse the dev server's own inline script and socket);
		// no worker runs here, so a page is a sandboxed `srcdoc`
		headers: { "content-security-policy": FRAME_POLICY },
		// The daemon checks Host and Origin, so the proxy speaks as the daemon's own origin.
		proxy: {
			"/api": { target: daemon, changeOrigin: true, headers: { origin: daemon } },
			// The daemon derives these from the first active agent's accepted face, including in dev mode.
			"^/(?:icon(?:-maskable)?\\.svg|icon-(?:192|512|maskable-512)\\.png|apple-touch-icon\\.png|manifest\\.webmanifest)$":
				{
					target: daemon,
					changeOrigin: true,
				},
		},
	},
});
