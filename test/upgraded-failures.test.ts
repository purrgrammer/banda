/**
 * A home whose failures a release before this one stored as the provider said them (0.2.0: a routine's run, its trouble
 * line in the chat and a member's notice in a group kept the provider's text) reads them in banda's words: every screen
 * reads how a run failed from the run, never from the words its row kept. Through the daemon's API as the app reads it.
 */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createRegistry, type EntryId } from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import { LEAD } from "../src/core/agents.ts";
import { GROUP_NOTICE } from "../src/core/groups.ts";
import { MODEL_REMEDY, MODEL_WORDS } from "../src/core/model-words.ts";
import { Routines, TROUBLE } from "../src/core/routines.ts";
import { context, openStore } from "../src/core/store.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { ownerToken } from "../src/home.ts";
import type { ChatRow, GroupView, ItemPage, RoutineRunsPage } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until } from "./helpers.ts";

/** What the provider said, as 0.2.0 kept it: a Turn's `<reason>: <detail>`, and a group's answer's own text. */
const SAID = '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}';
const KEPT = `model_error: ${SAID}`;
/** How many tool rounds the routine's run works through before its key is refused: past a page of its entries. */
const ROUNDS = 30;

it("reads a failure stored in the provider's words, as an earlier release kept it, in banda's words", async () => {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const token = await ownerToken(home);
	const models = createModels();
	const faux = fauxProvider();
	models.setProvider(faux.provider);
	// the routine's run works through many tool rounds before its key is refused; a member answers "Nudge me" without
	// posting, and its nudge is refused; anything else is refused at once
	faux.setResponses(
		Array.from({ length: 200 }, () => (request: { messages: readonly { role: string; content?: unknown }[] }) => {
			const said = JSON.stringify(request.messages.filter((message) => message.role === "user").at(-1)?.content);
			const rounds = request.messages.filter((message) => message.role === "toolResult").length;
			if (said.includes("Tea.") && rounds < ROUNDS)
				return fauxAssistantMessage([fauxToolCall("no_such_tool", { round: rounds })], { stopReason: "toolUse" });
			if (said.includes("Nudge me")) return fauxAssistantMessage("Fine.");
			return fauxAssistantMessage("", { stopReason: "error", errorMessage: SAID });
		}),
	);
	const start = () => startDaemon({ home, port: 0, models, log: () => {}, box: hostBox(home) });
	const api = async <T>(daemon: Daemon, path: string, body?: object, method = body === undefined ? "GET" : "POST") => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			method,
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		expect(response.ok, `${path}: ${response.status}`).toBe(true);
		return (await response.json()) as T;
	};
	const words = `${MODEL_WORDS.key} ${MODEL_REMEDY.key}`;

	// a routine's run and a member's turn in a group fail on a key the provider refuses
	let daemon = await start();
	let routine: string;
	let room: number;
	let troubleChat = 0;
	try {
		routine = (
			await api<{ id: string }>(daemon, "/routines", {
				agent: LEAD,
				description: "Tea time",
				when: "every 24h",
				ask: "Tea.",
			})
		).id;
		await api(daemon, `/routines/${routine}/run`, { key: "run-once" });
		await until(async () =>
			(await api<RoutineRunsPage>(daemon, `/routines/${routine}/runs`)).runs.some((run) => run.state === "failed"),
		);
		await api(daemon, "/agents/mara", { base: null, text: "---\nname: Mara\ndescription: Mara\n---\nBrief.\n" }, "PUT");
		room = (await api<{ room: number }>(daemon, "/groups", { members: [LEAD, "mara"] })).room;
		await api(daemon, `/groups/${room}/messages`, { key: randomUUID(), text: "Hello?", mentions: [LEAD] });
		await until(async () =>
			(await api<GroupView>(daemon, `/groups/${room}`)).notices.some((notice) => notice.failed !== undefined),
		);
		// a member that answered without posting is nudged, and its nudge fails
		await api(daemon, `/groups/${room}/messages`, { key: randomUUID(), text: "Nudge me", mentions: [LEAD] });
		await until(
			async () =>
				(await api<GroupView>(daemon, `/groups/${room}`)).notices.filter((notice) => notice.failed !== undefined)
					.length === 2,
		);
	} finally {
		await daemon.close();
	}

	// each row as 0.2.0 kept it: the provider's text
	const stored = await openStore(home, { models, registry: createRegistry() });
	await stored.commit(async (tx) => {
		for (const run of (await tx.doc(Routines)).routines[routine]?.runs ?? []) {
			// what the run's end said of a long run, as this build writes it, is what every screen reads later
			if (run.why !== undefined) expect(run.why).toBe(words);
			if (run.why !== undefined) run.why = KEPT;
		}
	}, context);
	await stored.close(context);
	const db = new DatabaseSync(join(home, "durable.db"));
	const kept = (path: string, kind: string, text = KEPT) =>
		db
			.prepare(`UPDATE entries SET record = json_set(record, '$.data.${path}', ?) WHERE record ->> '$.kind' = ?`)
			.run(text, kind).changes;
	expect(kept("why", TROUBLE)).toBe(1);
	expect(kept("failed", GROUP_NOTICE, SAID)).toBe(2);
	db.close();

	daemon = await start();
	try {
		const runs = await api<RoutineRunsPage>(daemon, `/routines/${routine}/runs`);
		expect(runs.runs.find((run) => run.state === "failed")?.why).toBe(words);
		// its trouble line, in its chat and as the chat list's excerpt
		const stream = new AbortController();
		const events = await fetch(`http://127.0.0.1:${daemon.port}/api/events`, {
			headers: { authorization: `Bearer ${token}` },
			signal: stream.signal,
		});
		const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader();
		let streamed = "";
		while (!streamed.includes('"type":"chats"')) streamed += (await reader.read()).value ?? "";
		stream.abort();
		const rows = JSON.parse(/data: (\{"type":"chats".*)\n/.exec(streamed)?.[1] ?? "{}").rows as ChatRow[];
		const troubled = rows.find((row) => row.excerpt?.includes("Tea time"));
		expect(troubled?.excerpt).toContain(words);
		troubleChat = troubled?.chat ?? 0;
		const page = await api<ItemPage>(daemon, `/chats/${troubleChat}/items`);
		const trouble = page.items.find((item) => item.role === "notice" && "routine" in item) as
			| { readonly routine?: object; readonly text: string }
			| undefined;
		expect(trouble?.routine).toMatchObject({ trouble: "failed", why: words });
		expect(trouble?.text).toContain(words);
		// a member's notice in the group
		const notices = (await api<GroupView>(daemon, `/groups/${room}`)).notices.filter((notice) => notice.failed);
		expect(notices).toEqual([
			expect.objectContaining({ agent: LEAD, failed: words }),
			expect.objectContaining({ agent: LEAD, failed: words }),
		]);
		for (const shown of [runs, rows, page, notices]) expect(JSON.stringify(shown)).not.toContain("x-api-key");
	} finally {
		await daemon.close();
	}

	// rows that no longer name the run they tell of: only that it failed, never the words they kept
	const unlinked = await openStore(home, { models, registry: createRegistry() });
	await unlinked.commit(async (tx) => {
		for (const run of (await tx.doc(Routines)).routines[routine]?.runs ?? []) delete run.turn;
	}, context);
	await unlinked.close(context);
	const unlink = new DatabaseSync(join(home, "durable.db"));
	unlink
		.prepare("UPDATE entries SET record = json_remove(record, '$.byTaskId') WHERE record ->> '$.kind' IN (?, ?)")
		.run(TROUBLE, GROUP_NOTICE);
	unlink.close();
	daemon = await start();
	try {
		const runs = await api<RoutineRunsPage>(daemon, `/routines/${routine}/runs`);
		expect(runs.runs.find((run) => run.state === "failed")?.why).toBe(MODEL_WORDS.failed);
		const chat = (await api<ItemPage>(daemon, `/chats/${troubleChat}/items`)).items.find(
			(item) => item.role === "notice" && "routine" in item,
		) as { readonly routine?: object } | undefined;
		expect(chat?.routine).toMatchObject({ why: MODEL_WORDS.failed });
		const notices = (await api<GroupView>(daemon, `/groups/${room}`)).notices.filter((notice) => notice.failed);
		expect(notices.map((notice) => notice.failed)).toEqual([MODEL_WORDS.failed, MODEL_WORDS.failed]);
	} finally {
		await daemon.close();
	}
}, 60_000);

