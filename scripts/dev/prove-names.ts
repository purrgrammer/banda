/**
 * The names a test takes from the product that the product does not export: run there, such a name is `undefined`, and
 * vitest reports whatever the test does with it as an ordinary failure.
 */
import { join, relative, sep } from "node:path";
import ts from "typescript";

export type MissingName = {
	readonly name: string;
	/** The line of the `it` that uses it; absent when something its tests share uses it. */
	readonly test?: { readonly from: number; readonly to: number };
};

const testSide = (path: string) => path.startsWith(`test${sep}`) || /\.test\.tsx?$/.test(path);

/** A checkout as the compiler sees it: what its modules export. */
function checkout(dir: string, files: readonly string[]) {
	const program = ts.createProgram(
		files.map((file) => join(dir, file)),
		{
			target: ts.ScriptTarget.ES2022,
			module: ts.ModuleKind.ESNext,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			jsx: ts.JsxEmit.ReactJSX,
			allowImportingTsExtensions: true,
			resolveJsonModule: true,
			noEmit: true,
			types: [],
			noLib: true,
			paths: { "@/*": [join(dir, "web/src/*")] },
		},
	);
	const checker = program.getTypeChecker();
	const sourceOf = (file: string) => program.getSourceFile(join(dir, file));
	return {
		sourceOf,
		/** The file of this repo the module `specifier` names. */
		fileOf(specifier: ts.Node): string | undefined {
			const source = checker.getSymbolAtLocation(specifier)?.declarations?.find(ts.isSourceFile);
			const path = source && relative(dir, source.fileName);
			return path === undefined || path.startsWith("..") || path.startsWith("node_modules") ? undefined : path;
		},
		/** The values `file` exports. */
		valuesOf(file: string): ReadonlySet<string> {
			const source = sourceOf(file);
			const symbol = source && checker.getSymbolAtLocation(source);
			const values = (symbol === undefined ? [] : checker.getExportsOfModule(symbol)).filter((each) => {
				const target = each.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(each) : each;
				// a re-export the program cannot follow is taken as there
				return (target.flags & ts.SymbolFlags.Value) !== 0 || checker.isUnknownSymbol(target);
			});
			return new Set(values.map((each) => each.name));
		},
	};
}

/**
 * What the test `files` use and the checkout `base` does not export, through the test helpers they load as well.
 *
 * A name imported by name is followed exactly. A module taken whole (`import()`, `import * as`, `export … from`) can
 * reach a test through any variable, callback or helper, so nothing is followed: of such a module, every name the
 * branch at `root` exports and the base does not counts as used wherever it is written. `changed` are the files the
 * branch changed, which a module loaded by a computed name may be any of.
 */
