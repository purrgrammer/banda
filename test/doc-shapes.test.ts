/**
 * Every document the store keeps changes its shape only with its version (AGENTS.md, "An upgrade keeps the owner's
 * home"): its kind, its version and the fields its `initial` has are kept in test/doc-shapes.json, and a doc whose
 * fields move while its version does not fails here, before a home an earlier build made meets it.
 *
 * When a doc's shape changes on purpose: move its `version`, give it a `migrate` from every earlier one (and the
 * format step and kept home AGENTS.md asks for), then write the file again with `BANDA_DOC_SHAPES=write npm run
 * test:fast -- test/doc-shapes.test.ts` and commit it with the change. Only the fields at the top are kept: what a
 * record inside a map holds is a type, and no value of `initial` shows it.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

type Shape = { readonly version: number; readonly fields: readonly string[] };

const ROOT = join(import.meta.dirname, "..");
const KEPT = join(import.meta.dirname, "doc-shapes.json");
/** A definition's kind, from its source: what the store keeps that this test must find among the exports. */
const DEFINED = /defineDoc(?:Family)?<[\s\S]*?>\(\{\s*kind:\s*"([^"]+)"/g;

/** The modules that define documents; a format step's own views of earlier versions are not the build's documents. */
function modules(dir = join(ROOT, "src")): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return modules(path);
		if (!entry.name.endsWith(".ts") || entry.name.startsWith("format-")) return [];
		return /defineDoc(?:Family)?\s*</.test(readFileSync(path, "utf8")) ? [path] : [];
	});
}

it("keeps every document's fields with its version: a shape moves only with it", async () => {
	const shapes: { [kind: string]: Shape } = {};
	const defined = new Set<string>();
	for (const path of modules()) {
		for (const [, kind] of readFileSync(path, "utf8").matchAll(DEFINED)) defined.add(kind as string);
		for (const value of Object.values(await import(path))) {
			const definition = (value as { definition?: { kind?: unknown; version?: unknown; initial?: unknown } } | null)
				?.definition;
			if (typeof definition?.kind !== "string" || typeof definition.initial !== "function") continue;
			const initial = (definition.initial as (key: string) => object)("key");
			shapes[definition.kind] = { version: definition.version as number, fields: Object.keys(initial).sort() };
		}
	}
	const unseen = [...defined].filter((kind) => shapes[kind] === undefined);
	expect(unseen, "a document no module exports: export its definition so its shape is kept").toEqual([]);
	const sorted = Object.fromEntries(Object.entries(shapes).sort(([a], [b]) => a.localeCompare(b)));
	if (process.env.BANDA_DOC_SHAPES === "write") writeFileSync(KEPT, `${JSON.stringify(sorted, null, "\t")}\n`);

	const kept = JSON.parse(readFileSync(KEPT, "utf8")) as { [kind: string]: Shape };
	const problems: string[] = [];
	for (const [kind, shape] of Object.entries(sorted)) {
		const was = kept[kind];
		if (was === undefined) problems.push(`${kind} is new: keep its shape (BANDA_DOC_SHAPES=write)`);
		else if (shape.version === was.version && shape.fields.join() !== was.fields.join())
			problems.push(
				`${kind} changed its fields without moving its version (${was.version}): [${was.fields.join(", ")}] became [${shape.fields.join(", ")}]. Move its version and give it a migrate from every earlier one, then keep the new shape`,
			);
		else if (shape.version < was.version)
			problems.push(`${kind} went back from version ${was.version} to ${shape.version}`);
		else if (shape.version !== was.version)
			problems.push(`${kind} moved to version ${shape.version}: keep its new shape (BANDA_DOC_SHAPES=write)`);
	}
	for (const kind of Object.keys(kept))
		if (sorted[kind] === undefined) problems.push(`${kind} is gone: take it out of test/doc-shapes.json`);
	expect(problems).toEqual([]);
});