it("says a run's failure as its end said it live, on every screen read later: no key or sign-in, as recorded then", async () => {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const token = await ownerToken(home);
	const models = createModels();
	const faux = fauxProvider();
	models.setProvider({ ...faux.provider, auth: { apiKey: { name: "Faux", resolve: async () => undefined } } });
	const daemon = await startDaemon({ home, port: 0, models, log: () => {}, box: hostBox(home) });
	const api = async <T>(path: string, body?: object, method = body === undefined ? "GET" : "POST") => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			method,
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		expect(response.ok, `${path}: ${response.status}`).toBe(true);
		return (await response.json()) as T;
	};
	const none = `${MODEL_WORDS.none} ${MODEL_REMEDY.none}`;
	let id = "";
	let entry = 0;
	try {
		id = (
			await api<{ id: string }>("/routines", { agent: LEAD, description: "Tea time", when: "every 24h", ask: "Tea." })
		).id;
		await api(`/routines/${id}/run`, { key: "run-once" });
		const row = await until(async () =>
			(await api<RoutineRunsPage>(`/routines/${id}/runs`)).runs.find((run) => run.state === "failed"),
		);
		await api("/agents/mara", { base: null, text: "---\nname: Mara\ndescription: Mara\n---\nBrief.\n" }, "PUT");
		const { room } = await api<{ room: number }>("/groups", { members: [LEAD, "mara"] });
		await api(`/groups/${room}/messages`, { key: randomUUID(), text: "Hello?", mentions: [LEAD] });
		const notice = await until(async () =>
			(await api<GroupView>(`/groups/${room}`)).notices.find((each) => each.failed !== undefined),
		);
		entry = notice.entry;
		// served: read from the run
		expect(row.why).toBe(none);
		expect(notice.failed).toBe(none);
	} finally {
		await daemon.close();
	}
	// live: what each run's end wrote as it ended, the same
	const stored = await openStore(home, { models, registry: createRegistry() });
	const live = await stored.commit(async (tx) => {
		const runs = (await tx.doc(Routines)).routines[id]?.runs ?? [];
		const notice = (await tx.entry(entry as EntryId))?.data as { failed?: string } | undefined;
		return { run: runs.find((run) => run.why !== undefined)?.why, notice: notice?.failed };
	}, context);
	await stored.close(context);
	expect(live).toEqual({ run: none, notice: none });
}, 60_000);
