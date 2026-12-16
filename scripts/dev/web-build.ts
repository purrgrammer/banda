/**
 * The web app as this checkout has it, built when no build of the same files is kept. It is kept apart from `web/dist`,
 * under `.local/try/` (git ignores it) in a folder named by what it was built from, and put in place whole: what serves
 * one never has it emptied or replaced under it, and one built from other files is never taken for it.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, utimes } from "node:fs/promises";
import { join } from "node:path";
import { output, ROOT, Stop } from "./command.ts";

const KEPT = 4;

/** What a build comes from: the commit (the app says it in Settings) and every file of `web/` and `src/`, as they are. */
async function inputs(): Promise<string> {
	const git = async (args: string[]) => {
		const { code, stdout, stderr } = await output("git", args);
		if (code !== 0) throw new Stop(2, `This needs a git checkout: ${stderr.trim()}`);
		return stdout;
	};
	const hash = createHash("sha256").update(await git(["rev-parse", "HEAD"]));
	const listed = await git(["ls-files", "-z", "-c", "-o", "--exclude-standard", "web", "src", "package-lock.json"]);
	for (const file of [...new Set(listed.split("\0"))].sort()) {
		if (file === "" || /\.test\.tsx?$/.test(file)) continue;
		// one deleted but not committed is listed still
		const bytes = await readFile(join(ROOT, file)).catch(() => undefined);
		if (bytes !== undefined) hash.update(`${file}\0${bytes.length}\0`).update(bytes);
	}
	return hash.digest("hex").slice(0, 16);
}

export async function webBuild({
	signal,
	say = () => {},
}: {
	signal?: AbortSignal;
	say?: (line: string) => void;
} = {}): Promise<string> {
	const kept = join(ROOT, ".local/try");
	const name = `web-${await inputs()}`;
	const built = join(kept, name);
	if (existsSync(join(built, "index.html"))) {
		await utimes(built, new Date(), new Date());
		return built;
	}
	say("Building the web app.");
	await mkdir(kept, { recursive: true });
	const making = join(kept, `making-${randomUUID()}`);
	const { BANDA_HOSTED: _hosted, BANDA_ACTIVITY_FIXTURE: _fixture, ...env } = process.env;
	try {
		const vite = join(ROOT, "node_modules/vite/bin/vite.js");
		const { code, stdout, stderr } = await output(
			process.execPath,
			[vite, "build", "web", "--outDir", making, "--logLevel", "error"],
			{ env: { ...env, NODE_ENV: "production" }, ...(signal === undefined ? {} : { signal }) },
		);
		signal?.throwIfAborted();
		if (code !== 0) throw new Stop(2, `The web app does not build:\n${stderr.trim() || stdout.trim()}`);
		await rename(making, built).catch((error: unknown) => {
			// another run built the same files first: its build is this one
			if (!existsSync(join(built, "index.html"))) throw error;
		});
	} finally {
		await rm(making, { recursive: true, force: true });
	}
	const others = (await readdir(kept)).filter((each) => each.startsWith("web-") && each !== name);
	const aged = await Promise.all(
		others.map(async (each) => ({ each, at: (await stat(join(kept, each)).catch(() => undefined))?.mtimeMs ?? 0 })),
	);
	for (const { each } of aged.sort((a, b) => b.at - a.at).slice(KEPT - 1))
		await rm(join(kept, each), { recursive: true, force: true });
	return built;
}
