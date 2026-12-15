/**
 * A document that moves or goes takes every mention of it along. Each relative link in a Markdown file (inline, with a
 * title, or a reference definition; never one shown as code) names a file or folder in the tree, and a `#heading` it
 * adds to a `.md` file is a heading there, slugged as GitHub slugs it. Each `docs/….md` or `../docs/….md` a file of
 * the code names is a file in the tree. And DESIGN.md is gone: no file names it but those below.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const tracked = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
	cwd: ROOT,
	encoding: "utf8",
})
	.split("\0")
	.filter((file) => file && existsSync(join(ROOT, file)) && statSync(join(ROOT, file)).isFile());
const files = tracked
	.filter((file) =>
		/^(src|web|test|scripts|site|desktop|evals|docs|mobile|proxy|computer|box|\.github)\/|^[^/]+$/.test(file),
	)
	.filter((file) => /\.(ts|tsx|mjs|js|md|html|rs|json|css|sh|ya?ml)$/.test(file) && file !== "package-lock.json");

const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
/** Markdown without its fenced code blocks. */
const unfenced = (text: string) =>
	text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, "");
/** Markdown with its code blanked, fenced blocks and inline spans: a link shown as code is no link. */
const prose = (text: string) => unfenced(text).replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, "");

/** The links of a Markdown file, as written: inline (with or without a title) and reference definitions. */
function links(text: string): string[] {
	const body = prose(text);
	const inline = [...body.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)];
	const reference = [...body.matchAll(/^ {0,3}\[[^\]\n]+\]:\s*<?([^\s>]+)>?/gm)];
	return [...inline, ...reference].map(([, target]) => target ?? "");
}

/** GitHub's anchors of a Markdown file: each heading lowercased, punctuation dropped, spaces to hyphens, repeats -1. */
function anchors(file: string): Set<string> {
	const seen = new Map<string, number>();
	const found = new Set<string>();
	const text = unfenced(read(file));
	for (const [, heading] of text.matchAll(/^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/gm)) {
		const words = (heading ?? "")
			.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
			.toLowerCase()
			.replace(/[^\p{L}\p{N}\p{M} _-]/gu, "")
			.replace(/ /g, "-");
		const count = seen.get(words) ?? 0;
		seen.set(words, count + 1);
		found.add(count ? `${words}-${count}` : words);
	}
	for (const [, id] of text.matchAll(/<a\s+(?:id|name)="([^"]+)"/g)) found.add(id ?? "");
	return found;
}

/** What `file` points at that is not there, each as `file: target`. */
function broken(file: string): string[] {
	const text = read(file);
	if (!file.endsWith(".md")) {
		return [...text.matchAll(/(?<![\w/.-])(?:\.\.\/)*docs\/[\w/-]+\.md\b/g)]
			.map(([path]) => path.replace(/^(\.\.\/)+/, ""))
			.filter((path) => !existsSync(join(ROOT, path)))
			.map((path) => `${file}: ${path}`);
	}
	return links(text)
		.filter((target) => !/^[a-z][\w+.-]*:|^\/\//i.test(target))
		.filter((target) => {
			const [path = "", anchor] = target.split("#");
			const at = path
				? normalize(join(path.startsWith("/") ? ROOT : join(ROOT, dirname(file)), decodeURI(path)))
				: join(ROOT, file);
			if (!existsSync(at)) return true;
			return anchor !== undefined && at.endsWith(".md") && !anchors(at.slice(ROOT.length + 1)).has(decodeURI(anchor));
		})
		.map((target) => `${file}: ${target}`);
}

it("links and names only files, folders and headings that exist", () => {
	expect(files.flatMap(broken)).toEqual([]);
});

/** Files that still say DESIGN.md, and why they may. */
const MAY_NAME_DESIGN = [
	/^docs\/wallets\.md$/, // the wallets RFC (pull request #169) rewrites the wallets docs
	/^docs\/wallets\//,
	/^web\/iroh\/src\/lib\.rs$/, // a change to it would stamp a new WebAssembly build
	/^test\/fixtures\/clients\/0\.1\.0\.json$/, // a kept record of a released client, never changed
	/^test\/docs-links\.test\.ts$/, // this test
];

it("names DESIGN.md nowhere, now that it is gone", () => {
	const naming = tracked
		.filter((file) => !MAY_NAME_DESIGN.some((allowed) => allowed.test(file)))
		.filter((file) => read(file).includes("DESIGN.md"));
	expect(naming).toEqual([]);
});
