/**
 * Every document the store keeps changes its shape only with its version (AGENTS.md, "An upgrade keeps the owner's
 * home"): its kind, its version, the fields its `initial` has and its type, field by field, are kept in
 * test/doc-shapes.json, and a doc whose fields or type move while its version does not fails here, before a home an
 * earlier build made meets it.
 *
 * When a doc's shape changes on purpose: move its `version`, give it a `migrate` from every earlier one (and the
 * format step and kept home AGENTS.md asks for), then write the file again with `BANDA_DOC_SHAPES=write npm run
 * test:fast -- test/doc-shapes.test.ts` and commit it with the change.
 *
 * What it covers: every `defineDoc` or `defineDocFamily` in src, with or without its type written out, except one marked
 * as a format step's frozen view of a released version (`// doc-shapes: a frozen view…` on the line before); each must
 * be exported, so its value can be read. Of each, the fields `initial` has (top level only), its version, that a
 * version above 1 has a `migrate`, and its type as the compiler sees it: one line per field, nested ones, optional ones
 * and a record's inside a map included, with unions, arrays and literals spelled out in a fixed order.
 *
 * What it does not cover: what the type does not say (a string's format, a number's unit, a meaning that changes while
 * the type stays), and a field typed loosely (`JsonObject`), whose inside is not held.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

type Shape = { readonly version: number; readonly fields: readonly string[]; readonly type?: readonly string[] };

const ROOT = join(import.meta.dirname, "..");
const KEPT = join(import.meta.dirname, "doc-shapes.json");
const DEFINES = /defineDoc(?:Family)?\s*[<(]/;
/** A definition and its kind, from its source, its type written out or not. */
const DEFINED = /defineDoc(?:Family)?\s*(?:<[\s\S]*?>)?\s*\(\{\s*kind:\s*"([^"]+)"/g;
const MOVE =
	"Move its version and give it a migrate from every earlier one, or, if no release keeps this doc yet, keep the new shape (BANDA_DOC_SHAPES=write)";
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

