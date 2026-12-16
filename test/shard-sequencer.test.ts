/**
 * CI splits the fault suites and the browser suites across runners with `--shard=i/n` (.github/workflows/ci.yml); the
 * split is by weight (test/shard-sequencer.ts), so every file runs on exactly one runner and no runner carries two of the
 * heaviest sweeps. The weights come from CI's logs (test/fault/weights.ts).
 */
import { globSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PROJECTS, suiteFiles, timesIn } from "./fault/weights.ts";
import { pbtRuns } from "./pbt.ts";
import { readWeights, shardByWeight } from "./shard-sequencer.ts";

const shards = (files: string[], weights: Record<string, number>, count: number) =>
	Array.from({ length: count }, (_, i) => shardByWeight(files, weights, i + 1, count));

describe("the weighted shard split", () => {
	it("runs every file on exactly one runner, the same split each time", () => {
		const scenario = fc.record({
			files: fc.uniqueArray(fc.stringMatching(/^test\/[a-z]{1,6}\.ts$/), { maxLength: 40 }),
			weights: fc.dictionary(fc.stringMatching(/^test\/[a-z]{1,6}\.ts$/), fc.nat(2000)),
			count: fc.integer({ min: 1, max: 10 }),
		});
		fc.assert(
			fc.property(scenario, ({ files, weights, count }) => {
				const split = shards(files, weights, count);
				expect(split.flat().sort()).toEqual([...files].sort());
				expect(shards([...files].reverse(), weights, count)).toEqual(split);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("keeps the longest runner within a tenth of the heaviest file or an even share", () => {
		const weights = readWeights();
		const files = globSync("test/**/*.faults.test.ts").sort();
		const total = files.reduce((sum, f) => sum + (weights[f] ?? 0), 0);
		const heaviest = Math.max(...files.map((f) => weights[f] ?? 0));
		for (const count of [6, 8]) {
			const loads = shards(files, weights, count).map((s) => s.reduce((sum, f) => sum + (weights[f] ?? 0), 0));
			expect(Math.max(...loads)).toBeLessThanOrEqual(Math.max(heaviest, total / count) * 1.1);
		}
	});

	it("weighs only fault and browser suites that exist", () => {
		const files = new Set(Object.values(PROJECTS).flatMap(({ suffix }) => suiteFiles(suffix)));
		expect(Object.keys(readWeights()).filter((f) => !files.has(f))).toEqual([]);
	});
});

describe("the weights from CI's logs", () => {
	it("finds a suite in a folder of test/, as vitest's glob does", () => {
		const root = mkdtempSync(join(tmpdir(), "weights-"));
		mkdirSync(join(root, "test/nested"), { recursive: true });
		for (const file of ["test/top.faults.test.ts", "test/nested/deep.faults.test.ts", "test/top.test.ts"])
			writeFileSync(join(root, file), "");
		expect(suiteFiles(".faults.test.ts", root)).toEqual(["test/nested/deep.faults.test.ts", "test/top.faults.test.ts"]);
	});

	it("times a file by its passed runs only, the longest of them", () => {
		const log = [
			// as gh prints it: each colour code's escape spelled `^[`
			"faults (1/6)\tUNKNOWN STEP\t2026-12-15T20:00:13Z  ^[[32m✓^[[39m ^[[30m^[[42m faults ^[[49m^[[39m test/a.faults.test.ts ^[[2m(^[[22m^[[2m10 tests^[[22m^[[2m)^[[22m^[[33m 4000^[[2mms^[[22m^[[39m",
			"browser (1/2)\tUNKNOWN STEP\t2026-12-15T20:00:14Z  \x1b[32m✓\x1b[39m  browser  test/b.browser.test.ts (1 test) 2500ms",
			" ✓  faults  test/a.faults.test.ts (10 tests) 6000ms",
			// a failed file's time is cut short or stretched by its failure: no measure of its cost
			" ×  faults  test/a.faults.test.ts (10 tests) 90000ms",
			" ×  browser  test/c.browser.test.ts (1 test) 30000ms",
		].join("\n");
		expect(timesIn(log)).toEqual({ "test/a.faults.test.ts": 6000, "test/b.browser.test.ts": 2500 });
	});
});
