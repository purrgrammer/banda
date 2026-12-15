/**
 * A document that moves or goes takes every mention of it along: each relative link in a Markdown file, and each
 * `docs/….md` a file of the code names, is a file in the tree.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
	cwd: ROOT,
	encoding: "utf8",
})
	.split("\0")
	.filter((file) => /^(src|web|test|scripts|site|desktop|evals|docs|\.github)\/|^[A-Z]+\.md$/.test(file))
	.filter((file) => /\.(ts|tsx|mjs|md|html|yml)$/.test(file) && existsSync(join(ROOT, file)));

/** The documents `file` points at, from the root of the tree. */
function named(file: string): string[] {
	const text = readFileSync(join(ROOT, file), "utf8");
	if (!file.endsWith(".md")) return [...text.matchAll(/(?<![\w./-])docs\/[\w/-]+\.md\b/g)].map(([path]) => path);
	return [...text.matchAll(/\]\((?![a-z]+:|#)([^)\s#]+\.md)(?:#[^)]*)?\)/g)].map(([, path]) =>
		normalize(join(dirname(file), path ?? "")),
	);
}

it("names only documents that exist", () => {
	const gone = files.flatMap((file) =>
		named(file)
			.filter((path) => !existsSync(join(ROOT, path)))
			.map((path) => `${file}: ${path}`),
	);
	expect(gone).toEqual([]);
});
