import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/**
 * `--shard=i/n` split by weight, not by hash. Vitest's own split sorts the files by a hash of their path and cuts the
 * list into n runs of neighbours, so where two heavy suites hash side by side they share a runner whatever n is (the
 * watch and connections sweeps did, at 6, 8, 9 and 10 shards, and that runner hit its time limit). Here each file,
 * heaviest first, goes to the runner with the least weight so far, so the longest runner is about the heaviest file
 * or an even share, whichever is more.
 *
 * A file's weight is its seconds on a CI runner (test/fault/weights.json, for the fault and the browser suites); a file
 * with none weighs the median of the rest, so a new suite still lands somewhere sensible before it is measured. The
 * weights are a file's longest passed time in recent CI runs (its `✓ … ms` line in the job's log), rewritten by
 * `node test/fault/weights.ts <run id>...` when a suite's cost changes much. Ties break by path, so every runner of one
 * run computes the same split.
 */
const Weights = Type.Record(Type.String(), Type.Integer({ minimum: 0 }));

export function readWeights(path = new URL("./fault/weights.json", import.meta.url)): Record<string, number> {
	const value: unknown = JSON.parse(readFileSync(path, "utf8"));
	if (!Value.Check(Weights, value)) throw new Error(`${String(path)} is not a map of test file to seconds`);
	return value;
}

/** The files of runner `index` (1-based) of `count`, `files` being paths relative to the root. */
export function shardByWeight(
	files: readonly string[],
	weights: Record<string, number>,
	index: number,
	count: number,
): string[] {
	const known = files
		.map((f) => weights[f])
		.filter((w): w is number => w !== undefined)
		.sort((a, b) => a - b);
	const fallback = known.length === 0 ? 1 : known[Math.floor(known.length / 2)];
	const weightOf = (f: string): number => weights[f] ?? fallback;
	const heaviestFirst = [...files].sort((a, b) => weightOf(b) - weightOf(a) || (a < b ? -1 : a > b ? 1 : 0));
	const loads = new Array<number>(count).fill(0);
	const mine: string[] = [];
	for (const file of heaviestFirst) {
		let lightest = 0;
		for (let k = 1; k < count; k++) if (loads[k] < loads[lightest]) lightest = k;
		loads[lightest] += weightOf(file);
		if (lightest === index - 1) mine.push(file);
	}
	return mine;
}

export default class WeightedShardSequencer extends BaseSequencer {
	override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
		const { root, shard } = this.ctx.config;
		if (!shard) return files;
		const path = (spec: TestSpecification) => relative(root, spec.moduleId).split("\\").join("/");
		const mine = new Set(shardByWeight(files.map(path), readWeights(), shard.index, shard.count));
		return files.filter((spec) => mine.has(path(spec)));
	}
}
