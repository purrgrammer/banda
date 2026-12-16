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

/** What `files` of the checkout `dir` use and it does not export, through the test helpers they import as well. */
export function missingNames(dir: string, files: readonly string[]): Map<string, MissingName[]> {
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

	/** The values the module `specifier` names exports, when it is the product's, and its file when it is a test's. */
	const moduleAt = (specifier: ts.Node) => {
		const symbol = checker.getSymbolAtLocation(specifier);
		const source = symbol?.declarations?.find(ts.isSourceFile);
		if (symbol === undefined || source === undefined) return undefined;
		const path = relative(dir, source.fileName);
		if (path.startsWith("..") || path.startsWith("node_modules")) return undefined;
		if (testSide(path)) return { helper: source };
		const values = checker.getExportsOfModule(symbol).filter((each) => {
			const target = each.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(each) : each;
			// a re-export the program cannot follow is taken as there
			return (target.flags & ts.SymbolFlags.Value) !== 0 || checker.isUnknownSymbol(target);
		});
		return { names: new Set(values.map((each) => each.name)) };
	};

	const read = (source: ts.SourceFile) => {
		const helpers: ts.SourceFile[] = [];
		/** What the file calls a missing name, and the name. */
		const locals = new Map<string, string>();
		const namespaces = new Map<string, ReadonlySet<string>>();
		const found: MissingName[] = [];

		for (const statement of source.statements) {
			if (!ts.isImportDeclaration(statement)) continue;
			const clause = statement.importClause;
			if (clause?.isTypeOnly) continue;
			const from = moduleAt(statement.moduleSpecifier);
			if (from?.helper !== undefined) helpers.push(from.helper);
			if (from?.names === undefined || clause === undefined) continue;
			if (clause.name !== undefined && !from.names.has("default")) locals.set(clause.name.text, "default");
			if (clause.namedBindings === undefined) continue;
			if (ts.isNamespaceImport(clause.namedBindings)) namespaces.set(clause.namedBindings.name.text, from.names);
			else
				for (const { isTypeOnly, name, propertyName } of clause.namedBindings.elements) {
					const imported = (propertyName ?? name).text;
					if (!isTypeOnly && !from.names.has(imported)) locals.set(name.text, imported);
				}
		}

		const line = (at: number) => source.getLineAndCharacterOfPosition(at).line + 1;
		const visit = (node: ts.Node, test: MissingName["test"]): void => {
			if (ts.isImportDeclaration(node)) return;
			const inside =
				test ??
				(ts.isCallExpression(node) && ["it", "test"].includes(rootName(node))
					? { from: line(node.getStart()), to: line(node.end) }
					: undefined);
			const add = (name: string) => found.push({ name, ...(inside === undefined ? {} : { test: inside }) });
			if (ts.isIdentifier(node) && locals.has(node.text)) add(locals.get(node.text) as string);
			if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
				const names = namespaces.get(node.expression.text);
				if (names !== undefined && !names.has(node.name.text)) add(node.name.text);
			}
			// const { name } = await import("…")
			if (
				ts.isVariableDeclaration(node) &&
				ts.isObjectBindingPattern(node.name) &&
				node.initializer !== undefined &&
				ts.isAwaitExpression(node.initializer) &&
				ts.isCallExpression(node.initializer.expression) &&
				node.initializer.expression.expression.kind === ts.SyntaxKind.ImportKeyword &&
				node.initializer.expression.arguments[0] !== undefined
			) {
				const names = moduleAt(node.initializer.expression.arguments[0])?.names;
				for (const { name, propertyName } of node.name.elements) {
					const imported = propertyName ?? name;
					if (names !== undefined && ts.isIdentifier(imported) && !names.has(imported.text)) add(imported.text);
				}
			}
			ts.forEachChild(node, (child) => visit(child, inside));
		};
		visit(source, undefined);
		return { helpers, found };
	};

	const missing = new Map<string, MissingName[]>();
	for (const file of files) {
		const entry = program.getSourceFile(join(dir, file));
		if (entry === undefined) continue;
		const own = read(entry);
		const seen = new Set([entry]);
		const queue = [...own.helpers];
		for (let helper = queue.pop(); helper !== undefined; helper = queue.pop()) {
			if (seen.has(helper)) continue;
			seen.add(helper);
			const { helpers, found } = read(helper);
			queue.push(...helpers);
			own.found.push(...found.map(({ name }) => ({ name })));
		}
		missing.set(file, own.found);
	}
	return missing;
}

/** `it` of `it("…")`, `it.each(table)("…")` and `it.skipIf(x)("…")`. */
function rootName(call: ts.CallExpression): string {
	let at: ts.Expression = call;
	while (ts.isCallExpression(at) || ts.isPropertyAccessExpression(at) || ts.isTaggedTemplateExpression(at))
		at = ts.isTaggedTemplateExpression(at) ? at.tag : at.expression;
	return ts.isIdentifier(at) ? at.text : "";
}
