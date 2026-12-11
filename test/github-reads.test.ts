/**
 * What GitHub's connection lets run without asking is only what upstream says only reads: its `reads` within the tools
 * whose `readOnlyHint` is true, as pinned in scripts/github-tools.json at the commit it was generated from.
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const shipped = JSON.parse(readFileSync(new URL("../shipped/connections/github.json", import.meta.url), "utf8")) as {
	reads: string[];
};
const pinned = JSON.parse(readFileSync(new URL("../scripts/github-tools.json", import.meta.url), "utf8")) as {
	source: string;
	commit: string;
	readOnlyHint: { [tool: string]: boolean };
};

it("the pinned hints name the upstream commit they are from", () => {
	expect(pinned.source).toBe("github/github-mcp-server pkg/github/__toolsnaps__");
	expect(pinned.commit).toMatch(/^[0-9a-f]{40}$/);
});

it("every read GitHub's connection runs without asking only reads, upstream says", () => {
	expect(shipped.reads.length).toBeGreaterThan(0);
	expect(shipped.reads.filter((tool) => pinned.readOnlyHint[tool] !== true)).toEqual([]);
});

it.each([
	"actions_run_trigger",
	"create_gist",
	"dismiss_notification",
	"star_repository",
	"assign_copilot_to_issue",
	"request_copilot_review",
])("%s changes GitHub: it is no read, so it asks the owner", (tool) => {
	expect(pinned.readOnlyHint[tool]).toBe(false);
	expect(shipped.reads).not.toContain(tool);
});
