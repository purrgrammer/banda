/**
 * `npm run try`: the app open on a scene, with no setup, no key and nothing of the owner's. It takes the scene's images
 * at two widths in two colour schemes, a fact the store holds, and the words to show them with, into one folder that
 * `npm run proof` publishes; or, with `--keep`, serves it to click around.
 *
 * Nothing of this machine reaches it. Its daemon runs on a home made for it, and the process around it has no variable
 * of the shell's but the few a program needs: no key, no `BANDA_*`, and a HOME of its own, so no screen shows what the
 * owner has in theirs. Only Chrome gets the real one back: it looks for its keychain there.
 */
import { existsSync, rmSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { withBase } from "./base.ts";
import type { Captured } from "./capture.ts";
import { command, output, ROOT, Stop, wordsOf } from "./command.ts";
import { checkInstall } from "./install.ts";
import type { Manifest } from "./proof-artifact.ts";
import { NAME, type Scene } from "./scene.ts";

const BASE = "origin/main";
const SCENES = join(import.meta.dirname, "scenes");

const USAGE = `npm run try -- <scene> [--base | --keep]

Opens the app on a scene and takes its images (desktop and phone, light and dark), what the store holds and the words
to show them with, into a folder it prints last. It runs on a throwaway home with a scripted model: no key, nothing
of yours. <scene> is a name, or the path of a scene file anywhere (scripts/dev/scene.ts says how to write one).

  --base   also take it on the code this branch started from, for before and after
  --keep   serve it and print the link, until Ctrl-C

Then: npm run proof -- <pull request> <folder>`;

const sceneNames = async () =>
	(await readdir(SCENES))
		.filter((file) => file.endsWith(".ts"))
		.map((file) => file.slice(0, -".ts".length))
		.sort();

/** The file `given` names: a scene's name, or a path from where the command was typed. */
async function sceneFile(given: string): Promise<string> {
	const named = join(SCENES, `${given}.ts`);
	if (/^[a-z0-9-]+$/.test(given) && existsSync(named)) return named;
	// npm runs a script from the package's folder, and says where it was called from
	for (const from of [process.env.INIT_CWD, process.cwd()]) {
		const path = resolve(from ?? ".", given);
		if (path.endsWith(".ts") && existsSync(path)) return realpath(path);
	}
	throw new Stop(
		2,
		`There is no scene "${given}". The scenes: ${(await sceneNames()).join(", ")}. A path to a scene file works too.`,
	);
}

/** A scene's file, held to what lets it run anywhere, the code a branch started from included. */
async function loadScene(file: string): Promise<Scene> {
	if (/^\s*import\s+(?!type\b)|\bimport\s*\(/m.test(await readFile(file, "utf8")))
		throw new Stop(2, `${file} imports more than types: a scene is handed all it uses (scripts/dev/scene.ts).`);
	let scene: Partial<Scene> | undefined;
	try {
		scene = ((await import(pathToFileURL(file).href)) as { default?: Partial<Scene> }).default;
	} catch (error) {
		throw new Stop(2, `${file} could not be read: ${wordsOf(error)}`);
	}
	if (
		!NAME.test(scene?.name ?? "") ||
		typeof scene?.about !== "string" ||
		typeof scene.shows?.desktop !== "string" ||
		typeof scene.shows.phone !== "string" ||
		typeof scene.fact !== "function"
	)
		throw new Stop(
			2,
			`${file} is no scene: it exports by default a name (lowercase words joined by "-"), about, shows and fact (scripts/dev/scene.ts).`,
		);
	return scene as Scene;
}

const KEPT = ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "SHELL", "USER", "LOGNAME", "BANDA_TEST_BROWSERS"];
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * Leave this process only the variables it needs, and folders under `root` for all it writes, until the returned
 * function. Chrome is started through a script that gives it its real HOME and notes its process, so it can be stopped.
 */
async function apart(root: string, chrome: string): Promise<() => void> {
	const real = { ...process.env };
	await mkdir(join(root, "user"));
	const start = join(root, "chrome");
	const home = real.HOME === undefined ? "" : `export HOME=${quoted(real.HOME)}\n`;
	await writeFile(
		start,
		`#!/bin/sh\necho $$ > ${quoted(join(root, "chrome.pid"))}\n${home}exec ${quoted(chrome)} "$@"\n`,
	);
	await chmod(start, 0o700);
	for (const name of Object.keys(process.env)) if (!KEPT.includes(name)) delete process.env[name];
	// one time zone everywhere: the times on a screen say nothing of where it was taken
	Object.assign(process.env, { HOME: join(root, "user"), TMPDIR: root, CHROME: start, TZ: "Europe/Lisbon" });
	return () => {
		for (const name of Object.keys(process.env)) delete process.env[name];
		Object.assign(process.env, real);
	};
}

/** Every file directly in `from`, put in `to`. */
async function take(from: string, to: string): Promise<void> {
	await mkdir(to, { recursive: true });
	for (const name of await readdir(from)) await copyFile(join(from, name), join(to, name));
}

/** The scene on the code the branch started from, into `before`: the commit, or why there is none, in words. */
async function takeBefore(file: string, before: string, signal: AbortSignal): Promise<{ commit: string } | string> {
	const git = async (...args: string[]) => {
		const { code, stdout } = await output("git", args);
		return code === 0 ? stdout.trim() : undefined;
	};
	const commit = await git("merge-base", "HEAD", BASE);
	if (commit === undefined) return `No before: ${BASE} is not here, run git fetch origin.`;
	// asked of git first: a checkout of it takes a while
	if ((await git("cat-file", "-t", `${commit}:scripts/dev/try.ts`)) === undefined)
		return "No before: npm run try is new here.";
	console.log(`Taking it at ${commit.slice(0, 10)} too, where this branch started.`);
	try {
		return await withBase(BASE, async (dir) => {
			const { code, stdout, stderr } = await output(process.execPath, [join(dir, "scripts/dev/try.ts"), file], {
				cwd: dir,
				signal,
			});
			const folder = stdout.trim().split("\n").at(-1) ?? "";
			if (code !== 0) {
				const said = stderr.split("\n").find((line) => line.startsWith("try: "));
				return `No before: ${(said ?? `it ended with code ${code}`).replace(/^try: /, "").replace(/\.$/, "")}.`;
			}
			await take(join(folder, "after"), before);
			await rm(folder, { recursive: true, force: true });
			return { commit };
		});
	} catch (error) {
		signal.throwIfAborted();
		return `No before: ${wordsOf(error).split("\n")[0]?.replace(/\.$/, "")}.`;
	}
}

await command("try", async (argv) => {
	const { values, positionals } = parseArgs({
		args: argv,
		allowPositionals: true,
		options: { keep: { type: "boolean" }, base: { type: "boolean" }, help: { type: "boolean", short: "h" } },
	});
	if (values.help) {
		console.log(USAGE);
		return 0;
	}
	const [given, ...rest] = positionals;
	if (given === undefined) {
		for (const name of await sceneNames())
			console.log(`${name.padEnd(10)} ${(await loadScene(join(SCENES, `${name}.ts`))).about}`);
		console.log("\nnpm run try -- <scene>, or --help for more.");
		return 0;
	}
	if (rest.length > 0) throw new Stop(2, "It takes one scene at a time.");
	if (values.keep && values.base) throw new Stop(2, "--keep only serves, and takes nothing to compare: leave out one.");
	const file = await sceneFile(given);
	const scene = await loadScene(file);
	checkInstall();
	process.chdir(ROOT);
	// the default of test/smoke/chrome.ts, which must load only once `apart` has put its own start in front of it
	const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
	if (!values.keep && !existsSync(CHROME))
		throw new Stop(2, "Chrome was not found: set CHROME to its binary, or use --keep.");

	// Ctrl-C and SIGTERM stop what is under way, and each step then undoes itself, in order: the page, the daemon, its home
	const stopping = new AbortController();
	const { signal } = stopping;
	let exit = 0;
	for (const [name, code] of [
		["SIGINT", 130],
		["SIGTERM", 143],
	] as const)
		process.on(name, () => {
			exit = code;
			stopping.abort();
		});
	const stopped = new Promise<void>((done) => signal.addEventListener("abort", () => done(), { once: true }));
	return run().catch((error: unknown) => {
		if (signal.aborted) return exit;
		throw error;
	});
	async function run(): Promise<number> {
		// what is captured is the checkout as it is now, whatever is committed while it runs
		const commit = (await output("git", ["rev-parse", "HEAD"])).stdout.trim();
		const dirty = (await output("git", ["status", "--porcelain"])).stdout.trim() !== "";
		const { webBuild } = await import("./web-build.ts");
		const web = await webBuild({ signal, say: console.log });
		// short: sockets go in it, and the kernel limits their paths to about a hundred bytes
		const root = await realpath(await mkdtemp(join(tmpdir(), "bt-")));
		const out = values.keep ? undefined : await realpath(await mkdtemp(join(tmpdir(), "banda-try-")));
		// what was not finished is not left to be taken for a proof, whichever step the stop ended
		process.once("exit", () => {
			if (out !== undefined && signal.aborted) rmSync(out, { recursive: true, force: true });
		});
		const restore = await apart(root, CHROME);
		const log: string[] = [];
		const options = { root, web, signal, log: (line: string) => void log.push(line) };
		let taken: Captured | undefined;
		try {
			// only now: what these modules read of the environment as they load is already the throwaway one
			const { capture, open } = await import("./capture.ts");
			if (out === undefined) {
				const opened = await open(scene, options);
				console.log(`${scene.about}\nOpen it: ${opened.link}\nCtrl-C ends it and removes its home.`);
				await stopped;
				await opened.close();
				return 0;
			}
			await mkdir(join(out, "after"));
			const { BROWSERS, hold } = await import("../../test/slots.ts");
			const release = await Promise.race([hold(BROWSERS), stopped]);
			signal.throwIfAborted();
			// a Chrome that ends fails whatever waits on its page, so the capture unwinds from where it is
			const end = () =>
				void readFile(join(root, "chrome.pid"), "utf8")
					.then((pid) => process.kill(Number(pid)))
					.catch(() => undefined);
			signal.addEventListener("abort", end, { once: true });
			try {
				taken = await capture(scene, { ...options, out: join(out, "after") });
			} finally {
				signal.removeEventListener("abort", end);
				await release?.();
			}
		} catch (error) {
			if (out === undefined) {
				signal.throwIfAborted();
				throw new Stop(1, `"${scene.name}" did not open: ${wordsOf(error)}\n${log.slice(-10).join("\n")}`);
			}
			signal.throwIfAborted();
			// what there is to look at, before the folder it is in goes: the page as it was, and what the daemon said
			for (const name of await readdir(root))
				if (name.endsWith(".png")) await copyFile(join(root, name), join(out, name));
			await writeFile(join(out, "daemon.log"), `${log.join("\n")}\n`);
			throw new Stop(1, `${wordsOf(error).replaceAll(root, out)}\nWhat it got to, and the daemon's log: ${out}`);
		} finally {
			restore();
			await rm(root, { recursive: true, force: true, maxRetries: 10 });
		}
		if (out === undefined || taken === undefined) throw new Error("nothing was taken");
		await writeFile(join(out, "after/facts.json"), `${JSON.stringify(taken.facts, null, "\t")}\n`);
		for (const error of taken.errors) console.log(`The page logged an error on ${error}`);

		const before = values.base ? await takeBefore(file, join(out, "before"), signal) : undefined;
		signal.throwIfAborted();
		const { proofWords, shaOf } = await import("./proof-artifact.ts");
		const noBefore = typeof before === "string" ? before : undefined;
		if (noBefore !== undefined) await rm(join(out, "before"), { recursive: true, force: true });
		const factsIn = async (side: string) =>
			JSON.parse(await readFile(join(out, side, "facts.json"), "utf8")) as Captured["facts"];
		const files: Record<string, string> = {};
		const sides = typeof before === "object" ? ["before", "after"] : ["after"];
		for (const side of sides) {
			const taking = side === "after" ? [...taken.frames, "facts.json"] : await readdir(join(out, side));
			for (const name of taking) files[`${side}/${name}`] = shaOf(await readFile(join(out, side, name)));
		}
		const manifest: Manifest = {
			scene: scene.name,
			commit,
			dirty,
			...(typeof before === "object" ? { base: before.commit } : {}),
			...(taken.errors.length > 0 ? { errors: [...taken.errors] } : {}),
			files,
		};
		await writeFile(join(out, "manifest.json"), `${JSON.stringify(manifest, null, "\t")}\n`);
		const facts = { after: taken.facts, ...(typeof before === "object" ? { before: await factsIn("before") } : {}) };
		await writeFile(join(out, "proof.md"), proofWords(manifest, { about: scene.about, facts, noBefore }));
		if (noBefore !== undefined) console.log(noBefore);
		console.log(`Stored: ${JSON.stringify(taken.facts)}`);
		console.log(`Look at the images, add what changed to proof.md, then: npm run proof -- <pull request> ${out}`);
		console.log(out);
		return 0;
	}
});
