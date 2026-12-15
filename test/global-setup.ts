/**
 * Every test run gets a temporary folder of its own, and every temporary folder a test, a daemon, a Chrome or a Vite
 * server makes goes in it: it all goes with the run, whatever a test forgot to remove. A run that was killed leaves its
 * folder, and a later run on the machine removes it once its process is gone and it has been quiet for an hour, then what
 * a box of its left beside it, as that run's own teardown would have. After the run, what a box left behind
 * goes too: a box whose home was under this run's folder is the leftover of one of its tests that died before its own
 * teardown. Only this run's: another run's test may be using its box right now, and a home this machine cannot find
 * (another machine's on a shared Docker engine, one on a disk not mounted now) was never this run's to remove.
 */
import { mkdtemp, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TestProject } from "vitest/node";
import { dockerAvailable, sweepBoxes } from "../src/box/container.ts";
import { sweepMicrovmBoxes } from "../src/box/microvm.ts";

/** Short: a folder in it carries Unix socket paths, which the kernel limits to about a hundred bytes. */
const RUN = /^b-(\d+)-/;
/** In every run's folder, so only a test run's folder is ever removed. */
const MARK = ".banda-test-run";
/**
 * A run's main process may be in another pid namespace (a container sharing the temp folder), where it looks dead: its
 * folder goes only once its mark is an hour old, longer than any run.
 */
const QUIET = 60 * 60_000;

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
};

/** Both spellings of a run's folder, read while it is there: a box's label may name its home either way (/var is /private/var). */
const spellings = async (folder: string) => [resolve(folder), await realpath(folder).catch(() => resolve(folder))];

declare module "vitest" {
	export interface ProvidedContext {
		/** The Vite cache dir whose `deps` hold the web app's dependencies, bundled once for the run (`viteCacheDir`). */
		viteDeps?: string;
	}
}

/**
 * The web app's dependencies, bundled once for the run, into its folder: every Vite server of a browser test would
 * otherwise bundle them anew, dozens a run. The app's own config, so the cache's hash is the one each server computes;
 * a server whose config differs (the site, the hosted app, a test's own plugin) finds it stale and bundles its own, as it did before.
 */
async function bundleAppDeps(run: string): Promise<string> {
	const { optimizeDeps, resolveConfig } = await import("vite");
	const cacheDir = join(run, "vite-deps");
	const configFile = join(import.meta.dirname, "../web/vite.config.ts");
	// `optimizeDeps` is what a dev server runs on its first start; called by hand, Vite warns it is deprecated
	await optimizeDeps(await resolveConfig({ configFile, cacheDir, logLevel: "error" }, "serve"));
	return cacheDir;
}

export default async function setup(project?: TestProject) {
	const system = tmpdir();
	const removed: string[] = [];
	for (const name of await readdir(system).catch(() => [])) {
		const pid = Number(RUN.exec(name)?.[1]);
		if (!(pid > 0) || alive(pid)) continue;
		const marked = await stat(join(system, name, MARK)).catch(() => undefined);
		if (marked !== undefined && Date.now() - marked.mtimeMs > QUIET) {
			removed.push(...(await spellings(join(system, name))));
			await rm(join(system, name), { recursive: true, force: true }).catch(() => undefined);
		}
	}
	// what a box of a killed run left beside its folder (a computer's link or runtime folder in /tmp, its machines) is
	// that run's teardown it never had: taken up now, within only the folders just removed
	if (removed.length > 0) await sweepMicrovmBoxes({ within: removed }).catch(() => undefined);
	const run = await mkdtemp(join(system, `b-${process.pid}-`));
	await writeFile(join(run, MARK), "");
	process.env.TMPDIR = run;
	// only a run that starts Vite servers (`npm test` starts none; a test calling this gives no project)
	if (project?.vitest.projects.some((each) => each.name === "browser"))
		project.provide("viteDeps", await bundleAppDeps(run));
	return async () => {
		const roots = await spellings(run);
		await rm(run, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
		await sweepMicrovmBoxes({ within: roots }).catch(() => undefined);
		if (await dockerAvailable()) await sweepBoxes({ within: roots });
	};
}
