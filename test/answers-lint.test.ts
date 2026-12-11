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
/** A sample's imports: the writes from where the app has them, as the rule asks. */
const IMPORTS = [
	'import { allowHost, readChat, revokePermission, setPaused } from "../lib/api.ts";',
	'import { actOnWatch } from "../areas/watches.ts";',
	'import * as areas from "../areas/watches.ts";',
	'import { archiveGroup } from "../areas/groups.ts";',
	'import { removeHarness } from "../areas/harnesses.ts";',
	'import { setDefaultTier } from "../areas/tiers.ts";',
	"",
].join("\n");
const web = (path: string) => join(root, "web/src", path);

/** Writes that are no answer of the owner's, so a refusal of theirs is nobody's to hear. */
const NO_ANSWER = new Map([
	["localPreview", "a file's preview, which falls back to none"],
	["readChat", "that a chat was read, which the next read says again"],
]);

/** Whether `node` holds a request whose `method` is one that writes: POST, PUT, PATCH or DELETE. */
function sendsWrite(node: ts.Node): boolean {
	if (
		ts.isPropertyAssignment(node) &&
		node.name.getText() === "method" &&
		ts.isStringLiteral(node.initializer) &&
		["POST", "PUT", "PATCH", "DELETE"].includes(node.initializer.text)
	)
		return true;
	return ts.forEachChild(node, sendsWrite) === true;
}

/** What `web/src/lib/api.ts` and `web/src/areas` export that sends the daemon a write. */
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
				!ts.getModifiers(statement)?.some((each) => each.kind === ts.SyntaxKind.ExportKeyword) ||
				!sendsWrite(statement)
			)
				continue;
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
	const listed = /write_name\(\) \{\s*r"([^"]+)"/.exec(rule)?.[1] ?? "";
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
			"void actOnWatch(id, { action: 'decline' });",
			"void actOnWatch(id, { action: 'decline' }).then(showWatching);",
			"void setPaused(true).then(showControl).then(done);",
			"actOnWatch(id, { action: 'decline' });",
			"archiveGroup(room, true).then(onArchived, () => {});",
			"revokePermission(id).then(showControl).catch(() => undefined);",
			"setPaused(true).catch(console.error);",
			"void areas.actOnWatch(id, { action: 'decline' });",
			"void watchActions.allow(id, sha);",
			"export const b = <button onClick={() => setPaused(true)} />;",
			"export const b = <button onClick={async () => { await setPaused(true); }} />;",
			"export const b = <Confirm onConfirm={() => revokePermission(id)} />;",
			// an answer a component was given, whose promise it drops
			"void onCheck(id);",
			"act.run('check it', () => { void onCheck?.(); });",
		])
			expect(findings(`${IMPORTS}${lost}`), lost).toBe(1);
	});

	it("is quiet on one that is said, on a function of the file's own of the same name, and on a read", () => {
		for (const said of [
			"void attempt('decline it', () => actOnWatch(id, { action: 'decline' }));",
			"act.run('follow it', () => watchActions.allow(id, sha));",
			"void removeHarness(name).then(close, failed);",
			"removeHarness(name).then(close, failed).finally(done);",
			"void revokePermission(id).then(showControl).catch(setError);",
			"void readProviders().then(async () => { await setDefaultTier(t).catch(say); }).catch(() => {});",
			"void readChat(chat, 3);",
			"const follow = (link: string) => link; follow(link);",
			"export const b = <button onClick={async () => { try { await setPaused(true); } catch (e) { say(e); } }} />;",
			"export const b = <button onClick={() => act.run('pause it', () => setPaused(true))} />;",
			"export const b = <WatchProposal onAllow={() => watchActions.allow(id, sha)} />;",
			"act.run('check it', onCheck);",
			"void once(id); void ontology?.();",
		])
			expect(findings(`${IMPORTS}${said}`), said).toBe(0);
	});
});
