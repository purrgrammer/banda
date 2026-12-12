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
import { ActivityLog } from "../src/core/activity.ts";
import { Accepted, ChatAgent, shaOf } from "../src/core/agents.ts";
import { accountKey, Connected, type Connection } from "../src/core/connections.ts";
import { agentMainThread, OWNER } from "../src/core/gateway.ts";
import { kindReadable } from "../src/core/object-access.ts";
import type { ObjectKind } from "../src/core/objects.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineCore, Routes } from "../src/core/turn.ts";
import {
	cannotRead,
	TROUBLE,
	Watches,
	type WatchReceipt,
	type WatchTroubleData,
	watchPath,
	watchText,
} from "../src/core/watches.ts";
import type { Workspace } from "../src/server/agents.ts";
import { BadRequest } from "../src/server/http.ts";
import { watchTroubleText } from "../src/server/transcript.ts";
import { accept, checkNow, createWatch, relistUnreadable, watches } from "../src/server/watches.ts";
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
const REFUSED =
	"GitHub, as you connected it, can't read a workflow run. Follow a pull request, issue or repository instead.";
/** What one that stands says, on its row, its detail and once in its chat: who, what, and the fix. */
const WHY =
	"GitHub, as you connected it, can't read a workflow run. Stop this watch, or follow a pull request, issue or " +
	"repository instead.";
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
	/** The trouble lines its chats drew, oldest first. */
	const troubles = async () => {
		const routes: Record<string, { chat: number }> = (await harness.snapshot(Routes, context))?.routes ?? {};
		const lines: WatchTroubleData[] = [];
		for (const { chat } of Object.values(routes)) {
			const page = await (await harness.conversation(chat as never, context))?.entries(
				{ order: "ascending" },
				1000,
				undefined,
				context,
			);
			for (const entry of page?.items ?? [])
				if (entry.kind === TROUBLE) lines.push(entry.data as unknown as WatchTroubleData);
		}
		return lines;
	};
	/** Sancho's chat, made by a message of the owner's. */
	const openChat = () =>
		core.receive(harness, {
			id: randomUUID(),
			origin: { gateway: "web", peer: OWNER, thread: agentMainThread("sancho") },
			text: "hello",
		});
	return { box, core, harness, workspace, watchAs, look, refusal, close, troubles, openChat, old, text };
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
			const all = await watches(harness, workspace, context);
			const view = all.find((each) => each.path === old);
			expect(view?.change?.kind).toBe("changed");
			// the refusal is the change's, said before any answer; the watch in effect reads a pull request, and its row
			// goes on saying how its looks went
			expect(view?.change).toMatchObject({ unreadable: REFUSED });
			expect(view?.unreadable).toBeUndefined();
			expect(view?.state).not.toBe("failing");
			const [row] = watchRows(all, "sancho", NOW);
			expect(row).toMatchObject({ waiting: "change", unreadable: REFUSED, failing: false });
			expect(row?.saw).toBeUndefined();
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
			expect(view?.unreadable).toBe(WHY);
			expect(view?.state).toBe("failing");
			const [row] = watchRows(all, "sancho", NOW);
			expect(row?.saw).toBe(WHY);
			// said whole on its row, which names no look to wait for
			expect(row?.unreadable).toBe(WHY);
			expect(row?.failing).toBe(true);
			expect((await harness.snapshot(Accepted, context))?.files[old]).toBeDefined();
		} finally {
			await close();
		}
	}, 60_000);

	// kills: the row judging the file in effect by the change waiting (either way round), and a row that still names
	// its next look
	it("its row judges the file in effect, and a change waiting that it could read is not refused", async () => {
		const { box, harness, workspace, look, close, old } = await setUp(await tempHome());
		try {
			// in effect on the run, looked at once; the box's change would follow a pull request
			await look(harness, "old", context);
			await writeFile(join(box.workspace, old), watchText({ object: PR, account: GITHUB.account, ask }));
			const all = await watches(harness, workspace, context);
			const view = all.find((each) => each.path === old);
			expect(view?.change?.kind).toBe("changed");
			expect(view?.unreadable).toBe(WHY);
			expect(view?.change).not.toHaveProperty("unreadable");
			expect(watchRows(all, "sancho", NOW)[0]).not.toHaveProperty("unreadable");
			// with no change waiting, its row has a next look in the store and names none
			await writeFile(join(box.workspace, old), watchText({ object: RUN, account: GITHUB.account, ask }));
			const [row] = watchRows(await watches(harness, workspace, context), "sancho", NOW);
			expect((await harness.snapshot(Watches, context))?.watches.old?.next).toBeGreaterThan(NOW);
			expect(row).not.toHaveProperty("next");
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
			expect(await relistUnreadable(harness, "old", "k1", relist)).toBe(true);
			expect(asked).toEqual(["github"]);
			// readable now: a second Check now asks for nothing more
			expect(await relistUnreadable(harness, "old", "k2", relist)).toBe(false);
			expect(asked).toEqual(["github"]);
		} finally {
			await close();
		}
	}, 60_000);

	// kills: relisting before the click is known to be new; an unreadable look that does not take the click
	it("Check now pressed again with the same click lists nothing more", async () => {
		const { harness, core, close } = await setUp(await tempHome());
		try {
			const asked: string[] = [];
			// as the route presses it: the relist inside the click's check
			const press = (key: string) =>
				checkNow(
					async (watch, click) => {
						await relistUnreadable(harness, watch, click, async (name) => void asked.push(name));
						return core.checkWatch(harness, watch, click);
					},
					"old",
					key,
				);
			expect(await press("k1")).toEqual({ outcome: "failed", why: WHY });
			for (let again = 0; again < 3; again++) expect(await press("k1")).toEqual({ outcome: "already" });
			expect(asked).toEqual(["github"]);
			// a new click is a new look, which lists again
			await press("k2");
			expect(asked).toEqual(["github", "github"]);
			// a key that names no click is refused before anything is listed
			await expect(press("not a key")).rejects.toThrow("key names the click");
			expect(asked).toHaveLength(2);
		} finally {
			await close();
		}
	}, 60_000);

	// kills: a listing that failed swallowed, so the look goes on to say "can't read"
	it("a listing that fails at Check now says the connection's problem, and nothing looks", async () => {
		const { harness, core, close } = await setUp(await tempHome());
		try {
			const press = checkNow(
				async (watch, click) => {
					await relistUnreadable(harness, watch, click, async () => {
						throw new BadRequest("GitHub didn't list its tools. It did not answer.", 502);
					});
					return core.checkWatch(harness, watch, click);
				},
				"old",
				"k1",
			);
			await expect(press).rejects.toThrow("GitHub didn't list its tools. It did not answer.");
			expect((await harness.snapshot(Watches, context))?.watches.old?.looked).toBeUndefined();
		} finally {
			await close();
		}
	}, 60_000);

	// kills: the line naming it by its id, which only the store knows it by; the line with no activity to tell the app
	it("one that never resolved is named in its chat's one line as on its row, never by its id", async () => {
		const { harness, workspace, look, openChat, troubles, close } = await setUp(await tempHome());
		try {
			const got = await openChat();
			await look(harness, "old", context);
			// its record names nothing it follows: no look ever resolved it
			expect((await harness.snapshot(Watches, context))?.watches.old?.name).toBeUndefined();
			const [line] = await troubles();
			// before any look resolved it, what it follows is its file's link, on its row and in the line alike
			expect(line).toMatchObject({ watch: "old", name: RUN, why: WHY, unreadable: true });
			if (line === undefined) throw new Error("no line");
			expect(watchTroubleWords(line)).toBe(`${RUN} · ${WHY}`);
			const all = await watches(harness, workspace, context);
			expect(watchRows(all, "sancho", NOW)[0]?.name).toBe(line.name);
			// the app learns of the line through the activity, which names its chat
			const told = (await harness.snapshot(ActivityLog, context))?.events.filter((event) => event.watch === "old");
			expect(told).toEqual([{ at: NOW, watch: "old", what: WHY, chat: "chat" in got ? got.chat : undefined }]);
		} finally {
			await close();
		}
	}, 60_000);

	// kills: an ended watch judged unreadable on its row; Check now listing its connection again for one
	it("one that ended says how it ended, and Check now lists nothing for it", async () => {
		const { harness, workspace, close, old } = await setUp(await tempHome());
		try {
			await harness.commit(async (tx) => {
				const record = (await tx.doc(Watches)).watches.old;
				if (record !== undefined) record.done = { at: NOW, why: "you signed out of GitHub", authority: true };
			}, context);
			const all = await watches(harness, workspace, context);
			const view = all.find((each) => each.path === old);
			expect(view?.unreadable).toBeUndefined();
			expect(view?.state).not.toBe("failing");
			expect(watchRows(all, "sancho", NOW)[0]).not.toHaveProperty("unreadable");
			const asked: string[] = [];
			expect(await relistUnreadable(harness, "old", "k1", async (name) => void asked.push(name))).toBe(false);
			expect(asked).toEqual([]);
		} finally {
			await close();
		}
	}, 60_000);

	// kills: a listing of no tools judged on, which refused every kind and told a good watch to stop; a look that says
	// GitHub is not connected, which it is; Check now listing nothing again for it
	it("a listing of no tools decides nothing: no door refuses on it, and the look says GitHub didn't list its tools", async () => {
		const { harness, workspace, core, watchAs, look, refusal, openChat, troubles, close, old } = await setUp(
			await tempHome(),
		);
		const NONE = "GitHub didn't list its tools. banda asks it again on its own; try again in a few minutes.";
		try {
			await openChat();
			await harness.commit(async (tx) => {
				const listing = (await tx.doc(Connected)).connections.github;
				if (listing !== undefined) listing.tools = {};
			}, context);
			// the owner's follow goes on to its first look, which says what holds the read back; nothing is kept
			const follow = () => createWatch(harness, workspace, core.reconcile, look, { agent: "sancho", object: PR }, NOW);
			expect(await refusal(follow)).toEqual([502, `it could not be read: ${NONE}`]);
			// the watch tool writes it, and allowing it goes on to the same first look: no watch
			const asked = await watchAs({ object: PR, ask });
			expect(asked.isError).toBeUndefined();
			const id = asked.details?.receipt?.id ?? "";
			const proposed = (await watches(harness, workspace, context)).find((each) => each.id === id);
			expect(proposed?.change).not.toHaveProperty("unreadable");
			const sha = proposed?.change?.kind === "added" ? (proposed.change.sha ?? "") : "";
			expect(await refusal(() => accept(harness, workspace, core.reconcile, look, id, sha, NOW))).toEqual([
				502,
				`it could not be read: ${NONE}`,
			]);
			// one that stands is not told to stop, on its row or in its chat: its look could not be made, and says why
			expect(
				(await watches(harness, workspace, context)).find((each) => each.path === old)?.unreadable,
			).toBeUndefined();
			expect(await look(harness, "old", context)).toEqual({ outcome: "failed", why: NONE });
			const record = (await harness.snapshot(Watches, context))?.watches.old;
			expect(record?.unreadable).toBeUndefined();
			expect(record?.failed?.why).toBe(NONE);
			expect(await troubles()).toEqual([]);
			// Check now lists GitHub again first, once for the click
			const listedAgain: string[] = [];
			expect(await relistUnreadable(harness, "old", "k1", async (name) => void listedAgain.push(name))).toBe(true);
			expect(listedAgain).toEqual(["github"]);
		} finally {
			await close();
		}
	}, 60_000);

	// kills: a look that could not be made leaving the click untaken, so each press of it lists GitHub again
	it("Check now on a listing of no tools lists GitHub once for each click, however often it is pressed", async () => {
		const { harness, core, close } = await setUp(await tempHome());
		const NONE = "GitHub didn't list its tools. banda asks it again on its own; try again in a few minutes.";
		try {
			await harness.commit(async (tx) => {
				const listing = (await tx.doc(Connected)).connections.github;
				if (listing !== undefined) listing.tools = {};
			}, context);
			const asked: string[] = [];
			const press = (key: string) =>
				checkNow(
					async (watch, click) => {
						await relistUnreadable(harness, watch, click, async (name) => void asked.push(name));
						return core.checkWatch(harness, watch, click);
					},
					"old",
					key,
				);
			expect(await press("k1")).toEqual({ outcome: "failed", why: NONE });
			for (let again = 0; again < 2; again++) expect(await press("k1")).toEqual({ outcome: "already" });
			expect(asked).toEqual(["github"]);
			await press("k2");
			expect(asked).toEqual(["github", "github"]);
		} finally {
			await close();
		}
	}, 60_000);

	// kills: a listing due to be listed again judged on (the reviewer's R1): one carried over from an earlier build
	// told a watch the new build may read to stop
	it("a listing due to be listed again decides nothing: a standing watch is not told to stop", async () => {
		const { harness, workspace, look, openChat, troubles, close, old } = await setUp(await tempHome());
		try {
			await openChat();
			await harness.commit(async (tx) => {
				const listing = (await tx.doc(Connected)).connections.github;
				if (listing !== undefined) listing.due = true;
			}, context);
			expect(await look(harness, "old", context)).not.toEqual({ outcome: "failed", why: WHY });
			expect((await harness.snapshot(Watches, context))?.watches.old?.unreadable).toBeUndefined();
			expect(await troubles()).toEqual([]);
			expect(
				(await watches(harness, workspace, context)).find((each) => each.path === old)?.unreadable,
			).toBeUndefined();
		} finally {
			await close();
		}
	}, 60_000);

	// kills: a look saying GitHub listed no tools when it is not connected at all, whether or not the listing it holds
	// (for another version) is empty
	it("a listing of another version says the connection is not connected, never that it listed no tools", async () => {
		const { harness, look, close } = await setUp(await tempHome());
		const NOT = "GitHub is not connected for Sancho";
		try {
			for (const empty of [false, true]) {
				await harness.commit(async (tx) => {
					const listing = (await tx.doc(Connected)).connections.github;
					if (listing === undefined) return;
					listing.version = "an older one";
					if (empty) listing.tools = {};
				}, context);
				const looked = await look(harness, "old", context);
				expect(looked).toMatchObject({ outcome: "failed" });
				expect("why" in looked ? looked.why : "").toMatch(new RegExp(`^${NOT}`));
			}
		} finally {
			await close();
		}
	}, 60_000);

	// kills: the "can't reach" line naming a watch no look resolved by its id, not as its row names it
	it("one no look resolved, failing an hour, is named in its chat's line by its file's link", async () => {
		const { harness, look, openChat, troubles, close } = await setUp(await tempHome());
		try {
			await openChat();
			await harness.commit(async (tx) => {
				const connected = await tx.doc(Connected);
				const listing = connected.connections.github;
				if (listing !== undefined) listing.tools = {};
				const record = (await tx.doc(Watches)).watches.old;
				if (record !== undefined) record.failed = { at: NOW - HOUR, why: "it did not answer", since: NOW - HOUR };
			}, context);
			await look(harness, "old", context);
			const [line] = await troubles();
			expect(line).toMatchObject({ watch: "old", name: RUN });
		} finally {
			await close();
		}
	}, 60_000);

	// kills: a failure from before left on the record (the reviewer's M6)
	it("one that could not be reached before says only that it reads nothing: the failure goes", async () => {
		const { harness, look, openChat, troubles, close } = await setUp(await tempHome());
		try {
			await openChat();
			await harness.commit(async (tx) => {
				const record = (await tx.doc(Watches)).watches.old;
				if (record !== undefined)
					record.failed = { at: NOW - HOUR, why: "GitHub did not answer", since: NOW - 3 * HOUR, told: NOW - 2 * HOUR };
			}, context);
			await look(harness, "old", context);
			const record = (await harness.snapshot(Watches, context))?.watches.old;
			expect(record?.failed).toBeUndefined();
			// told of the outage before, it is told of this once all the same
			expect(record?.unreadable).toBe(NOW);
			expect((await troubles()).map((line) => line.unreadable)).toEqual([true]);
		} finally {
			await close();
		}
	}, 60_000);
});

