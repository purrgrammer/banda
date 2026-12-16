/** What `npm run prove` reads of a vitest run, written as JSON to `$PROVE_REPORT`. */
import { writeFileSync } from "node:fs";
import type { Reporter, TestModule } from "vitest/node";

export type Thrown = { readonly name: string; readonly message: string; readonly stack: string };
export type RanTest = {
	readonly name: string;
	readonly state: "passed" | "failed" | "skipped" | "pending";
	/** Where the test is declared in its file. */
	readonly line?: number;
	/** A `beforeEach` or `afterEach` failed, not the test. */
	readonly hook: boolean;
	readonly errors: readonly Thrown[];
};
export type RanFile = {
	readonly file: string;
	/** What failed outside any test: the file did not load, or a `beforeAll` failed. */
	readonly errors: readonly Thrown[];
	readonly tests: readonly RanTest[];
};
export type Report = { readonly files: readonly RanFile[]; readonly unhandled: readonly Thrown[] };

const thrown = (errors: readonly { name?: string; message: string; stack?: string }[]): Thrown[] =>
	errors.map(({ name, message, stack }) => ({ name: name ?? "Error", message, stack: stack ?? "" }));

function ran(module: TestModule): RanFile {
	const suites = [...module.children.allSuites()].flatMap((suite) => suite.errors());
	return {
		file: module.moduleId,
		errors: thrown([...module.errors(), ...suites]),
		tests: [...module.children.allTests()].map((test) => {
			const { state, errors } = test.result();
			// vitest leaves a hook that failed as it was while it ran
			const { hooks } =
				(test as unknown as { task: { result?: { hooks?: Record<string, string> } } }).task.result ?? {};
			return {
				name: test.fullName,
				state,
				...(test.location === undefined ? {} : { line: test.location.line }),
				hook: Object.values(hooks ?? {}).includes("run"),
				errors: thrown(errors ?? []),
			};
		}),
	};
}

export default class ProveReporter implements Reporter {
	onTestRunEnd(modules: readonly TestModule[], unhandled: readonly { name?: string; message: string }[]): void {
		const report: Report = { files: modules.map(ran), unhandled: thrown(unhandled) };
		writeFileSync(process.env.PROVE_REPORT as string, JSON.stringify(report));
	}
}
