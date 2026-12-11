/**
 * Fluffy and glass draw a face's eyes with flat's silhouette. open-bot-avatar seats a material's eyes as beads: its
 * socket module squashes each eye's height, rounds a pill's straight sides into an oval and cants it, so a glad arc,
 * a closed eye or a question mark reads as another shape than on a flat face. It offers no option for it, so this
 * build rewrites that one module of the pinned version, in every bundle Vite makes (the daemon's, the phone's, the
 * hosted one) and in the dev server; each material's colour and shine are its own still.
 *
 * It breaks loudly: another version of the library, or a module whose text no longer holds what is rewritten, fails
 * the build and test/flat-eyes.test.ts, naming this file.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Plugin } from "vite";

/** The version whose socket module the rewrites below were written against. */
export const FLAT_EYES_VERSION = "0.5.2";

/** The material socket module, as built and as source (the `open-bot-avatar/source` condition). */
export const SOCKET_MODULE = /[\\/]open-bot-avatar[\\/](?:dist|src)[\\/]dom[\\/]materials[\\/]socket\.(?:js|ts)$/;

/** Each rewrite: the text the module holds, once, and what takes its place. */
const REWRITES: readonly (readonly [string, string])[] = [
	// no share of the bead is buried: the socket and the shader's eye size keep the eye's full height
	["return 0.8 - 0.175 * openness;", "return 1;"],
	// the pill keeps its straight sides
	["const taper = h > w ? Math.min(1, oval / stadium) : 1;", "const taper = 1;"],
	// and stands upright
	["const cant = 0.04 * Math.max(0, 1 - cap) * (y + 0.5 - size / 2);", "const cant = 0;"],
];

const broken = (why: string) =>
	new Error(
		`open-bot-avatar: ${why}. web/scripts/flat-eyes.ts gives fluffy and glass flat's eyes: check it against this version.`,
	);

/** The installed library's version. */
export function installedVersion(): string {
	const manifest = createRequire(import.meta.url).resolve("open-bot-avatar/package.json");
	return (JSON.parse(readFileSync(manifest, "utf8")) as { version: string }).version;
}

/** The socket module's code with flat's eye silhouette; throws where a rewrite does not find its text exactly once. */
export function flattenEyes(code: string): string {
	let out = code;
	for (const [from, to] of REWRITES) {
		const count = out.split(from).length - 1;
		if (count !== 1) throw broken(`the socket module holds \`${from}\` ${count} times, not once`);
		out = out.replace(from, to);
	}
	return out;
}

export function flatEyes(): Plugin {
	let build = false;
	let rewritten = false;
	return {
		name: "banda:flat-eyes",
		enforce: "pre",
		// the dev server's prebundling would read the library past this plugin's transform
		config: () => ({ optimizeDeps: { exclude: ["open-bot-avatar"] } }),
		configResolved: (config) => {
			build = config.command === "build";
		},
		buildStart: () => {
			const version = installedVersion();
			if (version !== FLAT_EYES_VERSION)
				throw broken(`version ${version} is installed, the rewrite is for ${FLAT_EYES_VERSION}`);
		},
		transform: (code, id) => {
			if (!SOCKET_MODULE.test(id.split("?")[0] ?? "")) return null;
			rewritten = true;
			return { code: flattenEyes(code), map: null };
		},
		buildEnd: (error) => {
			// the materials are in every build, so a build that never met the module no longer finds it where it was
			if (build && !error && !rewritten) throw broken("the build never loaded the material socket module");
		},
	};
}