describe("its looks", () => {
	// kills: an unreadable watch going through the service-failure path (a run of failures, "can't reach", a line an hour)
	it("are a known state: one line in its chat, never a failure to reach, until a listing that can read ends it", async () => {
		const states: { failed?: string; unreadable?: number }[] = [];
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
					...(record?.unreadable === undefined ? {} : { unreadable: record.unreadable }),
				});
			},
		});
		// the scenario's GitHub lists the pull request and issue reads alone
		const why =
			"GitHub, as you connected it, can't read a workflow run. Stop this watch, or follow a pull request or issue " +
			"instead.";
		// told at its first look, and never again while it stands
		const told = NOW + HOUR;
		expect(states.slice(0, 3)).toEqual([{ unreadable: told }, { unreadable: told }, { unreadable: told }]);
		// listed now: it reads (the service, here, answers nothing), and it is no longer unreadable
		expect(states[3]?.unreadable).toBeUndefined();
		expect(summary.troubles).toEqual([
			{
				watch: "banda-142",
				// no look ever resolved it: named by its file's link, as its row names it
				name: RUN,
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
		expect(watchTroubleText(line)).toBe(`${RUN}: ${why}`);
		expect(watchTroubleWords(line)).toBe(`${RUN} · ${why}`);
	}, 120_000);
});