export function missingNames(
	root: string,
	base: string,
	files: readonly string[],
	changed: readonly string[],
): Map<string, MissingName[]> {
	const sources = changed.filter((file) => /\.tsx?$/.test(file) && !testSide(file));
	const [here, there] = [checkout(root, [...files, ...sources]), checkout(base, [...files, ...sources])];
	const added = (file: string) => {
		const before = there.valuesOf(file);
		return [...here.valuesOf(file)].filter((name) => !before.has(name));
	};

	/** What `source` loads: helpers, modules taken whole, and the names it gives what it imports by name. */
	const loads = (source: ts.SourceFile) => {
		const helpers: string[] = [];
		const whole = new Set<string>();
		/** What the file calls a name the base lacks, and the name. */
		const locals = new Map<string, string>();
		/** What the file calls a name a helper exports under another. */
		const renamed = new Map<string, string>();
		const take = (specifier: ts.Node | undefined) => {
			const file = specifier && there.fileOf(specifier);
			if (file !== undefined) testSide(file) ? helpers.push(file) : whole.add(file);
			// a name worked out as it runs: it may be any module of the change
			else if (specifier === undefined || !ts.isStringLiteralLike(specifier))
				for (const each of sources) whole.add(each);
		};
		const visit = (node: ts.Node): void => {
			if (ts.isImportDeclaration(node)) {
				const clause = node.importClause;
				if (clause?.isTypeOnly) return;
				const file = there.fileOf(node.moduleSpecifier);
				if (file === undefined || clause === undefined || testSide(file)) take(node.moduleSpecifier);
				const bindings = clause?.namedBindings;
				if (file === undefined || clause === undefined) return;
				if (bindings !== undefined && ts.isNamespaceImport(bindings)) take(node.moduleSpecifier);
				const named = bindings !== undefined && ts.isNamedImports(bindings) ? bindings.elements : [];
				const names = [
					...(clause.name === undefined ? [] : [[clause.name.text, "default"] as const]),
					...named
						.filter((each) => !each.isTypeOnly)
						.map((each) => [each.name.text, (each.propertyName ?? each.name).text] as const),
				];
				const values = testSide(file) ? undefined : there.valuesOf(file);
				for (const [local, imported] of names)
					if (values === undefined) renamed.set(local, imported);
					else if (!values.has(imported)) locals.set(local, imported);
				return;
			}
			if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier !== undefined)
				take(node.moduleSpecifier);
			if (ts.isCallExpression(node)) {
				if (node.expression.kind === ts.SyntaxKind.ImportKeyword) take(node.arguments[0]);
				// vitest's own ways to the module it mocks, which the compiler does not resolve
				else if (/(^|\.)(importActual|importOriginal|importMock)$/.test(node.expression.getText(source)))
					take(undefined);
			}
			if (isText(node) && LOADS.test(node.getText(source))) take(undefined);
			ts.forEachChild(node, visit);
		};
		visit(source);
		return { helpers, whole, locals, renamed };
	};

	/** Where `source` uses a name of `locals`, or writes one of `loose`. */
	const uses = (source: ts.SourceFile, { locals, renamed }: ReturnType<typeof loads>, loose: ReadonlySet<string>) => {
		const found: MissingName[] = [];
		const line = (at: number) => source.getLineAndCharacterOfPosition(at).line + 1;
		const visit = (node: ts.Node, test: MissingName["test"]): void => {
			if (ts.isImportDeclaration(node)) return;
			if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
			const inside =
				test ??
				(ts.isCallExpression(node) && ["it", "test"].includes(rootName(node))
					? { from: line(node.getStart()), to: line(node.end) }
					: undefined);
			const add = (name: string) => found.push({ name, ...(inside === undefined ? {} : { test: inside }) });
			if (ts.isIdentifier(node) && !declares(node)) {
				const original = renamed.get(node.text) ?? node.text;
				const local = locals.get(node.text);
				if (local !== undefined) add(local);
				else if (loose.has(original)) add(original);
			} else if (isText(node)) {
				const text = node.getText(source);
				if (LOADS.test(text)) for (const word of text.match(/[\w$]+/g) ?? []) if (loose.has(word)) add(word);
				if (ts.isStringLiteralLike(node) && loose.has(node.text)) add(node.text);
			}
			ts.forEachChild(node, (child) => visit(child, inside));
		};
		visit(source, undefined);
		return found;
	};

	const missing = new Map<string, MissingName[]>();
	for (const file of files) {
		const read = new Map<ts.SourceFile, ReturnType<typeof loads>>();
		const queue = [file];
		for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
			const source = there.sourceOf(next);
			if (source === undefined || read.has(source)) continue;
			const loaded = loads(source);
			read.set(source, loaded);
			queue.push(...loaded.helpers);
		}
		const loose = new Set([...read.values()].flatMap(({ whole }) => [...whole].flatMap(added)));
		const entry = there.sourceOf(file);
		missing.set(
			file,
			[...read].flatMap(([source, loaded]) => {
				const found = uses(source, loaded, loose);
				// what a helper uses, any test of the file may
				return source === entry ? found : found.map(({ name }) => ({ name }));
			}),
		);
	}
	return missing;
}

/** Code in a string, for a page or a process of its own, that loads a module. */
const LOADS = /\bimport\(/;
const isText = (node: ts.Node) => ts.isStringLiteralLike(node) || ts.isTemplateExpression(node);

/** `X` of `let X`, `const { X } = …` and `({ X } = …)`: it only gives the name a place, and its uses say it again. */
function declares(node: ts.Identifier): boolean {
	const { parent } = node;
	if (ts.isVariableDeclaration(parent)) return parent.name === node;
	if (ts.isBindingElement(parent)) return parent.name === node && parent.propertyName === undefined;
	if (!ts.isShorthandPropertyAssignment(parent)) return false;
	const assignment = parent.parent.parent;
	return (
		ts.isBinaryExpression(assignment) &&
		assignment.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
		assignment.left === parent.parent
	);
}

/** `it` of `it("…")`, `it.each(table)("…")` and `it.skipIf(x)("…")`. */
function rootName(call: ts.CallExpression): string {
	let at: ts.Expression = call;
	while (ts.isCallExpression(at) || ts.isPropertyAccessExpression(at) || ts.isTaggedTemplateExpression(at))
		at = ts.isTaggedTemplateExpression(at) ? at.tag : at.expression;
	return ts.isIdentifier(at) ? at.text : "";
}
