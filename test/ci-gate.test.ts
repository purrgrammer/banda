/** Which jobs ci.yml runs on each event, and that its gate needs them all and is green only when they passed. */
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { expect, it } from "vitest";
import { judge, type Needs } from "../scripts/ci/gate.ts";
import { pbtRuns } from "./pbt.ts";

const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
/** Each job of ci.yml and its text. */
const jobs = new Map(
	workflow
		.slice(workflow.indexOf("\njobs:\n"))
		.split(/^(?= {2}[\w-]+:$)/m)
		.slice(1)
		.map((text) => [text.slice(2, text.indexOf(":")), text]),
);
const gate = jobs.get("gate") ?? "";
const judged = [...jobs.keys()].filter((id) => id !== "gate");

it("runs no fault or box suite on a pull request, and each of them somewhere", () => {
	const runs = (event: string) =>
		judged.filter((id) => /^ {4}if: (.+)$/m.exec(jobs.get(id) ?? "")?.[1]?.includes(`github.event_name == '${event}'`));
	expect(runs("pull_request")).toEqual(["check", "test", "browser", "prove", "android"]);
	expect(runs("push")).toEqual(["check", "test", "browser", "android", "docker", "computer"]);
	expect(runs("schedule")).toEqual(["faults"]);
	expect(runs("workflow_dispatch")).toEqual(["faults", "docker", "computer"]);
});

it("tells a stacked pull request by its own base, so two runs on its commit never cancel each other", () => {
	// in a GitHub stack `github.base_ref` is the branch the whole stack targets, main, for every pull request in it
	expect(workflow).not.toContain("github.base_ref");
	expect(workflow).toMatch(/^ {2}cancel-in-progress: \$\{\{ github\.event\.pull_request\.base\.ref == 'main' \}\}$/m);
});

it("has a gate that always runs and needs every job, none of which waits for another", () => {
	expect(/^ {4}needs: \[(.+)\]$/m.exec(gate)?.[1]?.split(", ")).toEqual(judged);
	expect(gate).toMatch(/^ {4}if: always\(\)$/m);
	// a job skipped because another failed would look like one its own `if:` left out
	for (const id of judged) expect(jobs.get(id), id).not.toMatch(/^ {4}needs:/m);
});

it("is green when every job that ran passed, and red for any other end", () => {
	const run = { id: "7", attempt: 1 };
	const result = fc.constantFrom("success", "skipped", "failure", "cancelled", "timed_out", "");
	fc.assert(
		fc.property(fc.array(result, { minLength: judged.length, maxLength: judged.length }), (ended) => {
			const needs: Needs = Object.fromEntries(judged.map((id, at) => [id, { result: ended[at] ?? "" }]));
			const passed = ended.includes("success") && ended.every((one) => one === "success" || one === "skipped");
			expect(judge(needs, run).green).toBe(passed);
		}),
		{ numRuns: pbtRuns(300), examples: [[judged.map(() => "success")], [judged.map(() => "skipped")]] },
	);
	expect(judge({}, run).green).toBe(false);
});

it("says what failed and the next step, and offers no second rerun", () => {
	const needs = { check: { result: "success" }, test: { result: "failure" }, faults: { result: "skipped" } };
	expect(judge(needs, { id: "7", attempt: 1 }).line).toBe(
		"Red: test failed. If it is not this change: gh run rerun 7 --failed, once, and name the flaky test in the pull request.",
	);
	expect(judge(needs, { id: "7", attempt: 2 }).line).toContain("Do not rerun that one again.");
});
