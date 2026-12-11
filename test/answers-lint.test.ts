/**
 * The lint rule that keeps an owner's answer from failing in silence (biome/answers.grit): it names every write the web
 * app sends the daemon through, and it fires on a write whose refusal nobody would hear, never on one that is said.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const web = (path: string) => join(root, "web/src", path);

/** Writes that are no answer of the owner's, so a refusal of theirs is nobody's to hear. */
const NO_ANSWER = new Map([
	["localPreview", "a file's preview, which falls back to none"],
	["readChat", "that a chat was read, which the next read says again"],
]);

/** What `web/src/lib/api.ts` and `web/src/areas` export that writes to the daemon (POST, PUT, PATCH, DELETE). */
function writes(): string[] {
	const files = [
		"lib/api.ts",
		...readdirSync(web("areas"))
			.filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
			.map((file) => `areas/${file}`),
	];
	const found = new Set<string>();
	for (const file of files) {
		const source = ts.createSourceFile(file, readFileSync(web(file), "utf8"), ts.ScriptTarget.Latest, true);
		for (const statement of source.statements) {
			if (
				!ts.canHaveModifiers(statement) ||
				!ts.getModifiers(statement)?.some((each) => each.kind === ts.SyntaxKind.ExportKeyword)
			)
				continue;
			if (!/method: "(POST|PUT|PATCH|DELETE)"/.test(statement.getText(source))) continue;
			if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) found.add(statement.name.text);
			if (ts.isVariableStatement(statement))
				for (const each of statement.declarationList.declarations) found.add(each.name.getText(source));
		}
	}
	return [...found].sort();
}

/** The writes the rule names. */
function named(): string[] {
	const rule = readFileSync(join(root, "biome/answers.grit"), "utf8");
	const listed = /\$callee <: r"([^"]+)"/.exec(rule)?.[1] ?? "";
	return listed
		.split("|")
		.map((each) => each.replace(/^\^|\$$/g, ""))
		.sort();
}

/** The rule's findings on `code`, as a file of the web app, linted with the plugin as biome.json wires it. */
function findings(code: string): number {
	const config = JSON.parse(readFileSync(join(root, "biome.json"), "utf8")) as { plugins: unknown[] };
	const plugin = config.plugins.find(
		(each): each is { path: string; includes: string[] } =>
			typeof each === "object" && each !== null && (each as { path?: string }).path === "./biome/answers.grit",
	);
	if (plugin === undefined) throw new Error("biome.json wires no answers.grit");
	const home = mkdtempSync(join(tmpdir(), "banda-answers-"));
	try {
		writeFileSync(
			join(home, "biome.json"),
			JSON.stringify({
				root: true,
				plugins: [{ ...plugin, path: join(root, plugin.path) }],
				linter: { rules: { recommended: false } },
			}),
		);
		mkdirSync(join(home, "web/src/app"), { recursive: true });
		writeFileSync(join(home, "web/src/app/sample.tsx"), code);
		const run = spawnSync(join(root, "node_modules/.bin/biome"), ["lint", "--colors=off", "web/src/app/sample.tsx"], {
			cwd: home,
			encoding: "utf8",
		});
		return `${run.stdout}${run.stderr}`.split("nobody would hear why").length - 1;
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}

describe("answers.grit", () => {
	it("names each write the web app sends, but those that answer nothing of the owner's", () => {
		expect(named()).toEqual(writes().filter((each) => !NO_ANSWER.has(each)));
		for (const write of NO_ANSWER.keys()) expect(writes()).toContain(write);
	});

	it("fires on a write whose refusal nobody would hear", () => {
		for (const lost of [
			"export const a = () => void actOnWatch(id, { action: 'decline' });",
			"export const a = () => void actOnWatch(id, { action: 'decline' }).then(showWatching);",
			"export const a = () => void setPaused(true).then(showControl).then(done);",
			"export const a = () => archiveGroup(room, true).then(onArchived, () => {});",
			"export const a = () => revokePermission(id).then(showControl).catch(() => undefined);",
			"export const a = () => void watchActions.allow(id, sha);",
		])
			expect(findings(lost), lost).toBe(1);
	});

	it("is quiet on one that is said, and on what only contains a write", () => {
		for (const said of [
			"export const a = () => void attempt('decline it', () => actOnWatch(id, { action: 'decline' }));",
			"export const a = () => act.run('follow it', () => watchActions.allow(id, sha));",
			"export const a = () => void removeHarness(name).then(close, failed);",
			"export const a = () => void revokePermission(id).then(showControl).catch(setError);",
			"export const a = () => void readProviders().then(async () => { await setDefaultTier(t).catch(say); }).catch(() => {});",
			"export const a = () => void readChat(chat, 3);",
		])
			expect(findings(said), said).toBe(0);
	});
});
