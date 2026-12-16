/**
 * Rewrites test/fault/weights.json from the logs of fault runs on CI, and says what the change does to the shards:
 *
 *     node test/fault/weights.ts <run id>...
 *
 * A run is a `ci` workflow run whose fault shards ran (nightly, or dispatched by hand), read through `gh run view --log`.
 * A file's weight is its longest time across the runs given (its `✓ … ms` line, in whole seconds, at least 1), so every
 * fault file a run ran gets one and a file no run ran (gone since) loses its own. The table compares each runner's
 * seconds, as those runs measured them, under the weights before and after.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { readWeights, shardByWeight } from "../shard-sequencer.ts";

const RUNNERS = 6; // the fault job's matrix in .github/workflows/ci.yml
const path = new URL("./weights.json", import.meta.url);

const runs = process.argv.slice(2);
if (runs.length === 0 || runs.some((run) => !/^\d+$/.test(run))) {
	console.error("usage: node test/fault/weights.ts <run id>...");
	process.exit(64);
}

const measured: Record<string, number> = {};
// a file's result line, colours removed: ` ✓  faults  test/watch.faults.test.ts (2 tests) 777726ms`
const LINE = /[✓×] +faults +(test\/\S+\.faults\.test\.ts) .*?(\d+)ms\s*$/;
for (const run of runs) {
	const log = execFileSync("gh", ["run", "view", run, "--repo", "purrgrammer/banda", "--log"], {
		encoding: "utf8",
		maxBuffer: 1 << 28,
	});
	for (const line of log.split("\n")) {
		// gh writes the colour codes' escape as the two characters `^[`, or as the byte itself
		// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape byte
		const match = LINE.exec(line.replace(/(\x1b|\^\[)\[[0-9;]*m/g, ""));
		if (match) measured[match[1]] = Math.max(measured[match[1]] ?? 0, Number(match[2]));
	}
}

const files = readdirSync(new URL("..", import.meta.url))
	.filter((name) => name.endsWith(".faults.test.ts"))
	.map((name) => `test/${name}`)
	.sort();
const missing = files.filter((file) => measured[file] === undefined);
if (missing.length === files.length) throw new Error(`no fault file's time in runs ${runs.join(", ")}`);
if (missing.length > 0) console.warn(`no time in these runs for ${missing.join(", ")}: each weighs the median`);

const before = readWeights(path);
const after = Object.fromEntries(
	Object.keys(measured)
		.filter((file) => files.includes(file))
		.sort()
		.map((file) => [file, Math.max(1, Math.round(measured[file] / 1000))]),
);
writeFileSync(path, `${JSON.stringify(after, null, "\t")}\n`);

const seconds = (file: string) => Math.round((measured[file] ?? 0) / 1000);
const loads = (weights: Record<string, number>) =>
	Array.from({ length: RUNNERS }, (_, k) =>
		shardByWeight(files, weights, k + 1, RUNNERS).reduce((sum, file) => sum + seconds(file), 0),
	);
console.log(`${Object.keys(after).length} of ${files.length} files weighed; seconds per runner, as measured:`);
console.log(`  before: ${loads(before).join(" ")}  (longest ${Math.max(...loads(before))})`);
console.log(`  after:  ${loads(after).join(" ")}  (longest ${Math.max(...loads(after))})`);
