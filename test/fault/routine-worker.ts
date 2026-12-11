/**
 * The process the routine fault suite kills: the owner's own actions on a routine. A routine runs every day at 16:00;
 * the owner moves it to weekdays at 08:00 (the store accepts the new text, then the box gets it, through `when:before`
 * and `when:after`), then runs it now (one click, its key `k1`, sent again after a kill as a client retries). Each
 * process does what is not yet in effect, as the owner would look and click again, and finishes an edit a kill cut
 * short as the daemon does on start. The clock never moves, so nothing is due: every run is the owner's. The echo
 * model's requests pass `model`; the eager routine's message, `send:before` and `send:after`. Then the owner makes a
 * routine of their own from the panel (`brief`, in the lead's folder, written into the box through the same points).
 * Last, the owner runs another routine now (`pr`, key `k2`) whose run finds what it follows has ended and ends it with
 * `end_routine`, saying nothing else (this worker's own model answers its wake), whose call passes `end:before` and
 * `end:after`. Prints what happened.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { type ConversationId, createRegistry, type SetTimer, type TaskId } from "@earendil-works/pi-durable";
import { openBox } from "../../src/box/box.ts";
import { boxEnv, boxTools } from "../../src/box/tools.ts";
import { Accepted, shaOf } from "../../src/core/agents.ts";
import { BlobStore } from "../../src/core/blobs.ts";
import { type Gateway, OWNER } from "../../src/core/gateway.ts";
import {
	type EndedData,
	ROUTINE_ENDED,
	RoutineRuns,
	Routines,
	routineAt,
	routineOfPath,
	routinePath,
	WAKE,
	type WakeData,
} from "../../src/core/routines.ts";
import { RunStats } from "../../src/core/run-stats.ts";
import { stuck } from "../../src/core/status.ts";
import { context, openStore } from "../../src/core/store.ts";
import { defineCore, Routes, type TurnResult } from "../../src/core/turn.ts";
import type { Workspace } from "../../src/server/agents.ts";
import { changeWhen, createRoutine, finishEdits } from "../../src/server/routines.ts";
import { hostBox } from "../fixtures/host-box.ts";
import { echoReply, FAUX_MODEL } from "../fixtures/models.ts";
import { diagnoseOnTimeout } from "./diagnose.ts";
import { type Fault, Faults } from "./faults.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
// a hung run says what it waited on when the sweep's timeout ends it
diagnoseOnTimeout(
	home,
	() => harness,
	faults,
	() => NOW,
);

/** Monday 2 November 2026, 09:00: the routine's next 16:00 is today, the edited one's 08:00 tomorrow. */
const NOW = new Date(2026, 10, 2, 9, 0).getTime();
const OLD = "---\ndescription: Tea time\ncron: 0 16 * * *\nruns_a_day: 5\n---\nRemind the owner to drink tea.\n";
const EDIT = "cron 0 8 * * 1-5";
/** A routine whose run finds what it follows has ended: the model ends it, saying why, and says nothing else. */
const PR = "---\ndescription: PR 142 check\ncron: 0 17 * * *\n---\nLook at PR 142 until it merges.\n";

const setTimer: SetTimer = (callback, delay, { background }) => {
	const timer = setTimeout(callback, Math.max(0, Math.min(delay, 5)));
	if (background) timer.unref();
	return () => clearTimeout(timer);
};

let sends = 0;
const gateway: Gateway = {
	name: "fake",
	strength: "bearer",
	can: { buttons: false, files: false, threads: true },
	start() {},
	async send(_to, out) {
		faults.hit("send:before");
		appendFileSync(join(home, "sent.jsonl"), `${JSON.stringify(out.text ?? "")}\n`);
		faults.hit("send:after");
		return `out-${process.pid}-${++sends}`;
	},
};

