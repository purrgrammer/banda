/**
 * `npm run typecheck`: the three projects at once, each with its own cache. The daemon's (`src` alone, so a file there
 * that reaches outside it fails as `npm run build` would), the tests' (`src`, `test`, `evals` and `scripts` together)
 * and the web app's. Each keeps a `.tsbuildinfo` in this checkout's `.local/typecheck/`, ignored by git, so a second
 * run re-checks only what changed; a checkout with none checks everything. Exits non-zero when any project fails.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
const root = new URL("../", import.meta.url);
const projects = { src: "tsconfig.json", test: "tsconfig.test.json", web: "web/tsconfig.json" };
const pretty = process.stdout.isTTY ? ["--pretty"] : [];

const check = (name: string, project: string) =>
	new Promise<boolean>((resolve) => {
		const args = ["--noEmit", "--incremental", "--tsBuildInfoFile", `.local/typecheck/${name}.tsbuildinfo`];
		const child = spawn(process.execPath, [tsc, "-p", project, ...args, ...pretty], { cwd: root, stdio: "pipe" });
		const output: Buffer[] = [];
		child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => output.push(chunk));
		child.on("error", (error) => {
			console.error(`typecheck ${name}: ${error.message}`);
			resolve(false);
		});
		child.on("close", (code) => {
			// one project's errors are printed together, never interleaved with another's
			process.stdout.write(Buffer.concat(output));
			if (code !== 0) console.error(`typecheck ${name} (${project}) failed`);
			resolve(code === 0);
		});
	});

const passed = await Promise.all(Object.entries(projects).map(([name, project]) => check(name, project)));
if (passed.includes(false)) process.exitCode = 1;