/** The type of each document of this build, by kind, read with the compiler from the modules that define them. */
function types(paths: readonly string[]): { types: { [kind: string]: string[] }; problems: string[] } {
	const config = ts.getParsedCommandLineOfConfigFile(
		join(ROOT, "tsconfig.json"),
		{},
		{
			...ts.sys,
			onUnRecoverableConfigFileDiagnostic: () => {},
		},
	);
	const program = ts.createProgram(paths, { ...config?.options, noEmit: true });
	const checker = program.getTypeChecker();
	const found: { [kind: string]: string[] } = {};
	const problems: string[] = [];

	/** A type spelled out: properties and union members sorted, a type met again inside itself as `<^n>`. */
	const spell = (type: ts.Type, within: readonly ts.Type[]): string => {
		if (!(type.flags & ts.TypeFlags.Object) && !type.isUnionOrIntersection()) return checker.typeToString(type);
		const cycle = within.indexOf(type);
		if (cycle >= 0) return `<^${within.length - cycle}>`;
		const inner = [...within, type];
		if (type.isUnion()) {
			const members = [...new Set(type.types.map((member) => spell(member, inner)))];
			const boolean = members.includes("true") && members.includes("false");
			return (boolean ? ["boolean", ...members.filter((m) => m !== "true" && m !== "false")] : members)
				.sort()
				.join(" | ");
		}
		if (checker.isTupleType(type))
			return `[${checker
				.getTypeArguments(type as ts.TypeReference)
				.map((member) => spell(member, inner))
				.join(", ")}]`;
		if (checker.isArrayType(type))
			return `Array<${spell(checker.getTypeArguments(type as ts.TypeReference)[0] as ts.Type, inner)}>`;
		const fields = members(type).map(([name, field]) => `${name}: ${spell(field, inner)}`);
		return `{ ${fields.join("; ")} }`;
	};
	/** An object's index signatures and properties, sorted, an optional one marked `?` and without its `undefined`. */
	const members = (type: ts.Type): [string, ts.Type][] => [
		...checker
			.getIndexInfosOfType(type)
			.map((info): [string, ts.Type] => [`[${checker.typeToString(info.keyType)}]`, info.type]),
		...checker
			.getPropertiesOfType(type)
			.map((property): [string, ts.Type] => {
				const optional = (property.flags & ts.SymbolFlags.Optional) !== 0;
				const field = checker.getTypeOfSymbol(property);
				const name = /^[A-Za-z_$][\w$]*$/.test(property.name) ? property.name : JSON.stringify(property.name);
				return optional ? [`${name}?`, checker.getNonNullableType(field)] : [name, field];
			})
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
	];
	/** One line per field, down through objects, maps and arrays of objects; anything else spelled out whole. */
	const lines = (type: ts.Type, path: string): string[] => {
		const object =
			(type.flags & ts.TypeFlags.Object && !checker.isArrayType(type) && !checker.isTupleType(type)) ||
			(type.isIntersection() && type.types.every((member) => member.flags & ts.TypeFlags.Object));
		if (object) {
			const fields = members(type);
			if (fields.length === 0) return [`${path}: {}`];
			return fields.flatMap(([name, field]) => lines(field, `${path}.${name}`));
		}
		if (checker.isArrayType(type)) {
			const element = checker.getTypeArguments(type as ts.TypeReference)[0] as ts.Type;
			if (element.flags & ts.TypeFlags.Object && !checker.isArrayType(element) && !checker.isTupleType(element))
				return lines(element, `${path}[]`);
		}
		return [`${path}: ${spell(type, [])}`];
	};

	for (const path of paths) {
		const source = program.getSourceFile(path);
		if (source === undefined) continue;
		const visit = (node: ts.Node): void => {
			ts.forEachChild(node, visit);
			if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return;
			if (node.expression.text !== "defineDoc" && node.expression.text !== "defineDocFamily") return;
			const before = source.text.slice(0, node.getStart(source)).split("\n").slice(-2).join("\n");
			if (before.includes(FROZEN)) return;
			const definition = node.arguments[0];
			const kind =
				definition !== undefined && ts.isObjectLiteralExpression(definition)
					? definition.properties.find(
							(property): property is ts.PropertyAssignment =>
								ts.isPropertyAssignment(property) && property.name.getText(source) === "kind",
						)?.initializer
					: undefined;
			if (kind === undefined || !ts.isStringLiteral(kind)) return;
			// the definition's `initial`, as the call resolved, returns the document's type
			const signature = checker.getResolvedSignature(node);
			const parameter = signature?.parameters[0];
			const initial = parameter && checker.getPropertyOfType(checker.getTypeOfSymbol(parameter), "initial");
			const returned =
				initial &&
				checker.getSignaturesOfType(checker.getTypeOfSymbol(initial), ts.SignatureKind.Call)[0]?.getReturnType();
			if (returned === undefined) problems.push(`${kind.text}'s type could not be read`);
			else if (found[kind.text] !== undefined)
				problems.push(`${kind.text} is defined twice: one document, one definition`);
			else found[kind.text] = lines(returned, "").map((line) => line.slice(1));
		};
		visit(source);
	}
	return { types: found, problems };
}

/** What moved from one type to the other: each line gone with `-`, each line come with `+`. */
function moved(was: readonly string[], is: readonly string[]): string {
	return [
		...was.filter((line) => !is.includes(line)).map((line) => `- ${line}`),
		...is.filter((line) => !was.includes(line)).map((line) => `+ ${line}`),
	].join("\n");
}

it("keeps every document's fields with its version: a shape moves only with it", async () => {
	const shapes: { [kind: string]: Shape & { readonly migrate: boolean } } = {};
	const defined = new Set<string>();
	const problems: string[] = [];
	const paths = modules();
	const typed = types(paths);
	problems.push(...typed.problems);
	for (const path of paths) {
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
			.map(([kind, { version, fields }]) => [kind, { version, fields, type: typed.types[kind] ?? [] }]),
	);
	if (process.env.BANDA_DOC_SHAPES === "write") writeFileSync(KEPT, `${JSON.stringify(sorted, null, "\t")}\n`);

	const kept = JSON.parse(readFileSync(KEPT, "utf8")) as { [kind: string]: Shape };
	for (const [kind, shape] of Object.entries(sorted)) {
		const was = kept[kind];
		if (was === undefined) problems.push(`${kind} is new: keep its shape (BANDA_DOC_SHAPES=write)`);
		else if (shape.version === was.version && shape.fields.join() !== was.fields.join())
			problems.push(
				`${kind} changed its fields without moving its version (${was.version}): [${was.fields.join(", ")}] became [${shape.fields.join(", ")}]. ${MOVE}`,
			);
		else if (shape.version === was.version && JSON.stringify(shape.type) !== JSON.stringify(was.type))
			problems.push(
				`${kind} changed its type without moving its version (${was.version}):\n${moved(was.type ?? [], shape.type)}\n${MOVE}`,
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