const box = openBox(hostBox(home), () => {});
const path = `${box.workspace}/${routinePath({ name: "tea" })}`;
/** The owner's own routine for the lead, from the panel: in the lead's folder, `agents/sancho/routines/brief.md`. */
const BRIEF = routinePath({ agent: "sancho", name: "brief" });
const briefPath = `${box.workspace}/${BRIEF}`;
const workspace: Workspace = {
	// the owner's edit reaching the box passes `when:before` and `when:after`
	env: () =>
		new Proxy(box.env(), {
			get: (target, property) => {
				const value = Reflect.get(target, property, target) as unknown;
				if (typeof value !== "function") return value;
				if (property !== "writeFile") return value.bind(target);
				return async (to: string, text: string, ...rest: unknown[]) => {
					const edit = (to === path && text.includes("cron: 0 8 * * 1-5")) || to === briefPath;
					if (edit) faults.hit("when:before");
					const written = await (value as (...args: unknown[]) => Promise<unknown>).call(target, to, text, ...rest);
					if (edit) faults.hit("when:after");
					return written;
				};
			},
		}),
	root: box.workspace,
	tools: () => [],
	known: () => true,
};

const core = defineCore({
	blobs: new BlobStore(join(home, "blobs")),
	gateway: () => gateway,
	model: () => FAUX_MODEL,
	retryDelay: () => 5,
	now: () => NOW,
	agentOrigin: (agent) => ({ gateway: "fake", peer: OWNER, thread: `agent:${agent}` }),
});
// the echo model, but a run of pr's ends it: its line is all the owner reads
const echo = echoReply(faults);
const faux = fauxProvider();
const models = createModels();
models.setProvider(faux.provider);
faux.setResponses(
	Array.from({ length: 10_000 }, () => (request: Parameters<typeof echo>[0]) => {
		const last = request.messages.at(-1);
		if (last?.role !== "user" || !JSON.stringify(last.content).includes("Look at PR 142")) return echo(request);
		faults.hit("model");
		return fauxAssistantMessage([fauxToolCall("end_routine", { why: "PR 142 merged." })], { stopReason: "toolUse" });
	}),
);
const registry = createRegistry();
// a run ending its routine passes `end:before` and `end:after`, around the call and its commit
registry.install({
	...core.extension,
	tools: core.extension.tools?.map((tool) =>
		tool.name !== "end_routine"
			? tool
			: {
					...tool,
					execute: async (...args: Parameters<typeof tool.execute>) => {
						faults.hit("end:before");
						const result = await tool.execute(...args);
						faults.hit("end:after");
						return result;
					},
				},
	),
});
registry.install(boxTools({ box }));
const harness = await openStore(home, {
	models,
	registry,
	env: boxEnv(box),
	now: () => NOW,
	setTimer,
	// pi-durable 1.5 retries a request the host died during after `retry.baseDelayMs` on the Harness clock, which this
	// worker never moves: retried at once, so a kill there resumes as a retry (test/backoff.faults.test.ts times the delay)
	settings: { retry: { baseDelayMs: 0 } },
	wrapStorage: (storage) => faults.storage(storage),
});
harness.resume();

// the routine, allowed once: its file in the box and the store, and it speaks now
if ((await harness.snapshot(Accepted, context))?.files[routinePath({ name: "tea" })] === undefined) {
	const env = box.env();
	await env.createDir(`${box.workspace}/routines`, { recursive: true }, context);
	await env.writeFile(path, OLD, context);
	await harness.commit(async (tx) => {
		(await tx.doc(Accepted)).files[routinePath({ name: "tea" })] = { sha: shaOf(OLD), text: OLD, at: NOW };
		(await tx.doc(Routines)).routines.tea = { path: "routines/tea.md", since: NOW };
	}, context);
}
// and the routine that ends itself, allowed in the store alone: no box action of the owner's touches it
if ((await harness.snapshot(Accepted, context))?.files[routinePath({ name: "pr" })] === undefined)
	await harness.commit(async (tx) => {
		(await tx.doc(Accepted)).files[routinePath({ name: "pr" })] = { sha: shaOf(PR), text: PR, at: NOW };
		(await tx.doc(Routines)).routines.pr = { path: "routines/pr.md", since: NOW };
	}, context);
// as the daemon does on start
await core.reconcile(harness);
await finishEdits(harness, workspace);

// the owner moves it, while the version they see is still the old one
if ((await harness.snapshot(Accepted, context))?.files[routinePath({ name: "tea" })]?.sha === shaOf(OLD))
	await changeWhen(harness, workspace, core.reconcile, "tea", EDIT, shaOf(OLD), NOW);
