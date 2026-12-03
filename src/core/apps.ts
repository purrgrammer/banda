/**
 * Apps (DESIGN.md "Work products beside the talk", `app`): a web app an agent writes in its box, built there into one
 * self-contained HTML file, which `publish` makes the artifact's next version. The agent publishes the manifest,
 * `apps/<name>/banda-app.json`; the daemon reads it, checks it, and runs the build in the box as a task of its own
 * (`banda.app-build`), owned by the publishing call, so a daemon restart mid-build finds the task instead of starting a
 * second one in the same folder. `publish` waits for it: a build that fails publishes nothing, and the agent reads its
 * output, bounded, as data.
 *
 * What runs in the box is banda's (`box/app-build.ts`): the manifest gives only names and versions, checked against a
 * schema before any of them reaches a command line, and every value crosses as an environment variable, never
 * interpolated. The daemon takes nothing back but the output file's bytes, which it serves on a path of its own in a
 * frame that never has the daemon's origin (`server/policy.ts`).
 */
import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { Context } from "@earendil-works/chord";
import { type Static, Type } from "@earendil-works/pi-ai";
import {
	defineDoc,
	defineExtension,
	defineTask,
	type Extension,
	type TaskId,
	type ToolExecutionApi,
	type Tx,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Value } from "typebox/value";
import { APP_OUTPUT, TOOLCHAIN, TOOLCHAIN_FILES } from "../box/app-build.ts";
import { readBoxFile } from "./artifacts.ts";
import { TasksOf } from "./wait.ts";

/** The manifest's name: publishing it builds the app. */
export const APP_MANIFEST = "banda-app.json";

/** The most a manifest may weigh. */
export const APP_MANIFEST_BYTES = 16 * 1024;

export { APP_BUNDLE_BYTES } from "./artifacts.ts";

/** How long a build may take, installs included, before it is stopped. */
export const APP_BUILD_MS = 3 * 60_000;

/** How much of a build's output the agent reads: its tail. */
export const APP_LOG_BYTES = 8 * 1024;

/** An npm package name: unscoped or scoped, lower case, as npm takes them. */
const PACKAGE_NAME = "^(?:@[a-z0-9][a-z0-9._-]{0,99}/)?[a-z0-9][a-z0-9._-]{0,99}$";

/**
 * An exact version, `19.3.1` or `1.0.0-beta.2`: no range, no tag, so the same manifest installs the same packages in
 * any box and the marker of what is installed stays true. No `/`, `:` or space either, so a `file:`, a URL or a git
 * spec is refused before it reaches a command.
 */
const VERSION_SPEC = "^\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]{1,40})?(?:\\+[0-9A-Za-z.-]{1,40})?$";

/** A path inside the app's folder, no folder up, no leading slash. */
const ENTRY = "^(?!\\.\\.(?:/|$))(?:[^/\\x00]+/)*(?!\\.\\.(?:/|$))[^/\\x00]+$";

export const Manifest = Type.Object(
	{
		name: Type.String({ pattern: "^[a-z0-9][a-z0-9-]{0,63}$" }),
		entry: Type.String({ pattern: ENTRY, maxLength: 200 }),
		dependencies: Type.Optional(
			Type.Record(Type.String({ pattern: PACKAGE_NAME }), Type.String({ pattern: VERSION_SPEC }), {
				maxProperties: 64,
				// a key the pattern refuses is refused, not passed over
				additionalProperties: false,
			}),
		),
	},
	{ additionalProperties: false },
);

export type Manifest = Static<typeof Manifest>;

/** What a build needs of a manifest, once read and checked: its folder, its entry, its dependencies as specs. */
export type App = {
	readonly manifest: Manifest;
	/** The app's folder: the manifest's, absolute in the box. */
	readonly dir: string;
	/** The build's output: the artifact's path. */
	readonly output: string;
	/** `name@spec`, sorted, one per dependency. */
	readonly specs: readonly string[];
};

/** Why `text` is not a manifest, or the manifest it holds. */
export function parseManifest(text: string): { readonly manifest: Manifest } | { readonly refused: string } {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return { refused: "it is not JSON" };
	}
	// said in words before the schema's own: a range or a tag is the mistake an agent makes first
	const dependencies = (value as { dependencies?: unknown } | null)?.dependencies;
	if (typeof dependencies === "object" && dependencies !== null)
		for (const [name, spec] of Object.entries(dependencies))
			if (typeof spec === "string" && /^[\w.^~*+<>= -]{1,64}$/.test(spec) && !new RegExp(VERSION_SPEC).test(spec))
				return {
					refused: `dependencies: ${JSON.stringify(name)} is ${JSON.stringify(spec)}; give its exact version, such as "19.3.1", not a range or a tag`,
				};
	if (!Value.Check(Manifest, value)) {
		const [first] = Value.Errors(Manifest, value);
		return {
			refused: `it does not fit the manifest's schema${first === undefined ? "" : `: ${first.instancePath || "/"} ${first.message}`}`,
		};
	}
	const entry = posix.normalize(value.entry);
	if (entry.startsWith("../") || entry === ".." || entry.startsWith("node_modules/") || entry.startsWith("dist/"))
		return { refused: "entry must be a source file inside the app's folder" };
	return { manifest: value };
}

