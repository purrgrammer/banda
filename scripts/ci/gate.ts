/**
 * ci.yml's last job: green only when every job that ran succeeded. A job its own `if:` left out is skipped; any other
 * state is red, whatever it is called. Reads the workflow's `needs` from NEEDS, before `npm ci`: it imports only Node.
 */
import { appendFileSync } from "node:fs";

export type Needs = { [job: string]: { result: string } };

const WORDS: { [result: string]: string } = { failure: "failed", cancelled: "was cancelled" };

export function judge(needs: Needs, run: { id: string; attempt: number }): { green: boolean; line: string } {
	const jobs = Object.entries(needs).filter(([, { result }]) => result !== "skipped");
	const red = jobs.filter(([, { result }]) => result !== "success");
	if (jobs.length === 0) return { green: false, line: "Red: no job ran." };
	if (red.length === 0) return { green: true, line: `Passed: ${jobs.map(([id]) => id).join(", ")}.` };
	const said = red.map(([id, { result }]) => `${id} ${WORDS[result] ?? `ended as ${result}`}`).join(", ");
	const next =
		run.attempt > 1
			? "This was already a rerun: a job that failed before too is real, or the owner decides. Do not rerun that one again."
			: `If it is not this change: gh run rerun ${run.id} --failed, once, and name the flaky test in the pull request.`;
	return { green: false, line: `Red: ${said}. ${next}` };
}

if (import.meta.main) {
	const { NEEDS = "{}", GITHUB_RUN_ID = "", GITHUB_RUN_ATTEMPT, GITHUB_STEP_SUMMARY = "" } = process.env;
	const { green, line } = judge(JSON.parse(NEEDS), { id: GITHUB_RUN_ID, attempt: Number(GITHUB_RUN_ATTEMPT) });
	console.log(green ? line : `::error title=gate::${line}`);
	appendFileSync(GITHUB_STEP_SUMMARY, `${line}\n`);
	if (!green) process.exitCode = 1;
}