describe("its words", () => {
	const kind = (tool: string, follows: boolean) =>
		({
			card: "x",
			name: "{id}",
			urls: [],
			ids: [],
			reads: { it: { tool, args: {} } },
			fields: {},
			...(follows ? { follow: { ends: {} } } : {}),
		}) as unknown as ObjectKind;
	const connection = (objects: { [name: string]: ObjectKind }) =>
		({
			name: "github",
			service: "GitHub",
			version: "v",
			reads: ["get_issue", "get_commit", "get_run"],
			objects,
		}) as unknown as Connection & { version: string };
	const listing = { version: "v", tools: { get_issue: {}, get_commit: {} } };

	// kills: offering a kind it can read but that declares no follow; an article that is always "a"
	it("offer only the kinds that can be followed, each list with the article its first word takes", () => {
		const github = connection({
			workflow_run: kind("get_run", true),
			issue: kind("get_issue", true),
			commit: kind("get_commit", false),
		});
		expect(cannotRead(github, listing, "workflow_run")).toEqual({
			connection: "github",
			refused: "GitHub, as you connected it, can't read a workflow run. Follow an issue instead.",
			why: "GitHub, as you connected it, can't read a workflow run. Stop this watch, or follow an issue instead.",
		});
		// the kind it cannot read takes its article too
		const issues = connection({ issue: kind("get_run", true), commit: kind("get_commit", false) });
		expect(cannotRead(issues, listing, "issue")).toEqual({
			connection: "github",
			refused: "GitHub, as you connected it, can't read an issue.",
			why: "GitHub, as you connected it, can't read an issue. Stop this watch.",
		});
	});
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
		expect(kindReadable(connection(["actions_get"]), { version: "v", tools: { other: {} } }, kind)).toBe(false);
		// a listing of no tools at all is no evidence of what it can read: never judged on
		expect(kindReadable(connection(["actions_get"]), { version: "v", tools: {} }, kind)).toBeUndefined();
		// listed for another version, or never: not connected yet, which is not this
		expect(kindReadable(connection(["actions_get"]), { version: "w", tools: {} }, kind)).toBeUndefined();
		expect(kindReadable(connection(["actions_get"]), undefined, kind)).toBeUndefined();
	});
});