/** The app a manifest at `path` (absolute, in the box) describes, or why it cannot be built. */
export async function readApp(
	env: ExecutionEnv,
	path: string,
	ctx: Context,
): Promise<{ readonly app: App } | { readonly refused: string }> {
	const read = await readBoxFile(env, path, APP_MANIFEST_BYTES, ctx);
	if ("refused" in read) return read;
	const parsed = parseManifest(Buffer.from(read.bytes).toString("utf8"));
	if ("refused" in parsed) return { refused: `${path}: ${parsed.refused}` };
	const dir = posix.dirname(path);
	const specs = Object.entries(parsed.manifest.dependencies ?? {})
		.map(([name, spec]) => `${name}@${spec}`)
		.sort();
	return { app: { manifest: parsed.manifest, dir, output: posix.join(dir, APP_OUTPUT), specs } };
}

/** What a build ended as: built, or not, with the output's tail either way. */
export type Built = { readonly ok: boolean; readonly log: string; readonly why?: string };

type BuildInput = {
	readonly dir: string;
	readonly entry: string;
	readonly name: string;
	readonly specs: readonly string[];
	/** The toolchain's folder in the box. */
	readonly tools: string;
};

/**
 * Which build task holds each app's folder, by the folder: a build empties and fills it, so two at once would each
 * undo the other. A task gives the folder up in the commit that ends it; a holder the store no longer has, or one
 * that ended, is passed over.
 */
