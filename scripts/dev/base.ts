/** The code a branch started from, beside the branch, to run the same thing on both. */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** How long a signal waits for `use` to let go of the folder before it is removed under it. */
const LET_GO_MS = 15_000;

/**
 * Call `use` with a detached temporary worktree, outside the repository, at the merge base of HEAD and `base` in the
 * checkout the process runs in, with its dependencies: this checkout's `node_modules` copied (copy-on-write where the
 * disk has it) when both have the same package-lock.json, else `npm ci`. It is removed when `use` is done or failed,
 * and on Ctrl-C and SIGTERM, which end the process: `use` is given a moment to stop what it runs there first, and a
 * second signal does not wait. What was not committed is not in it.
 */
export async function withBase<T>(base: string, use: (dir: string) => Promise<T>): Promise<T> {
	const git = (args: readonly string[], cwd?: string) =>
		execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	const root = git(["rev-parse", "--show-toplevel"]);
	let commit: string;
	try {
		commit = git(["merge-base", "HEAD", base], root);
	} catch {
		throw new Error(`There is no common commit with ${base}: run git fetch origin, or name another base.`);
	}
	const parent = realpathSync(await mkdtemp(join(tmpdir(), "banda-base-")));
	const dir = join(parent, "banda");
	let removed = false;
	const remove = () => {
		if (removed) return;
		removed = true;
		const forget = () => git(["worktree", "remove", "--force", "--force", dir], root);
		try {
			forget();
			rmSync(parent, { recursive: true, force: true });
		} catch {
			// not added yet, or a program still writes there: the folder goes first, then git's own note of it
			rmSync(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
			try {
				forget();
			} catch {
				// git never knew it
			}
		}
	};
	let letGo = () => {};
	const idle = new Promise<void>((resolve) => {
		letGo = resolve;
	});
	let signalled = false;
	const stop = (signal: "SIGINT" | "SIGTERM") => {
		const end = () => {
			remove();
			process.exit(signal === "SIGINT" ? 130 : 143);
		};
		if (signalled) end();
		signalled = true;
		void Promise.race([idle, new Promise((resolve) => setTimeout(resolve, LET_GO_MS))]).then(end);
	};
	const interrupt = () => stop("SIGINT");
	const terminate = () => stop("SIGTERM");
	process.on("SIGINT", interrupt);
	process.on("SIGTERM", terminate);
	try {
		git(["-c", "core.hooksPath=/dev/null", "worktree", "add", "--detach", dir, commit], root);
		const lock = (folder: string) => readFileSync(join(folder, "package-lock.json"), "utf8");
		const installed = join(root, "node_modules");
		// the system's cp: several times faster than Node's own at tens of thousands of small files
		const clone = process.platform === "darwin" ? ["-cRp"] : ["-a", "--reflink=auto"];
		const [program, args]: [string, string[]] =
			existsSync(installed) && lock(root) === lock(dir)
				? ["cp", [...clone, realpathSync(installed), join(dir, "node_modules")]]
				: ["npm", ["ci", "--no-audit", "--no-fund"]];
		await new Promise<void>((resolve, reject) => {
			const child = spawn(program, args, { cwd: dir, stdio: ["ignore", "ignore", "pipe"] });
			let said = "";
			child.stderr.on("data", (chunk: Buffer) => {
				said = (said + chunk.toString("utf8")).slice(-2000);
			});
			const kill = () => child.kill("SIGTERM");
			process.once("SIGTERM", kill);
			child.once("error", reject);
			child.once("close", (code) => {
				process.removeListener("SIGTERM", kill);
				if (code === 0) resolve();
				else reject(new Error(`${program} could not install ${commit.slice(0, 8)}: ${said.trim()}`));
			});
		});
		// a signal during the install ends the process: nothing starts there any more
		if (signalled) throw new Error("stopped");
		return await use(dir);
	} finally {
		letGo();
		// once signalled, the signal's own end removes it, with the exit code it asks for
		if (signalled) await new Promise<never>(() => {});
		process.removeListener("SIGINT", interrupt);
		process.removeListener("SIGTERM", terminate);
		remove();
	}
}
