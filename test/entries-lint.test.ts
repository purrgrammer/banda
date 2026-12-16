/** The lint rule that keeps an entry's kind and its data together (biome/entries.grit): it fires on a cast of either side. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const root = join(import.meta.dirname, "..");

/** The lines of `code` the rule finds, as a file at `path`, linted with the plugin as biome.json wires it. */
function found(path: string, code: readonly string[]): number[] {
	const config = JSON.parse(readFileSync(join(root, "biome.json"), "utf8")) as {
		plugins: (string | { path: string; includes: string[] })[];
	};
	const plugin = config.plugins.find((each) => typeof each === "object" && each.path === "./biome/entries.grit");
	if (typeof plugin !== "object") throw new Error("biome.json wires no entries.grit");
	const home = mkdtempSync(join(tmpdir(), "banda-entries-"));
	try {
		writeFileSync(
			join(home, "biome.json"),
			JSON.stringify({
				root: true,
				plugins: [{ ...plugin, path: join(root, plugin.path) }],
				linter: { rules: { recommended: false } },
			}),
		);
		mkdirSync(join(home, path, ".."), { recursive: true });
		writeFileSync(join(home, path), code.join("\n"));
		const run = spawnSync(join(root, "node_modules/.bin/biome"), ["lint", "--colors=off", path], {
			cwd: home,
			encoding: "utf8",
		});
		return [...`${run.stdout}${run.stderr}`.matchAll(/sample\.ts:(\d+):\d+ plugin/g)]
			.map((match) => Number(match[1]))
			.sort((a, b) => a - b);
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}

const CODE = [
	"const a = entry.data as WakeData;",
	"const b = entry.data as unknown as WakeData;",
	"const c = (entry.data as { origin?: Origin } | undefined)?.origin;",
	"await tx.appendEntry(chat, { kind: WAIT, data: ended as unknown as JsonObject });",
	"const f = (await tx.entry(id))?.data as WakeData;",
	"const g = entry?.data as unknown as WakeData;",
	"const h = (entry?.data as { origin?: Origin } | undefined)?.origin;",
	"const i = entry.data! as WakeData;",
	"const j = entry?.data! as WakeData;",
	"await tx.appendEntry(chat, entryOf(WaitEntry, ended));",
	"const d = WaitEntry.is(entry) ? entry.data : undefined;",
	"const e = { kind: WAIT, data: { resumed: true as const } };",
];

/** The casts come first in CODE; the lines after them are what the rule lets through. */
const REFUSED = [1, 2, 3, 4, 5, 6, 7, 8, 9];

it("refuses a cast of an entry's data, read or written, and lets the token through", () => {
	expect(found("src/core/sample.ts", CODE)).toEqual(REFUSED);
	expect(found("src/server/routes/sample.ts", CODE)).toEqual(REFUSED);
});
