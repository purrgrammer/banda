/**
 * A watch on a kind its connection cannot read, with the tools its server lists now, never takes effect: GitHub's
 * hosted server at its default URL lists no `actions_*` tools, so a watch on a workflow run was written, its card asked
 * the owner to allow what could read nothing, and it never read. One rule (`kindReadable`: each required read the kind
 * declares is listed, and the definition says it only reads) decides it at every door that makes or changes a watch's
 * object: the `watch` tool, the owner's follow, allowing a file, new or changed. One that stands already says so on its
 * row, once in its chat, and never as a failure to reach the service.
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
import { accountKey, Connected, type Connection } from "../src/core/connections.ts";
import { agentMainThread, OWNER } from "../src/core/gateway.ts";
import { kindReadable } from "../src/core/object-access.ts";
import type { ObjectKind } from "../src/core/objects.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineCore } from "../src/core/turn.ts";
import { Watches, type WatchReceipt, watchPath, watchText } from "../src/core/watches.ts";
import type { Workspace } from "../src/server/agents.ts";
import { watchTroubleText } from "../src/server/transcript.ts";
import { accept, createWatch, relistUnreadable, watches } from "../src/server/watches.ts";
import { watchTroubleWords } from "../web/src/lib/chat.ts";
import { watchRows } from "../web/src/lib/watches.ts";
import { Faults } from "./fault/faults.ts";
import { failure, GITHUB, watchScenario } from "./fault/watch-scenario.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, FAUX_MODEL } from "./fixtures/models.ts";
import { added, definition, shipping } from "./fixtures/shipped.ts";
import { blobStore, FakeGateway, tempHome } from "./helpers.ts";

const NOW = new Date(2026, 11, 11, 9, 0).getTime();
const HOUR = 60 * 60_000;
const RUN = "https://github.com/acme/banda/actions/runs/9";
const PR = "https://github.com/acme/banda/pull/142";
/** What a door that would make or change one says: no watch is written, followed or allowed. */
const REFUSED = "A workflow run can't be watched through GitHub here; a pull request, issue or repository can.";
/** What one that stands says, on its row, its detail and once in its chat: who, what, and the fix. */
const WHY =
	"GitHub here can't read a workflow run, so this watch reads nothing. Remove it, or follow a pull request, issue " +
	"or repository instead.";
const ask = "Tell me when it finishes.";
const actionsGet = {
	name: "actions_get",
	description: "read",
	inputSchema: { type: "object", properties: { method: { type: "string" }, resource_id: { type: "string" } } },
};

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
	const look = (h: typeof harness, id: string, ctx: typeof context) => core.lookWatch(h, id, ctx);
	/** The refusal a call makes, as `[status, words]`; `"done"` when it was not refused. */
	const refusal = async (run: () => Promise<unknown>) => {
		try {
			await run();
			return "done";
		} catch (error) {
			return [(error as { status?: number }).status, (error as Error).message];
		}
	};
	const close = async () => {
		await harness.close(context);
		await box.close();
	};
	return { box, core, harness, workspace, watchAs, look, refusal, close, old, text };
}

