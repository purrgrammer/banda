/**
 * CI splits the fault suites across runners with `--shard=i/n` (.github/workflows/ci.yml); the split is by weight
 * (test/shard-sequencer.ts), so every file runs on exactly one runner and no runner carries two of the heaviest sweeps.
 */
import { globSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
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

	it("weighs only fault suites that exist", () => {
		const files = new Set(globSync("test/**/*.faults.test.ts"));
		expect(Object.keys(readWeights()).filter((f) => !files.has(f))).toEqual([]);
	});
});
