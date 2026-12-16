/**
 * What the developer commands share: how one ends, and how one starts another program. Exit 0 is done, 1 is "the answer
 * is no", 2 is "could not tell, or could not run". An expected failure is said in words on stderr, behind the command's
 * name so a caller can find it, and never as a stack trace. Only `node:` here: it runs before the install is checked.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";

export const ROOT = join(import.meta.dirname, "../..");

/** A command that ends here, in words the person running it can act on. */
export class Stop extends Error {
	readonly code: 1 | 2;
	constructor(code: 1 | 2, words: string) {
		super(words);
		this.code = code;
	}
}

export const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Run `main` as the command `name`: its exit code, or the words it stopped with. An unexpected error keeps its stack. */
export async function command(name: string, main: (argv: string[]) => Promise<number>): Promise<never> {
	let code: number;
	try {
		code = await main(process.argv.slice(2));
	} catch (error) {
		// parseArgs refuses an unknown option with a code of its own: a typo, not a fault
		const typo = String((error as { code?: unknown }).code).startsWith("ERR_PARSE_ARGS");
		const stopped = error instanceof Stop || typo;
		console.error(
			`${name}: ${stopped ? wordsOf(error) : error instanceof Error ? (error.stack ?? error.message) : error}`,
		);
		if (typo) console.error(`For its options: npm run ${name} -- --help`);
		code = error instanceof Stop ? error.code : 2;
	}
	process.exit(code);
}

export type Ended = { readonly code: number; readonly stdout: string; readonly stderr: string };

/** Run a program to its end and give what it said; `signal` stops it, and it is waited for even so. */
export function output(
	program: string,
	args: readonly string[],
	{ cwd = ROOT, env = process.env, signal }: { cwd?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {},
): Promise<Ended> {
	return new Promise((resolve, reject) => {
		const child = spawn(program, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
		let [stdout, stderr] = ["", ""];
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr += chunk;
		});
		const stop = () => child.kill("SIGTERM");
		signal?.addEventListener("abort", stop, { once: true });
		if (signal?.aborted) stop();
		child.once("error", reject);
		child.once("close", (code) => {
			signal?.removeEventListener("abort", stop);
			resolve({ code: code ?? 1, stdout, stderr });
		});
	});
}