describe("a watch on a kind its connection cannot read", () => {
	// kills: no check in the `watch` tool; a rule that always says yes
	it("is refused by the watch tool in words naming the kinds that can be, and nothing is written", async () => {
		const { box, harness, watchAs, close } = await setUp(await tempHome());
		try {
			const before = Object.keys((await harness.snapshot(Watches, context))?.watches ?? {});
			const result = await watchAs({ object: RUN.replace("/9", "/10"), ask });
			expect(result.isError).toBe(true);
			expect(result.output[0]?.text).toBe(`Not written: ${REFUSED}`);
			expect(result.details?.receipt).toBeUndefined();
			expect(Object.keys((await harness.snapshot(Watches, context))?.watches ?? {})).toEqual(before);
			expect(await readdir(join(box.workspace, "agents/sancho/watches"))).toEqual(["github-workflow-run-old.md"]);
		} finally {
			await close();
		}
	}, 60_000);

	// kills: a rule that always says no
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

	// kills: the owner's follow relying on its first look (it said "it could not be read", 502)
	it("is refused by the owner's follow in the same words, nothing kept", async () => {
		const { harness, workspace, core, look, refusal, close } = await setUp(await tempHome());
		try {
			const before = (await harness.snapshot(Watches, context))?.watches ?? {};
			const said = await refusal(() =>
				createWatch(
					harness,
					workspace,
					core.reconcile,
					look,
					{ agent: "sancho", object: RUN.replace("/9", "/10") },
					NOW,
				),
			);
			expect(said).toEqual([409, REFUSED]);
			expect((await harness.snapshot(Watches, context))?.watches).toEqual(before);
		} finally {
			await close();
		}
	}, 60_000);

	// kills: allowing a change with no check (a change is not looked at first, as a new watch is)
	it("an edit that would make a watch follow one is not allowed: its card says why, and the file in effect stays", async () => {
		const { box, harness, workspace, core, look, refusal, close, old, text } = await setUp(await tempHome());
		try {
			// in effect on a pull request; the box's change would follow the run
			const pr = watchText({ object: PR, account: GITHUB.account, ask });
			await harness.commit(async (tx) => {
				(await tx.doc(Accepted)).files[old] = { sha: shaOf(pr), text: pr, at: NOW };
			}, context);
			await writeFile(join(box.workspace, old), text);
			const view = (await watches(harness, workspace, context)).find((each) => each.path === old);
			expect(view?.change?.kind).toBe("changed");
			// the card's words come from the change waiting, not the file in effect
			expect(view?.unreadable?.refused).toBe(REFUSED);
			const said = await refusal(() => accept(harness, workspace, core.reconcile, look, "old", shaOf(text), NOW));
			expect(said).toEqual([409, REFUSED]);
			expect((await harness.snapshot(Accepted, context))?.files[old]?.text).toBe(pr);
		} finally {
			await close();
		}
	}, 60_000);

	// kills: the row still saying how its looks went (server or app)
	it("one that stands shows why on its row, with the fix, and stays", async () => {
		const { harness, workspace, close, old } = await setUp(await tempHome());
		try {
			const all = await watches(harness, workspace, context);
			const view = all.find((each) => each.path === old);
			expect(view?.unreadable?.why).toBe(WHY);
			expect(view?.state).toBe("failing");
			const [row] = watchRows(all, "sancho", NOW);
			expect(row?.saw).toBe(WHY);
			expect(row?.failing).toBe(true);
			expect((await harness.snapshot(Accepted, context))?.files[old]).toBeDefined();
		} finally {
			await close();
		}
	}, 60_000);

	// kills: Check now relisting for every watch, or never
	it("Check now lists its connection again first, and only for one that reads nothing", async () => {
		const { harness, close } = await setUp(await tempHome());
		try {
			const asked: string[] = [];
			const relist = async (name: string) => {
				asked.push(name);
				// the server came to offer it, with no new version
				await harness.commit(async (tx) => {
					const connected = await tx.doc(Connected);
					const listing = connected.connections.github;
					if (listing !== undefined)
						listing.tools.actions_get = {
							generation: ++connected.versions,
							description: actionsGet.description,
							schema: actionsGet.inputSchema as JsonObject,
						};
				}, context);
			};
			expect(await relistUnreadable(harness, "old", relist)).toBe(true);
			expect(asked).toEqual(["github"]);
			// readable now: a second Check now asks for nothing more
			expect(await relistUnreadable(harness, "old", relist)).toBe(false);
			expect(asked).toEqual(["github"]);
		} finally {
			await close();
		}
	}, 60_000);
});

