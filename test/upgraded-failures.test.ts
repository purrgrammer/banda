/**
 * A home whose failures a release before this one stored as the provider said them (0.2.0: a routine's run, its trouble
 * line in the chat and a member's notice in a group kept the provider's text) reads them in banda's words: every screen
 * reads how a run failed from the run, never from the words its row kept. Through the daemon's API as the app reads it.
 */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createModels, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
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

it("reads a failure stored in the provider's words, as an earlier release kept it, in banda's words", async () => {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const token = await ownerToken(home);
	const models = createModels();
	const faux = fauxProvider();
	models.setProvider(faux.provider);
	faux.setResponses(
		Array.from({ length: 50 }, () => () => fauxAssistantMessage("", { stopReason: "error", errorMessage: SAID })),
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
	} finally {
		await daemon.close();
	}

	// each row as 0.2.0 kept it: the provider's text
	const stored = await openStore(home, { models, registry: createRegistry() });
	await stored.commit(async (tx) => {
		for (const run of (await tx.doc(Routines)).routines[routine]?.runs ?? []) if (run.why !== undefined) run.why = KEPT;
	}, context);
	await stored.close(context);
	const db = new DatabaseSync(join(home, "durable.db"));
	const kept = (path: string, kind: string, text = KEPT) =>
		db
			.prepare(`UPDATE entries SET record = json_set(record, '$.data.${path}', ?) WHERE record ->> '$.kind' = ?`)
			.run(text, kind).changes;
	expect(kept("why", TROUBLE)).toBe(1);
	expect(kept("failed", GROUP_NOTICE, SAID)).toBe(1);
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
		const page = await api<ItemPage>(daemon, `/chats/${troubled?.chat}/items`);
		const trouble = page.items.find((item) => item.role === "notice" && "routine" in item) as
			| { readonly routine?: object; readonly text: string }
			| undefined;
		expect(trouble?.routine).toMatchObject({ trouble: "failed", why: words });
		expect(trouble?.text).toContain(words);
		// a member's notice in the group
		const notices = (await api<GroupView>(daemon, `/groups/${room}`)).notices.filter((notice) => notice.failed);
		expect(notices).toEqual([expect.objectContaining({ agent: LEAD, failed: words })]);
		for (const shown of [runs, rows, page, notices]) expect(JSON.stringify(shown)).not.toContain("x-api-key");
	} finally {
		await daemon.close();
	}
}, 60_000);
