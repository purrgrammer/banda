/**
 * The kill switch (`BANDA_WEBMCP=0`) turns a page's own tools off without breaking the band: the browser's two page
 * tools are not registered, yet an agent file that lists them (as every new agent's file from the app does) is saved,
 * edited and archived as ever, through the daemon's own `save` and the names it validates against (`knownTools`, as
 * the daemon's workspace gives them). The agent simply does not get them.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRegistry, defineExtension } from "@earendil-works/pi-durable";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { type Box, openBox } from "../src/box/box.ts";
import { webmcpEnabled } from "../src/box/browser-start.ts";
import { browserTools, knownTools, PAGE_TOOLS } from "../src/box/browser-tools.ts";
import { boxEnv, boxTools } from "../src/box/tools.ts";
import { webFetchTool } from "../src/box/web-fetch.ts";
import { Accepted, agentPath, LEAD, LEAD_TEXT, parseAgent } from "../src/core/agents.ts";
import { defaultAvatarFace } from "../src/core/avatar-face.ts";
import { memoryExtension } from "../src/core/memory.ts";
import { context, openStore } from "../src/core/store.ts";
import { isMessageTool } from "../src/core/toolsets.ts";
import { defineCore } from "../src/core/turn.ts";
import { webSearchTool } from "../src/core/web-search.ts";
import { save, type Workspace } from "../src/server/agents.ts";
import { agentFile, edited } from "../web/src/app/edit-file.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { blobStore, echoModels, FAUX_MODEL, FakeGateway, tempHome } from "./helpers.ts";

const boxes: Box[] = [];
const was = process.env.BANDA_WEBMCP;
afterEach(() => {
	if (was === undefined) delete process.env.BANDA_WEBMCP;
	else process.env.BANDA_WEBMCP = was;
});
afterAll(() => {
	for (const box of boxes) box.close();
});

const unused = () => {
	throw new Error("not called here");
};

describe("the page's tools turned off (BANDA_WEBMCP=0)", () => {
	it("takes 0, off, false and no as off, anything else as on", () => {
		for (const off of ["0", "off", "OFF", "false", "no", " 0 "])
			expect(webmcpEnabled({ BANDA_WEBMCP: off })).toBe(false);
		for (const on of [undefined, "", "1", "on", "true"]) expect(webmcpEnabled({ BANDA_WEBMCP: on })).toBe(true);
	});

	it("still saves, edits and archives an agent whose file lists them; the agent does not get them", async () => {
		process.env.BANDA_WEBMCP = "0";
		const home = await tempHome();
		const box = openBox(hostBox(home), () => {});
		boxes.push(box);
		const core = defineCore({ blobs: blobStore(), gateway: () => new FakeGateway(), model: () => FAUX_MODEL });
		const registry = createRegistry();
		registry.install(core.extension);
		registry.install(boxTools({ box }));
		registry.install(defineExtension({ name: "web", tools: [webFetchTool(), webSearchTool()] }));
		registry.install(memoryExtension({} as never));
		// as the daemon installs the browser's tools: the page's only when they are on
		registry.install(
			defineExtension({
				name: "banda.browser",
				tools: browserTools({
					browser: unused,
					effect: core.effect,
					ask: unused,
					keep: unused,
					giveBack: unused,
					pageTools: webmcpEnabled(),
				}),
			}),
		);
		const installed = registry
			.snapshot()
			.tools()
			.map(({ tool }) => tool.name);
		for (const name of PAGE_TOOLS) expect(installed).not.toContain(name);
		const harness = await openStore(home, { models: echoModels().models, registry, env: boxEnv(box) });
		harness.resume();
		// the daemon's workspace names, exactly as daemon.ts gives them
		const workspace: Workspace = {
			env: () => box.env(),
			root: box.workspace,
			tools: () => knownTools(installed.filter((name) => !isMessageTool(name))),
			known: () => true,
		};
		await mkdir(join(box.workspace, "agents"), { recursive: true });
		await writeFile(join(box.workspace, "agents", `${LEAD}.md`), LEAD_TEXT);
		const write = async (text: string) => {
			const base = await harness.commit(
				async (tx) => (await tx.doc(Accepted)).files[agentPath("mara")]?.sha ?? null,
				context,
			);
			await save(harness, workspace, "mara", text, base, core.agentChanged);
		};
		// the app's new-agent file names every browser tool, the page's included
		const made = agentFile({ face: defaultAvatarFace(), name: "Mara" }, "Plans trips: trains and flights.");
		for (const name of PAGE_TOOLS) expect(made).toContain(name);
		// without knownTools, the daemon's validator refused it
		expect(parseAgent("mara", made, { tools: installed })).toHaveProperty("errors");
		await write(made);
		await write(edited(made, { name: "Mara Lu" }));
		await write(made.replace("---\n", "---\nstate: archived\n"));
		const accepted = await harness.snapshot(Accepted, context);
		expect(accepted?.files[agentPath("mara")]?.text).toContain("state: archived");
		await harness.close(context);
	});
});
