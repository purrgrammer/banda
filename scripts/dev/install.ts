/**
 * Whether `node_modules` is what package-lock.json says, read from the packages themselves: a checkout that moved to
 * another commit, or one nobody installed, otherwise fails later with an error that names neither. Only `node:` here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, Stop } from "./command.ts";

type Locked = { version?: string; optional?: true; devOptional?: true; peer?: true; link?: true };

/** The first package under `root` that is missing or of another version; undefined when all match. */
export function mismatched(root: string): string | undefined {
	const { packages } = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")) as {
		packages: Record<string, Locked>;
	};
	for (const [path, locked] of Object.entries(packages)) {
		if (!path.startsWith("node_modules/") || locked.link) continue;
		let installed: string | undefined;
		try {
			installed = (JSON.parse(readFileSync(join(root, path, "package.json"), "utf8")) as Locked).version;
		} catch {
			// npm leaves out what this platform does not take
			if (locked.optional || locked.devOptional || locked.peer) continue;
			return path;
		}
		if (installed !== locked.version) return path;
	}
	return undefined;
}

export function checkInstall(root = ROOT): void {
	if (mismatched(root) !== undefined) throw new Stop(2, "node_modules does not match package-lock.json: run npm ci.");
}
