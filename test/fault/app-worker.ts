/**
 * The process the app fault suite kills: the companion publishes `apps/counter/banda-app.json` from a box on this
 * machine, whose build is stood in for (it writes the output file and says so), so a kill lands on the task and the
 * publish around it, not on vite. The build passes `app:build` and `app:built`, blobs `artifact:blob`, commits and the
 * model their own points. It waits for the turn to end and prints what the store, the blobs and the box hold as its
 * last line.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createRegistry, type Harness, type TaskId } from "@earendil-works/pi-durable";
import { toolsDir } from "../../src/box/app-build.ts";
import { openBox } from "../../src/box/box.ts";
import { boxEnv } from "../../src/box/tools.ts";
import { defineApps, type runBuild } from "../../src/core/apps.ts";
import { Artifacts, defineArtifacts } from "../../src/core/artifacts.ts";
import { BlobStore } from "../../src/core/blobs.ts";
import { type Gateway, OWNER } from "../../src/core/gateway.ts";
import { status } from "../../src/core/status.ts";
import { context, openStore } from "../../src/core/store.ts";
import { defineCore, type TurnResult } from "../../src/core/turn.ts";
import { revive } from "../../src/core/wait.ts";
import { hostBox } from "../fixtures/host-box.ts";
import { FAUX_MODEL } from "../fixtures/models.ts";
import { type Fault, Faults } from "./faults.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);

const BUILT = "<!doctype html><title>counter</title><script type=\"module\">document.title = 'built'</script>\n";

class FaultyBlobs extends BlobStore {
	override put(bytes: Uint8Array): Promise<string> {
		faults.hit("artifact:blob");
		return super.put(bytes);
	}
}

const gateway: Gateway = {
	name: "fake",
	strength: "bearer",
	can: { buttons: false, files: false, threads: true },
	start() {},
	async send() {
		return `out-${process.pid}-${Math.random()}`;
	},
};
const box = openBox(hostBox(home), () => {});
const blobs = new FaultyBlobs(join(home, "blobs"));
/** The build, stood in for: the output file written as vite would leave it. */
const run: typeof runBuild = async (env, input, ctx) => {
	const made = await env.createDir(join(input.dir, "dist"), { recursive: true }, ctx);
	if (!made.ok) throw made.error;
	const written = await env.writeFile(join(input.dir, "dist", "index.html"), BUILT, ctx);
	if (!written.ok) throw written.error;
	return { ok: true, log: "built\n" };
};
const apps = defineApps({ tools: toolsDir("host", box.attachments), hit: (point) => faults.hit(point), run });
const core = defineCore({ blobs, gateway: () => gateway, model: () => FAUX_MODEL, building: apps.build });
let harness: Harness | undefined;
const library = defineArtifacts({ blobs, harness: () => harness });

const faux = fauxProvider();
const models = createModels();
models.setProvider(faux.provider);
faux.setResponses(
	Array.from({ length: 1000 }, () => (ctx: { messages: readonly { role: string }[] }) => {
		faults.hit("model");
		if (ctx.messages.at(-1)?.role !== "user") return fauxAssistantMessage("done");
		return fauxAssistantMessage(
			[fauxToolCall("publish", { path: "apps/counter/banda-app.json", title: "Counter" }, { id: "published" })],
			{ stopReason: "toolUse" },
		);
	}) as never,
);

const registry = createRegistry();
registry.install(core.extension);
registry.install(library.extension);
registry.install(apps.extension);
const open = await openStore(home, {
	models,
	registry,
	env: boxEnv(box),
	wrapStorage: (storage) => faults.storage(storage),
});
harness = open;
await revive(open);
open.resume();

const dir = join(box.workspace, "apps", "counter");
await mkdir(join(dir, "src"), { recursive: true });
const manifest = join(dir, "banda-app.json");
if (!existsSync(manifest)) {
	await writeFile(manifest, JSON.stringify({ name: "counter", entry: "src/main.tsx" }));
	await writeFile(join(dir, "src", "main.tsx"), "document.body.textContent = 'hi'\n");
}

// the companion publishes; a redelivery after a restart finds its Turn
const got = await core.receive(open, { id: "m0", origin: { gateway: "fake", peer: OWNER }, text: "publish the app" });
if (!("turn" in got)) throw new Error(`no Turn: ${JSON.stringify(got)}`);
await open.waitForTask(got.turn as TaskId<TurnResult>, context);

const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const output = join(dir, "dist", "index.html");
const artifacts = Object.values((await open.snapshot(Artifacts, context))?.artifacts ?? {});
const { tasks } = await open.inspect(context);
const { parked } = await status(open);
console.log(
	JSON.stringify({
		artifacts: artifacts.map((artifact) => ({
			kind: artifact.kind,
			path: artifact.path,
			versions: artifact.versions.map(({ n, by, sha }) => ({ n, by, sha })),
		})),
		blobs: artifacts.flatMap((artifact) =>
			artifact.versions.map((version) => {
				try {
					return sha(readFileSync(blobs.path(version.sha)));
				} catch {
					return "missing";
				}
			}),
		),
		box: existsSync(output) ? sha(readFileSync(output)) : "missing",
		built: sha(BUILT),
		// a build task still open: none may outlive the turn
		open: tasks.filter((task) => task.record.kind === "banda.app-build" && task.record.state.status !== "terminal")
			.length,
		parked,
		commits: faults.hits("commit:after"),
		models: faults.hits("model"),
		puts: faults.hits("artifact:blob"),
		ran: faults.hits("app:build"),
	}),
);
await box.close();
await open.close(context);