describe("its looks", () => {
	// kills: an unreadable watch going through the service-failure path (a run of failures, "can't reach", a line an hour)
	it("are a known state: one line in its chat, never a failure to reach, until a listing that can read ends it", async () => {
		const states: { failed?: string; unreadable?: string }[] = [];
		const summary = await watchScenario(await tempHome(), new Faults(), {
			tasks: false,
			object: RUN,
			answer: () => failure("never read"),
			clicks: [undefined, undefined, undefined, undefined],
			at: (step) => NOW + step * HOUR,
			act: async (step, { harness, core }) => {
				if (step === 4)
					await harness.commit(async (tx) => {
						const connected = await tx.doc(Connected);
						const listing = connected.connections.github;
						if (listing !== undefined)
							listing.tools.actions_get = {
								generation: ++connected.versions,
								description: actionsGet.description,
								schema: actionsGet.inputSchema as JsonObject,
							};
					}, context);
				await core.lookWatch(harness, "banda-142");
				const record = (await harness.snapshot(Watches, context))?.watches["banda-142"];
				states.push({
					...(record?.failed === undefined ? {} : { failed: record.failed.why }),
					...(record?.unreadable === undefined ? {} : { unreadable: record.unreadable.why }),
				});
			},
		});
		// the scenario's GitHub lists the pull request and issue reads alone
		const why =
			"GitHub here can't read a workflow run, so this watch reads nothing. Remove it, or follow a pull request or " +
			"issue instead.";
		expect(states.slice(0, 3)).toEqual([{ unreadable: why }, { unreadable: why }, { unreadable: why }]);
		// listed now: it reads (the service, here, answers nothing), and it is no longer unreadable
		expect(states[3]?.unreadable).toBeUndefined();
		expect(summary.troubles).toEqual([
			{
				watch: "banda-142",
				name: "banda-142",
				service: "GitHub",
				why,
				since: NOW + HOUR,
				at: NOW + HOUR,
				unreadable: true,
			},
		]);
		expect(summary.unread).toBe(1);
		expect(summary.models).toBe(0);
		const [line] = summary.troubles;
		if (line === undefined) throw new Error("no line");
		expect(watchTroubleText(line)).toBe(`banda-142: ${why}`);
		expect(watchTroubleWords(line)).toBe(`banda-142 · ${why}`);
	}, 120_000);
});

describe("the one rule", () => {
	const kind = {
		card: "check-run",
		name: "{run}",
		urls: [],
		ids: [],
		reads: { run: { tool: "actions_get", args: { method: "get_workflow_run" } } },
		fields: {},
	} as unknown as ObjectKind;
	const connection = (reads: string[], readsWhen?: Connection["readsWhen"]) =>
		({
			name: "github",
			service: "GitHub",
			version: "v",
			reads,
			floors: {},
			...(readsWhen ? { readsWhen } : {}),
		}) as unknown as Connection & {
			version: string;
		};
	const listing = { version: "v", tools: { actions_get: {} } };

	// kills: a rule that asks only whether the tool is listed (what the look's own check also asks: only reads run)
	it("needs each required read listed and said to only read, as a look needs it", () => {
		expect(kindReadable(connection(["actions_get"]), listing, kind)).toBe(true);
		// listed, but the definition does not say it reads: a look would never make it
		expect(kindReadable(connection([]), listing, kind)).toBe(false);
		// a read for some arguments only, which the kind's arguments are
		expect(
			kindReadable(connection([], { actions_get: [{ arg: "method", value: "get_workflow_run" }] }), listing, kind),
		).toBe(true);
		expect(kindReadable(connection(["actions_get"]), { version: "v", tools: {} }, kind)).toBe(false);
		// listed for another version, or never: not connected yet, which is not this
		expect(kindReadable(connection(["actions_get"]), { version: "w", tools: {} }, kind)).toBeUndefined();
		expect(kindReadable(connection(["actions_get"]), undefined, kind)).toBeUndefined();
	});
});
