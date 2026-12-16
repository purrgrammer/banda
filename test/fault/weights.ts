/**
 * Rewrites test/fault/weights.json from the logs of `ci` runs, and says what the change does to the shards:
 *
 *     node test/fault/weights.ts <run id>...
 *
 * Give a run whose fault shards ran (nightly, or dispatched by hand) and one whose browser jobs ran (a push or a pull
 * request), read through `gh run view --log`. A file's weight is its longest time across the runs given (its `✓ … ms`
 * line, in whole seconds, at least 1); a file none of them ran keeps the weight it had, and a file that is gone loses
 * it. The tables compare each runner's seconds, as those runs measured them, under the weights before and after.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { readWeights, shardByWeight } from "../shard-sequencer.ts";

/** Each sharded project's files and its runners in .github/workflows/ci.yml. */
const PROJECTS = {
	faults: { suffix: ".faults.test.ts", runners: 6 },
	browser: { suffix: ".browser.test.ts", runners: 2 },
};
const path = new URL("./weights.json", import.meta.url);

const runs = process.argv.slice(2);
if (runs.length === 0 || runs.some((run) => !/^\d+$/.test(run))) {
	console.error("usage: node test/fault/weights.ts <run id>...");
	process.exit(64);
}

const measured: Record<string, number> = {};
// a file's result line, colours removed: ` ✓  faults  test/watch.faults.test.ts (2 tests) 777726ms`
const LINE = /[✓×] +(?:faults|browser) +(test\/\S+\.(?:faults|browser)\.test\.ts) .*?(\d+)ms\s*$/;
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

const names = readdirSync(new URL("..", import.meta.url));
const filesOf = (suffix: string) =>
	names
		.filter((name) => name.endsWith(suffix))
		.map((name) => `test/${name}`)
		.sort();
const files = Object.values(PROJECTS).flatMap(({ suffix }) => filesOf(suffix));
if (!files.some((file) => measured[file] !== undefined))
	throw new Error(`no test file's time in runs ${runs.join(", ")}`);

const before = readWeights(path);
const after: Record<string, number> = {};
for (const file of files) {
	const weight = measured[file] === undefined ? before[file] : Math.max(1, Math.round(measured[file] / 1000));
	if (weight !== undefined) after[file] = weight;
}
writeFileSync(path, `${JSON.stringify(after, null, "\t")}\n`);

for (const [project, { suffix, runners }] of Object.entries(PROJECTS)) {
	const mine = filesOf(suffix);
	const timed = mine.filter((file) => measured[file] !== undefined);
	if (timed.length === 0) {
		console.log(`${project}: no file timed in these runs, weights kept`);
		continue;
	}
	const untimed = mine.filter((file) => after[file] === undefined);
	if (untimed.length > 0) console.warn(`${project}: no weight for ${untimed.join(", ")}: each weighs the median`);
	const seconds = (file: string) => Math.round((measured[file] ?? 0) / 1000);
	const loads = (weights: Record<string, number>) =>
		Array.from({ length: runners }, (_, k) =>
			shardByWeight(mine, weights, k + 1, runners).reduce((sum, file) => sum + seconds(file), 0),
		);
	console.log(`${project}: ${timed.length} of ${mine.length} files timed; seconds per runner, as measured:`);
	console.log(`  before: ${loads(before).join(" ")}  (longest ${Math.max(...loads(before))})`);
	console.log(`  after:  ${loads(after).join(" ")}  (longest ${Math.max(...loads(after))})`);
}