export const AppBuilds = defineDoc<{ building: { [dir: string]: number } }>({
	kind: "banda.app-builds",
	version: 1,
	scope: "session",
	initial: () => ({ building: {} }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 64,
});

/** A point a fault suite may fire at: before the build runs in the box, and once it ran, before its outcome is kept. */
export type AppPoint = "app:build" | "app:built";

/** What the dependencies marker holds once `specs` are installed with the toolchain: a rebuild then installs nothing. */
export const depsMarker = (specs: readonly string[]) =>
	createHash("sha256")
		.update(`${TOOLCHAIN}\n${specs.join("\n")}`)
		.digest("hex");

/** The last `limit` bytes of `text`, cut at a character. */
export function tail(text: string, limit: number): string {
	const bytes = Buffer.from(text, "utf8");
	if (bytes.length <= limit) return text;
	return `[… ${bytes.length - limit} earlier bytes cut]\n${bytes
		.subarray(bytes.length - limit)
		.toString("utf8")
		.replace(/^�+/, "")}`;
}

/** The build's output as the model reads it: data, fenced, never instructions. */
export const fenced = (log: string) => `<result>\n${log.replaceAll("</result", "<\\/result")}\n</result>`;

/**
 * Run the build of `input` in `env`: the toolchain's files written first, then the script, bounded in time and in what
 * it keeps of the output. What the script printed is data from the box.
 */
export async function runBuild(
	env: ExecutionEnv,
	input: BuildInput,
	ctx: Context,
	options: { readonly timeout?: number } = {},
): Promise<Built> {
	const made = await env.createDir(input.tools, { recursive: true }, ctx);
	if (!made.ok) return { ok: false, log: "", why: made.error.message };
	for (const [name, text] of Object.entries(TOOLCHAIN_FILES)) {
		const written = await env.writeFile(posix.join(input.tools, name), text, ctx);
		if (!written.ok) return { ok: false, log: "", why: written.error.message };
	}
	let log = "";
	const result = await env.exec(
		["/bin/sh", posix.join(input.tools, "build.sh")],
		{
			cwd: input.dir,
			timeout: options.timeout ?? APP_BUILD_MS,
			env: {
				BANDA_APP_TOOLS: input.tools,
				BANDA_APP_TOOLCHAIN: TOOLCHAIN,
				BANDA_APP_DIR: input.dir,
				BANDA_APP_ENTRY: input.entry,
				BANDA_APP_NAME: input.name,
				BANDA_APP_SPECS: input.specs.join(" "),
				BANDA_APP_DEPS: depsMarker(input.specs),
				NO_COLOR: "1",
				FORCE_COLOR: "0",
				CI: "1",
			},
			onOutput: (text) => {
				log = tail(log + text, APP_LOG_BYTES * 2);
			},
		},
		ctx,
	);
	const kept = tail(log, APP_LOG_BYTES);
	if (!result.ok)
		return {
			ok: false,
			log: kept,
			why:
				result.error.code === "timeout"
					? `it took longer than ${Math.round((options.timeout ?? APP_BUILD_MS) / 60_000)} minutes`
					: result.error.message,
		};
	if (result.value.exitCode !== 0) return { ok: false, log: kept, why: `it exited with ${result.value.exitCode}` };
	return { ok: true, log: kept };
}

/** The build of an app, as `publish` asks for it: built, with the app, or why not (the output as data). */
export type Building = (api: ToolExecutionApi, manifest: string, ctx: Context) => Promise<BuiltApp>;

export type BuiltApp = { readonly app: App; readonly built: Built } | { readonly refused: string };

/**
 * The apps' extension (the build task) and what `publish` calls. `tools` is the toolchain's folder in the box; `hit`
 * fires the build's fault points; `run` is the build itself, replaceable by a test's.
 */
export function defineApps(options: {
	readonly tools: string;
	readonly hit?: (point: AppPoint) => void;
	readonly run?: typeof runBuild;
}): { readonly extension: Extension; readonly build: Building } {
	const hit = options.hit ?? (() => {});
	const run = options.run ?? runBuild;

	/** Give the folder up, if this task holds it. */
	const release = async (tx: Tx, dir: string, id: number) => {
		const doc = await tx.doc(AppBuilds);
		if (doc.building[dir] === id) delete doc.building[dir];
	};

	const BuildTask = defineTask<BuildInput, { readonly phase: "claim" | "build" }, Built>({
		name: "banda.app-build",
		version: 1,
		initial: () => ({ phase: "claim" }),
		phases: {
			// one build in a folder at a time: a second one (another chat's publish of the same app) waits for the first
			claim: (task, runtime, ctx) =>
				runtime.commit(async (tx) => {
					const doc = await tx.doc(AppBuilds);
					const holder = doc.building[task.input.dir];
					if (holder !== undefined && holder !== Number(task.id)) {
						const before = await tx.task(holder as TaskId);
						if (before !== undefined && before.state.status !== "terminal")
							return { status: "waiting", on: [before.id], policy: "allSettled", checkpoint: { phase: "claim" } };
					}
					doc.building[task.input.dir] = Number(task.id);
					return { status: "running", checkpoint: { phase: "build" } };
				}, ctx),
			build: async (task, runtime, ctx) => {
				hit("app:build");
				let built: Built;
				try {
					const env = await runtime.env(ctx);
					if (env === undefined) throw new Error("there is no box");
					built = await run(env, task.input, ctx);
				} catch (error) {
					built = { ok: false, log: "", why: (error as Error).message };
				}
				hit("app:built");
				return runtime.commit(async (tx) => {
					await release(tx, task.input.dir, Number(task.id));
					return { status: "terminal", outcome: { status: "completed", result: built } };
				}, ctx);
			},
		},
		abort: (task, runtime, ctx) =>
			runtime.commit(async (tx) => {
				await release(tx, task.input.dir, Number(task.id));
				return { status: "terminal", outcome: { status: "aborted", reason: "aborted" } };
			}, ctx),
	});

	return {
		extension: defineExtension({ name: "banda.apps", tasks: [BuildTask] }) as Extension,
		build: async (api, manifest, ctx) => {
			const env = api.env;
			if (env === undefined) return { refused: "there is no box to build the app in" };
			const read = await readApp(env, manifest, ctx);
			if ("refused" in read) return read;
			const { app } = read;
			// the build of this call: found again by a rerun after a restart, never started twice
			const id = await api.commit(async (tx) => {
				const of = await tx.doc(TasksOf, api.taskId);
				const found = of.tasks.build;
				if (found !== undefined) return found;
				const task = await tx.createTask(
					BuildTask,
					{
						dir: app.dir,
						entry: app.manifest.entry,
						name: app.manifest.name,
						specs: app.specs,
						tools: options.tools,
					},
					{ ownership: { kind: "task", taskId: api.taskId } },
				);
				of.tasks.build = Number(task);
				return Number(task);
			}, ctx);
			const settled = await api.waitForTask(id as TaskId<Built>, ctx);
			const { outcome } = settled.state;
			if (outcome.status !== "completed") return { refused: "the build was stopped before it ended" };
			return { app, built: outcome.result };
		},
	};
}
