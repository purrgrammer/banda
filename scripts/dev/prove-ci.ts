#!/usr/bin/env node
/**
 * CI's `prove` job: a pull request that fixes something banda ships brings a test that fails without the fix, or says
 * in its description why none can. The description is read as it is now, so editing it and rerunning the job is enough.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { answer, describeOutcome, ESCAPE, type Outcome, prove } from "./prove.ts";

/** What banda ships, its own tests left out. */
const shipped = (path: string) =>
	/^(src|web\/src|proxy|desktop\/src|mobile)\//.test(path) && !/\.test\.tsx?$/.test(path);

/** Whether a pull request titled `title` that changed `files` owes a proof: a fix to what banda ships. */
export function owesProof(title: string, files: readonly string[]): boolean {
	return /^fix(\([^()]+\))?!?:/.test(title) && files.some(shipped);
}

/**
 * The reason a pull request's description gives for having no proof, on a line of its own:
 * `Not proven: <why, and how you saw the bug and its fix>`. An empty one, or that text left as it is, is none.
 */
export function excuse(description: string): string | undefined {
	const visible = description.replace(/<!--[\s\S]*?(-->|$)/g, "");
	for (const [, reason = ""] of visible.matchAll(/^[ \t]*(?:[-*>][ \t]+)?(?:\*\*)?Not proven:(?:\*\*)?(.*)$/gim)) {
		const said = reason.trim();
		if (/[\p{L}\p{N}]/u.test(said) && !/^<[^>]*>$/.test(said)) return said;
	}
	return undefined;
}

/** Whether the job passes, and what it says. The excuse covers a missing proof, never a test that fails on the branch. */
export function settle(outcome: Outcome, reason: string | undefined): { passed: boolean; says: string } {
	const { verdicts, left } = outcome;
	const said = describeOutcome(outcome);
	if (verdicts.length > 0 && answer(verdicts) === 0) return { passed: true, says: said };
	if (verdicts.some(({ says }) => says === "fails here")) return { passed: false, says: said };
	if (reason !== undefined)
		return { passed: true, says: `Not proven, and the pull request says why: ${reason}\n\n${said}` };
	if (left.length > 0)
		return {
			passed: true,
			says: `Not proven here: this job does not run the fault and box suites, and one changed.\n\n${said}`,
		};
	return { passed: false, says: `${said}\n\n${ESCAPE}\nThen rerun this job: no push is needed.` };
}

type Event = { pull_request?: { number: number; title: string }; repository: { full_name: string } };

/** The description as it is now, from GitHub. */
async function description(repository: string, number: number, token: string | undefined): Promise<string> {
	const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
	const response = await fetch(`${api}/repos/${repository}/pulls/${number}`, {
		headers: {
			accept: "application/vnd.github+json",
			...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
		},
	});
	if (!response.ok)
		throw new Error(`Could not read the pull request's description: HTTP ${response.status}. Rerun this job.`);
	return ((await response.json()) as { body: string | null }).body ?? "";
}

async function main(): Promise<boolean> {
	// the tests this runs are the pull request's: they get no token
	const token = process.env.GITHUB_TOKEN;
	delete process.env.GITHUB_TOKEN;
	const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH as string, "utf8")) as Event;
	if (event.pull_request === undefined) throw new Error("This job runs on pull requests only.");
	const changed = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD"], {
		encoding: "utf8",
	});
	const say = (line: string) => {
		console.log(line);
		if (process.env.GITHUB_STEP_SUMMARY)
			appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`text\n${line}\n\`\`\`\n`);
	};
	if (!owesProof(event.pull_request.title, changed.split("\0"))) {
		say("No proof needed: this is not a fix to what banda ships.");
		return true;
	}
	const outcome = await prove({ base: "HEAD^1", log: (line) => console.log(line) });
	const proven = answer(outcome.verdicts) === 0;
	const reason = proven
		? undefined
		: excuse(await description(event.repository.full_name, event.pull_request.number, token));
	const { passed, says } = settle(outcome, reason);
	say(says);
	return passed;
}

if (import.meta.main)
	main().then(
		(passed) => (process.exitCode = passed ? 0 : 1),
		(error: unknown) => {
			console.error(error instanceof Error ? error.message : String(error));
			process.exitCode = 2;
		},
	);
