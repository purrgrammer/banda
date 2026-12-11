/**
 * A watch on a kind its connection cannot read, with the tools its server lists now, is refused when it is written,
 * in words: GitHub's hosted server at its default URL lists no `actions_*` tools, so a watch on a workflow run was
 * written, its card asked the owner to allow what could read nothing, and it never read. What a kind needs is its own
 * required reads, as the connection's definition declares them. One written before this still shows, with that reason.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	createRegistry,
	type JsonObject,
	type ToolExecutionApi,
	type ToolRegistration,
} from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { openBox } from "../src/box/box.ts";
import { Accepted, ChatAgent, shaOf } from "../src/core/agents.ts";
import { accountKey, Connected } from "../src/core/connections.ts";
import { agentMainThread, OWNER } from "../src/core/gateway.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineCore } from "../src/core/turn.ts";
import { Watches, type WatchReceipt, watchPath, watchText } from "../src/core/watches.ts";
import type { Workspace } from "../src/server/agents.ts";
import { watches } from "../src/server/watches.ts";
import { watchRows } from "../web/src/lib/watches.ts";
import { GITHUB } from "./fault/watch-scenario.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, FAUX_MODEL } from "./fixtures/models.ts";
import { added, definition, shipping } from "./fixtures/shipped.ts";
import { blobStore, FakeGateway, tempHome } from "./helpers.ts";

const NOW = new Date(2026, 11, 11, 9, 0).getTime();
const RUN = "https://github.com/acme/banda/actions/runs/9";
const PR = "https://github.com/acme/banda/pull/142";
const REFUSED =
	"GitHub's connection here can't read workflow runs, so this can't be watched. Pull requests, issues and " +
	"repositories can be.";
const ask = "Tell me when it finishes.";

/** GitHub listing the pull request, issue and repository reads, and no `actions_*`; a run watch already in effect. */
async function setUp(home: string) {
	const box = openBox(hostBox(home), () => {});
	const core = defineCore({
		blobs: blobStore(),
		gateway: () => new FakeGateway(),
		model: () => FAUX_MODEL,
		now: () => NOW,
		workspace: () => box.workspace,
		read: async () => ({ failed: "never read here" }),
	});
	const registry = createRegistry();
	registry.install(core.extension);
	const harness = await openStore(home, { models: echoModels().models, registry });
	const workspace: Workspace = { env: () => box.env(), root: box.workspace, tools: () => [], known: () => true };
	const github = definition("github", GITHUB.file);
	shipping(github);
	const tools = [
		...GITHUB.tools,
		{ name: "list_pull_requests", description: "read", inputSchema: { type: "object", properties: {} } },
	];
	const old = watchPath({ agent: "sancho", name: "github-workflow-run-old" });
	const text = watchText({ object: RUN, account: GITHUB.account, ask });
	await harness.commit(async (tx) => {
		await added(tx, "github", NOW);
		const connected = await tx.doc(Connected);
		connected.connections.github = {
			version: github.version,
			at: NOW,
			tools: Object.fromEntries(
				tools.map((tool) => [
					tool.name,
					{ generation: ++connected.versions, description: tool.description, schema: tool.inputSchema as JsonObject },
				]),
			),
		};
		connected.accounts.github = { [accountKey(GITHUB.account)]: { id: GITHUB.account, at: NOW } };
		connected.on.sancho = { github: [accountKey(GITHUB.account)] };
		// written and allowed before banda refused it: it reads nothing, and is not deleted
		(await tx.doc(Accepted)).files[old] = { sha: shaOf(text), text, at: NOW };
		(await tx.doc(Watches)).watches.old = { path: old, agent: "sancho", since: NOW };
	}, context);
	// its file is in the box, as allowed
	await mkdir(join(box.workspace, "agents/sancho/watches"), { recursive: true });
	await writeFile(join(box.workspace, old), text);
	const watchAs = async (args: JsonObject) => {
		const got = await core.receive(harness, {
			id: randomUUID(),
			origin: { gateway: "web", peer: OWNER, thread: agentMainThread("sancho") },
			text: "keep an eye on it",
		});
		if (!("chat" in got)) throw new Error("no chat");
		expect((await harness.snapshot(ChatAgent, got.chat as never, context))?.agent?.id).toBe("sancho");
		const tool = (core.extension.tools as readonly ToolRegistration[]).find((one) => one.name === "watch");
		const api = { conversationId: got.chat, commit: harness.commit.bind(harness), env: box.env() };
		return (await tool?.execute(args, api as unknown as ToolExecutionApi, context)) as {
			details?: { receipt?: WatchReceipt };
			isError?: true;
			output: { text: string }[];
		};
	};
	const close = async () => {
		await harness.close(context);
		await box.close();
	};
	return { box, harness, workspace, watchAs, close, old };
}

describe("a watch on a kind its connection cannot read", () => {
	it("is refused when written, in words saying which kinds can be, and nothing is written", async () => {
		const { box, harness, watchAs, close } = await setUp(await tempHome());
		try {
			const before = Object.keys((await harness.snapshot(Watches, context))?.watches ?? {});
			const result = await watchAs({ object: RUN, ask });
			expect(result.isError).toBe(true);
			expect(result.output[0]?.text).toBe(`Not written: ${REFUSED}`);
			expect(result.details?.receipt).toBeUndefined();
			expect(Object.keys((await harness.snapshot(Watches, context))?.watches ?? {})).toEqual(before);
			expect(await readdir(join(box.workspace, "agents/sancho/watches"))).toEqual(["github-workflow-run-old.md"]);
		} finally {
			await close();
		}
	}, 60_000);

	it("a pull request, which it can read, is written for the owner to allow", async () => {
		const { harness, workspace, watchAs, close } = await setUp(await tempHome());
		try {
			const result = await watchAs({ object: PR, ask });
			expect(result.isError).toBeUndefined();
			expect(result.details?.receipt).toMatchObject({ kind: "watch", change: "added" });
			const view = (await watches(harness, workspace, context)).find((each) => each.id === result.details?.receipt?.id);
			expect(view?.state).toBe("allow");
			expect(view?.unreadable).toBeUndefined();
		} finally {
			await close();
		}
	}, 60_000);

	it("one written before shows that reason in the list, not how its looks went, and stays", async () => {
		const { harness, workspace, close, old } = await setUp(await tempHome());
		try {
			const all = await watches(harness, workspace, context);
			const view = all.find((each) => each.path === old);
			expect(view?.unreadable).toBe(REFUSED);
			expect(view?.state).toBe("failing");
			const [row] = watchRows(all, "sancho", NOW);
			expect(row?.saw).toBe(REFUSED);
			expect(row?.failing).toBe(true);
			expect((await harness.snapshot(Accepted, context))?.files[old]).toBeDefined();
		} finally {
			await close();
		}
	}, 60_000);
});
