/**
 * Every document the store keeps changes its shape only with its version (AGENTS.md, "An upgrade keeps the owner's
 * home"): its kind, its version and the fields its `initial` has are kept in test/doc-shapes.json, and a doc whose
 * fields move while its version does not fails here, before a home an earlier build made meets it.
 *
 * When a doc's shape changes on purpose: move its `version`, give it a `migrate` from every earlier one (and the
 * format step and kept home AGENTS.md asks for), then write the file again with `BANDA_DOC_SHAPES=write npm run
 * test:fast -- test/doc-shapes.test.ts` and commit it with the change.
 *
 * What it covers: every `defineDoc` or `defineDocFamily` in src, with or without its type written out, except one marked
 * as a format step's frozen view of a released version (`// doc-shapes: a frozen view…` on the line before); each must
 * be exported, so its value can be read. Of each, the fields `initial` has (top level only), its version, and that a
 * version above 1 has a `migrate`.
 *
 * What it does not cover: a field `initial` leaves out, an optional one (`paused?`) or a record's inside a map (a
 * listing's `sha`, a ticket's `kept`): no value of `initial` shows those, only the types do. Five docs have no field
 * there at all (answer, chat-agent, companion, control, send-outcome): only their version is held for them.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

type Shape = { readonly version: number; readonly fields: readonly string[] };

const ROOT = join(import.meta.dirname, "..");
const KEPT = join(import.meta.dirname, "doc-shapes.json");
const DEFINES = /defineDoc(?:Family)?\s*[<(]/;
/** A definition and its kind, from its source, its type written out or not. */
const DEFINED = /defineDoc(?:Family)?\s*(?:<[\s\S]*?>)?\s*\(\{\s*kind:\s*"([^"]+)"/g;
const FROZEN = "// doc-shapes: a frozen view of a released version, not a document of this build";

/** Every module in src that defines a document. */
function modules(dir = join(ROOT, "src")): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return modules(path);
		return entry.name.endsWith(".ts") && DEFINES.test(readFileSync(path, "utf8")) ? [path] : [];
	});
}

/** The kinds `source` defines as documents of this build: each not marked frozen on the line before its definition. */
function definedIn(source: string): string[] {
	return [...source.matchAll(DEFINED)].flatMap((match) => {
		const before = source.slice(0, match.index).split("\n").slice(-2).join("\n");
		return before.includes(FROZEN) ? [] : [match[1] as string];
	});
}

it("keeps every document's fields with its version: a shape moves only with it", async () => {
	const shapes: { [kind: string]: Shape & { readonly migrate: boolean } } = {};
	const defined = new Set<string>();
	const problems: string[] = [];
	for (const path of modules()) {
		for (const kind of definedIn(readFileSync(path, "utf8"))) defined.add(kind);
		for (const value of Object.values(await import(path))) {
			const definition = (value as { definition?: { [field: string]: unknown } } | null)?.definition;
			if (typeof definition?.kind !== "string" || typeof definition.initial !== "function") continue;
			const shape = {
				version: definition.version as number,
				fields: Object.keys((definition.initial as (key: string) => object)("key")).sort(),
				migrate: typeof definition.migrate === "function",
			};
			const other = shapes[definition.kind];
			if (other !== undefined && JSON.stringify(other) !== JSON.stringify(shape))
				problems.push(`${definition.kind} is exported twice, in two shapes: one document, one definition`);
			shapes[definition.kind] = shape;
		}
	}
	for (const kind of defined)
		if (shapes[kind] === undefined) problems.push(`${kind} is defined but no module exports it: export it`);
	for (const [kind, { version, migrate }] of Object.entries(shapes))
		if (version > 1 && !migrate)
			problems.push(`${kind} is in version ${version} with no migrate from the earlier ones`);
	const sorted = Object.fromEntries(
		Object.entries(shapes)
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([kind, { version, fields }]) => [kind, { version, fields }]),
	);
	if (process.env.BANDA_DOC_SHAPES === "write") writeFileSync(KEPT, `${JSON.stringify(sorted, null, "\t")}\n`);

	const kept = JSON.parse(readFileSync(KEPT, "utf8")) as { [kind: string]: Shape };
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