// and runs it now: the same click, sent again after a kill
await core.runRoutine(harness, "tea", "k1");
// and makes one of their own from the panel, unless the store holds it already
if ((await harness.snapshot(Accepted, context))?.files[BRIEF] === undefined)
	await createRoutine(
		harness,
		workspace,
		core.reconcile,
		{ agent: "sancho", description: "Brief", when: "cron 0 7 * * *", ask: "Tell the owner what is on today." },
		NOW,
	);

// and runs the other now: its run ends it
await core.runRoutine(harness, "pr", "k2");

const idle = async () => {
	const graph = await harness.watchTaskGraph(context);
	const busy = Object.values(graph.value.tasks).some((task) => task.kind !== "banda.routine");
	await graph.stop();
	return !busy;
};
while (!(await idle())) await new Promise((r) => setTimeout(r, 5));

const routes: Record<string, { chat: number }> = (await harness.snapshot(Routes, context))?.routes ?? {};
const wakes: WakeData[] = [];
const ended: EndedData[] = [];
for (const { chat } of Object.values(routes)) {
	const page = await (await harness.conversation(chat as ConversationId, context))!.entries(
		{ order: "ascending" },
		1000,
		undefined,
		context,
	);
	for (const entry of page.items) {
		if (entry.kind === WAKE) wakes.push(entry.data as WakeData);
		if (entry.kind === ROUTINE_ENDED) ended.push(entry.data as unknown as EndedData);
	}
}
const turns = await harness.commit(async (tx) => {
	const found = [];
	let cursor: Parameters<typeof tx.scanTasks>[2];
	do {
		const page = await tx.scanTasks({ kind: "banda.turn" }, 100, cursor);
		found.push(...page.items);
		cursor = page.next;
	} while (cursor !== undefined);
	return found.map((task) => (task.state as { outcome?: { status: string; result?: TurnResult } }).outcome);
}, context);
// each conversation's requests, as its entries record them and as its runs' stats count them: the chat the routine
// speaks in, and each run's own
const requests: Record<string, { entries: number; stats: number }> = {};
const ran = Object.keys((await harness.snapshot(RoutineRuns, context))?.runs ?? {}).map(Number);
for (const id of [...Object.values(routes).map(({ chat }) => chat), ...ran]) {
	const page = await (await harness.conversation(id as ConversationId, context))!.entries({}, 1000, undefined, context);
	const stats = Object.values((await harness.snapshot(RunStats, id as ConversationId, context))?.runs ?? {});
	requests[id] = {
		entries: page.items.filter((entry) => entry.model?.some((message) => message.role === "assistant")).length,
		stats: stats.reduce((sum, run) => sum + run.requests, 0),
	};
}
const records = (await harness.snapshot(Routines, context))?.routines ?? {};
const record = records.tea;
if (record === undefined) throw new Error("the routine has no record");
const task = record.task === undefined ? undefined : await harness.getTask(record.task as TaskId, context);
console.log(
	JSON.stringify({
		accepted: (await harness.snapshot(Accepted, context))?.files[routinePath({ name: "tea" })]?.text,
		brief: {
			accepted: (await harness.snapshot(Accepted, context))?.files[BRIEF]?.text,
			box: readFileSync(briefPath, "utf8"),
			// the id its making minted, found as the store finds it: by its file
			record: records[routineAt(records, BRIEF) ?? ""],
			// every routine file the store holds, shared or in an agent's folder
			names: Object.keys((await harness.snapshot(Accepted, context))?.files ?? {}).filter(
				(each) => routineOfPath(each) !== undefined,
			),
		},
		box: readFileSync(path, "utf8"),
		record,
		pr: {
			record: records.pr,
			accepted: (await harness.snapshot(Accepted, context))?.files[routinePath({ name: "pr" })]?.text,
			ended,
			// its runs' conversations: the one its record says ended it is among them
			runs: Object.entries((await harness.snapshot(RoutineRuns, context))?.runs ?? {})
				.filter(([, each]) => each.routine === "pr")
				.map(([run]) => Number(run)),
			ends: faults.hits("end:after"),
		},
		task: task?.state,
		wakes,
		turns,
		requests,
		sent: readFileSync(join(home, "sent.jsonl"), { encoding: "utf8", flag: "a+" }).split("\n").filter(Boolean),
		parked: await stuck(harness),
		commits: faults.hits("commit:after"),
		models: faults.hits("model"),
	}),
);
await box.close();
await harness.close(context);
