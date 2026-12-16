import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import WeightedShardSequencer from "./test/shard-sequencer.ts";

/**
 * Five groups, one after another, so no group's load is what another waits on. `npm test` runs the first two, in Node
 * alone: no Chrome, no Vite; the rest are runs of their own.
 * - web: the web app's logic (`web/src/**`), pure functions and small stores with no DOM, no daemon and no process: no
 *   slot, since a file is milliseconds of one core and waiting for a slot would cost it more than it holds;
 * - unit: every other file that is none of the others, each holding one of the machine's file slots (as many as it has
 *   cores): many start a daemon, a store or a process;
 * - browser (`npm run test:browser`): the files that drive Chrome and Vite (`*.browser.test.ts`), each holding one of
 *   the machine's browser slots (test/slots.ts) while it runs: a file waits for one before its clock starts, however
 *   many runs are on the machine. Only what the browser itself is the subject of (AGENTS.md): the hosted app's policy
 *   and its pairing through the browser's own endpoint, the artifact sandbox, the box's browser; and every scene of
 *   `npm run try` (test/try.browser.test.ts);
 * - faults: the fault-injection suites (`*.faults.test.ts`), one file at a time: each runs a pool of killed worker
 *   processes of its own, and all of them side by side, with the unit files beside them, starved each other and every
 *   test of their time budgets;
 * - box: the files that drive a real box (its machines or containers, the egress proxy, the browser), one at a time: a
 *   box's bring-up and teardown is many runtime calls. Which box, `BANDA_TEST_BOX` says (test/fixtures/real-box.ts):
 *   `npm run test:computer` runs them all on the computer banda ships, `npm run test:docker` on the container.
 */
const FAULTS = ["test/**/*.faults.test.ts"];
const BOX = ["test/box.test.ts", "test/**/*.box.test.ts", "test/tools.test.ts"];
const BROWSER = ["test/**/*.browser.test.ts"];

// Tests wait on state (`until` in test/helpers.ts), never on a clock of their own, so the timeouts below are the only
// bound: generous, since many tests start processes, a daemon or a container, seconds each on a busy machine. A hook
// does the same kind of work (removing a container and its volumes), so it gets more than vitest's 10 s too.
const timeouts = { testTimeout: 30_000, hookTimeout: 120_000 };
// A daemon a test starts binds no Iroh endpoint unless the test asks for one, on loopback: tests never need the network.
// Nor does a page reach a daemon the shell names: a test says which one it started (`webServer`). Unset, not empty: the
// tests' processes inherit this one's environment, and a child reading "" gets a port (`Number("")` is 0).
delete process.env.BANDA_PORT;
const env = { BANDA_REMOTE: "off" };
const alias = { "@": fileURLToPath(new URL("./web/src", import.meta.url)) };

export default defineConfig({
	test: {
		maxWorkers: 6,
		// what a test's box left behind goes after the run, whatever killed the test
		globalSetup: ["test/global-setup.ts"],
		// `--shard` splits by each file's weight on a CI runner, not by a hash of its path (test/shard-sequencer.ts)
		sequence: { sequencer: WeightedShardSequencer },
		projects: [
			{
				resolve: { alias },
				test: { name: "web", include: ["web/src/**/*.test.ts"], env, ...timeouts },
			},
			{
				resolve: { alias },
				test: { name: "unit", include: ["test/**/*.test.ts"], exclude: [...FAULTS, ...BOX, ...BROWSER], setupFiles: ["test/file-slot.ts"], env, ...timeouts },
			},
			{
				resolve: { alias },
				test: { name: "browser", include: BROWSER, setupFiles: ["test/browser-slot.ts"], sequence: { groupOrder: 1 }, env, ...timeouts },
			},
			{
				test: { name: "faults", include: FAULTS, maxWorkers: 1, sequence: { groupOrder: 2 }, env, ...timeouts },
			},
			{
				test: { name: "box", include: BOX, fileParallelism: false, sequence: { groupOrder: 3 }, env, ...timeouts },
			},
		],
	},
});
