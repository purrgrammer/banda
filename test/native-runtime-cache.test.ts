/**
 * The computer job keeps its development runtime (with the executable `--prepare` reuses) under a cache key of its own: a
 * release saving the same key in main's scope would leave the job hitting an entry without it, and never saving one.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const workflow = (name: string) => readFileSync(join(import.meta.dirname, "../.github/workflows", name), "utf8");
const keys = (text: string) => [...text.matchAll(/^\s*key:\s*(native-runtime-.+?)\s*$/gm)].map((match) => match[1]);

it("the computer job's native runtime cache shares no key with the release", () => {
	const ci = workflow("ci.yml");
	const start = ci.indexOf("\n  computer:\n") + 1;
	const end = ci.slice(start + 1).search(/\n {2}[a-z][\w-]*:\n/);
	const job = ci.slice(start, end === -1 ? undefined : start + 1 + end);
	const own = keys(job);
	expect(own).toHaveLength(2);
	expect(new Set(own).size).toBe(1);
	const release = keys(workflow("release.yml"));
	expect(release.length).toBeGreaterThan(0);
	for (const key of own) expect(release).not.toContain(key);
});
