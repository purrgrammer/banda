/**
 * Proof of a change (screenshots, recordings, measurements) lives in a pull request comment, never in the tree or a
 * branch (AGENTS.md, Changes, the proof paragraph). Images and video may sit only where the product ships or is
 * documented, a file in docs/screenshots only while README.md, docs/ or site/ names it, and no evidence/ folder exists.
 * Untracked files count too, so the check fails before the commit.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const MEDIA = /\.(png|jpe?g|gif|webp|mp4|mov|webm)$/i;
const SHIPPED = [
	"web/public/",
	"site/public/",
	"mobile/android/",
	"desktop/assets/",
	"desktop/build/",
	"docs/screenshots/",
];
const FIX =
	"put it in a pull request comment with `gh pr comment <n> --body-file proof.md --attach …` (AGENTS.md, the proof paragraph), not in the tree";

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
	cwd: ROOT,
	encoding: "utf8",
})
	.split("\0")
	.filter((file) => file && existsSync(join(ROOT, file)));

it("keeps proof out of the tree: media only where the product ships or is documented", () => {
	const misplaced = files.filter(
		(file) => file.startsWith("evidence/") || (MEDIA.test(file) && !SHIPPED.some((dir) => file.startsWith(dir))),
	);
	expect(misplaced, `Proof in the tree: ${FIX}`).toEqual([]);
});

it("keeps in docs/screenshots only images README.md, docs/ or site/ shows", () => {
	const text = files
		.filter((file) => file === "README.md" || /^(docs|site)\/.*\.(md|html)$/.test(file))
		.map((file) => readFileSync(join(ROOT, file), "utf8"))
		.join("\n");
	const unused = files.filter((file) => file.startsWith("docs/screenshots/") && !text.includes(basename(file)));
	expect(unused, `Not shown by README.md, docs/ or site/, so proof: ${FIX}`).toEqual([]);
});
