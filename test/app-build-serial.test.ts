/**
 * Two builds of one app (two chats publish its manifest at once) run one after the other: a build empties and fills
 * the app's folder, so the second waits for the first (`AppBuilds` in src/core/apps.ts). The build is stood in for,
 * so what is measured is how many run at a time.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createRegistry, type Harness, type TaskId } from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import { toolsDir } from "../src/box/app-build.ts";
import { openBox } from "../src/box/box.ts";
import { boxEnv } from "../src/box/tools.ts";
import { AppBuilds, defineApps, type runBuild } from "../src/core/apps.ts";
import { Artifacts, defineArtifacts } from "../src/core/artifacts.ts";
import { BlobStore } from "../src/core/blobs.ts";
import { type Gateway, OWNER } from "../src/core/gateway.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineCore, type TurnResult } from "../src/core/turn.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { FAUX_MODEL } from "./fixtures/models.ts";
import { tempHome } from "./helpers.ts";

it("builds of one app's folder run one at a time, and each call gets its build's outcome", async () => {
	const home = await tempHome();
	const gateway: Gateway = {
		name: "fake",
		strength: "bearer",
		can: { buttons: false, files: false, threads: true },
		start() {},
		async send() {
			return `out-${Math.random()}`;
		},
	};
	const box = openBox(hostBox(home), () => {});
	const blobs = new BlobStore(join(home, "blobs"));
	let running = 0;
	let most = 0;
	let ran = 0;
	const run: typeof runBuild = async (env, input, ctx) => {
		running++;
		most = Math.max(most, running);
		ran++;
		// long enough that a second build, were it let in, would be seen beside this one
		await new Promise((resolve) => setTimeout(resolve, 200));
		const made = await env.createDir(join(input.dir, "dist"), { recursive: true }, ctx);
		if (!made.ok) throw made.error;
		const written = await env.writeFile(join(input.dir, "dist", "index.html"), "<!doctype html>built\n", ctx);
		if (!written.ok) throw written.error;
		running--;
		return { ok: true, log: "" };
	};
	const apps = defineApps({ tools: toolsDir("host", box.attachments), run });
	const core = defineCore({ blobs, gateway: () => gateway, model: () => FAUX_MODEL, building: apps.build });
	let harness: Harness | undefined;
	const library = defineArtifacts({ blobs, harness: () => harness });
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	faux.setResponses(
		Array.from(
			{ length: 20 },
			() => (ctx: { messages: readonly { role: string }[] }) =>
				ctx.messages.at(-1)?.role !== "user"
					? fauxAssistantMessage("done")
					: fauxAssistantMessage([fauxToolCall("publish", { path: "apps/counter/banda-app.json" })], {
							stopReason: "toolUse",
						}),
		) as never,
	);
	const registry = createRegistry();
	registry.install(core.extension);
	registry.install(library.extension);
	registry.install(apps.extension);
	const open = await openStore(home, { models, registry, env: boxEnv(box) });
	harness = open;
	open.resume();
	try {
		const dir = join(box.workspace, "apps", "counter");
		await mkdir(join(dir, "src"), { recursive: true });
		await writeFile(join(dir, "banda-app.json"), JSON.stringify({ name: "counter", entry: "src/main.tsx" }));
		const turns = await Promise.all(
			["a", "b"].map((thread) =>
				core.receive(open, { id: `m-${thread}`, origin: { gateway: "fake", peer: OWNER, thread }, text: "publish" }),
			),
		);
		const chats = new Set<number>();
		for (const got of turns) {
			if (!("turn" in got)) throw new Error(`no Turn: ${JSON.stringify(got)}`);
			chats.add(got.chat);
			await open.waitForTask(got.turn as TaskId<TurnResult>, context);
		}
		expect(chats.size).toBe(2);
		expect(ran).toBe(2);
		expect(most).toBe(1);
		// both calls published: the same bytes, so one version, which each call names
		const [artifact] = Object.values((await open.snapshot(Artifacts, context))?.artifacts ?? {});
		expect(artifact?.kind).toBe("app");
		expect(artifact?.versions).toHaveLength(1);
		expect(Object.keys(artifact?.published ?? {})).toHaveLength(2);
		// the folder is given up once the last build ended
		expect((await open.snapshot(AppBuilds, context))?.building ?? {}).toEqual({});
	} finally {
		await box.close();
		await open.close(context);
	}
}, 60_000);
