import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	type Context as ModelContext,
} from "@earendil-works/pi-ai";
import { AgentDoc, createRegistry, type Harness, type SetTimer, type TaskId } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { openBox } from "../src/box/box.ts";
import { ActivityLog } from "../src/core/activity.ts";
import { Accepted, chatTools, shaOf } from "../src/core/agents.ts";
import { pauseRoutine } from "../src/core/control.ts";
import { OWNER } from "../src/core/gateway.ts";
import {
	type EndedData,
	parseRoutine,
	ROUTINE_ENDED,
	RoutineRuns,
	Routines,
	routinePath,
	WAKE,
	wakeAsk,
	wakeText,
} from "../src/core/routines.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineCore, Routes } from "../src/core/turn.ts";
import type { Workspace } from "../src/server/agents.ts";
import type { Item } from "../src/server/api.ts";
import { accept as acceptRoutine, changeWhen, routines as routineViews } from "../src/server/routines.ts";
import { chats } from "../src/server/transcript.ts";
import { view } from "../web/src/lib/chat.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { blobStore, FAUX_MODEL, FakeGateway, tempHome, until } from "./helpers.ts";

const MINUTE = 60_000;
const START = new Date(2026, 10, 2, 8, 0).getTime();

const text = (content: unknown) =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content.map((part) => (part as { text?: string }).text ?? "").join("")
			: "";

/**
 * The model, scripted by what it reads: a wake whose routine says "END: <why>" ends it with that why (twice when it says
 * "END TWICE", as a replayed call would); the owner's "OWNER ENDS" in the chat tries to end one from there; a tool's result,
 * or anything else, ends the turn in words.
 */
function scripted() {
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	const respond = (request: ModelContext) => {
		const last = request.messages.at(-1);
		if (last?.role === "toolResult") {
			const calls = request.messages.filter((message) => message.role === "toolResult").length;
			const read = request.messages.map((message) => text(message.content)).join("\n");
			if (read.includes("END TWICE") && calls === 1)
				return fauxAssistantMessage([fauxToolCall("end_routine", { why: "said twice" })], { stopReason: "toolUse" });
			return fauxAssistantMessage("Done.");
		}
		const said = last?.role === "user" ? text(last.content) : "";
		const end = /END(?: TWICE)?: ([^\n]+)/.exec(said);
		if (end !== null)
			return fauxAssistantMessage([fauxToolCall("end_routine", { why: end[1] })], { stopReason: "toolUse" });
		if (said.includes("OWNER ENDS"))
			return fauxAssistantMessage([fauxToolCall("end_routine", { why: "the owner asked" })], { stopReason: "toolUse" });
		return fauxAssistantMessage("nothing to say");
	};
	faux.setResponses(Array.from({ length: 200 }, () => respond as never));
	return models;
}

function setup(home: string, tools?: () => string[]) {
	const gateway = new FakeGateway();
	const clock = { now: START };
	const setTimer: SetTimer = (callback, delay, { background }) => {
		const timer = setTimeout(callback, Math.max(0, Math.min(delay, 5)));
		if (background) timer.unref();
		return () => clearTimeout(timer);
	};
	const core = defineCore({
		blobs: blobStore(),
		gateway: () => gateway,
		model: () => FAUX_MODEL,
		retryDelay: () => 5,
		now: () => clock.now,
		agentOrigin: (agent) => ({ gateway: "fake", peer: OWNER, thread: `agent:${agent}` }),
		...(tools === undefined ? {} : { tools }),
	});
	const open = async () => {
		const registry = createRegistry();
		registry.install(core.extension);
		const harness = await openStore(home, {
			models: scripted(),
			registry,
			now: () => clock.now,
			setTimer,
			settings: { retry: { maxRetries: 0 } },
		});
		harness.resume();
		await core.reconcile(harness);
		return harness;
	};
	const allow = async (harness: Harness, name: string, file: string) => {
		await harness.commit(async (tx) => {
			(await tx.doc(Accepted)).files[routinePath({ name })] = { sha: shaOf(file), text: file, at: clock.now };
			(await tx.doc(Routines)).routines[name] ??= { path: routinePath({ name }) };
		}, context);
		await core.reconcile(harness);
	};
	return { gateway, core, open, allow, clock };
}

const wakes = async (harness: Harness, routine: string) => {
	const runs = (await harness.snapshot(RoutineRuns, context))?.runs ?? {};
	let found = 0;
	for (const chat of Object.keys(runs)) {
		const page = await (await harness.conversation(Number(chat) as never, context))!.entries(
			{ order: "ascending" },
			1000,
			undefined,
			context,
		);
		for (const entry of page.items)
			if (entry.kind === WAKE && (entry.data as { routine: string }).routine === routine) found++;
	}
	return found;
};

/** Every routine-ended line in the routes' chats, with the chat it is in. */
const endedLines = async (harness: Harness) => {
	const routes: Record<string, { chat: number }> = (await harness.snapshot(Routes, context))?.routes ?? {};
	const found: (EndedData & { chat: number })[] = [];
	for (const { chat } of Object.values(routes)) {
		const page = await (await harness.conversation(chat as never, context))!.entries(
			{ order: "ascending" },
			1000,
			undefined,
			context,
		);
		for (const entry of page.items)
			if (entry.kind === ROUTINE_ENDED) found.push({ ...(entry.data as unknown as EndedData), chat });
	}
	return found;
};

const idle = (harness: Harness) =>
	until(async () => {
		const graph = await harness.watchTaskGraph(context);
		const busy = Object.values(graph.value.tasks).some((task) => task.kind !== "banda.routine");
		await graph.stop();
		return !busy;
	});

const record = async (harness: Harness, name: string) => (await harness.snapshot(Routines, context))?.routines[name];

describe("a routine's run ends its routine", () => {
	it("stops it at once, says why once in its chat, leaves its file and the other routines, and Resume brings it back", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			const file = "---\ndescription: PR 142 check\nevery: 10m\n---\nIf PR 142 merged, END: PR 142 merged.";
			await s.allow(harness, "pr", file);
			await s.allow(harness, "tea", "---\ndescription: Tea\nevery: 10m\n---\nSay nothing.");
			s.clock.now += 10 * MINUTE;
			await until(async () => (await record(harness, "pr"))?.paused === "ended");
			await idle(harness);
			const run = Number(Object.keys((await harness.snapshot(RoutineRuns, context))?.runs ?? {})[0]);
			expect((await record(harness, "pr"))?.ended).toEqual({ at: expect.any(Number), why: "PR 142 merged.", run });
			const lines = await endedLines(harness);
			expect(lines).toEqual([
				expect.objectContaining({ routine: "pr", name: "pr", description: "PR 142 check", why: "PR 142 merged." }),
			]);
			const events = ((await harness.snapshot(ActivityLog, context))?.events ?? []).filter((e) => e.routine === "pr");
			expect(events.map((e) => e.what)).toContain("ended by its run: PR 142 merged.");
			// its file is the owner's still: nothing removed it
			expect((await harness.snapshot(Accepted, context))?.files[routinePath({ name: "pr" })]?.text).toBe(file);
			// its line is what tells the owner: one unread, the excerpt in its words, its title as its row's
			const [row] = await chats(harness, context);
			expect(row?.unread).toBe(1);
			expect(row?.excerpt).toBe("Pr · done: PR 142 merged.");
			// it wakes no more; the other routine goes on
			s.clock.now += 30 * MINUTE;
			await until(async () => (await wakes(harness, "tea")) >= 2);
			await idle(harness);
			expect(await wakes(harness, "pr")).toBe(1);
			expect((await record(harness, "tea"))?.paused).toBeUndefined();
			// the owner's Resume brings it back, and its why goes
			await pauseRoutine(harness, s.core.reconcile, "pr", false, s.clock.now);
			expect((await record(harness, "pr"))?.ended).toBeUndefined();
			expect((await record(harness, "pr"))?.paused).toBeUndefined();
		} finally {
			await harness.close(context);
		}
	});

	it("ends it once when the call comes again: one line, and nothing more", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "launch", "---\ndescription: Launch\nevery: 1h\n---\nEND TWICE: it launched.");
			s.clock.now += 60 * MINUTE;
			await until(async () => (await record(harness, "launch"))?.paused === "ended");
			await idle(harness);
			expect((await endedLines(harness)).map((line) => line.why)).toEqual(["it launched."]);
			expect((await record(harness, "launch"))?.ended?.why).toBe("it launched.");
		} finally {
			await harness.close(context);
		}
	});

	it("is refused in a chat: no routine of the agent's is ended from there", async () => {
		// no tool list written: the chat is offered whatever is installed, so the tool itself refuses
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "tea", "---\ndescription: Tea\nevery: 1d\n---\nSay nothing.");
			const started = await s.core.receive(harness, {
				id: "owner-1",
				origin: { gateway: "fake", peer: OWNER, thread: "agent:sancho" },
				text: "OWNER ENDS",
				agent: "sancho",
			});
			if (!("turn" in started)) throw new Error(JSON.stringify(started));
			await harness.waitForTask(started.turn as TaskId, context);
			await idle(harness);
			expect((await record(harness, "tea"))?.paused).toBeUndefined();
			expect(await endedLines(harness)).toEqual([]);
			const results = JSON.stringify(
				await (await harness.conversation((await chats(harness, context))[0]!.chat as never, context))!.entries(
					{ order: "ascending" },
					100,
					undefined,
					context,
				),
			);
			expect(results).toContain("only a routine's run can end its routine");
		} finally {
			await harness.close(context);
		}
	});

	it("is offered in a routine's run alone, never in its agent's chat", async () => {
		const installed = ["message_user", "schedule", "end_routine", "watch"];
		const s = setup(await tempHome(), () => installed);
		const harness = await s.open();
		try {
			await s.allow(harness, "tea", "---\ndescription: Tea\nevery: 10m\n---\nSay nothing.");
			s.clock.now += 10 * MINUTE;
			await until(async () => (await wakes(harness, "tea")) === 1);
			await idle(harness);
			const run = Number(Object.keys((await harness.snapshot(RoutineRuns, context))?.runs ?? {})[0]);
			const chat = (await chats(harness, context))[0]!.chat;
			const tools = async (id: number) => (await harness.snapshot(AgentDoc, id as never, context))?.tools;
			expect(await tools(run)).toContain("end_routine");
			expect(await tools(chat)).not.toContain("end_routine");
		} finally {
			await harness.close(context);
		}
	});
});

describe("which chats are offered end_routine", () => {
	it("a run's alone, whatever an agent's file lists or the tools installed say", () => {
		const all = ["schedule", "end_routine", "watch"];
		expect(chatTools({ id: "sancho", tools: [] }, all, [])).not.toContain("end_routine");
		expect(chatTools({ id: "mara", tools: ["end_routine"] }, all, [])).not.toContain("end_routine");
		expect(chatTools({ id: "mara", tools: ["end_routine"] }, all, [], "group")).not.toContain("end_routine");
		expect(chatTools({ id: "sancho", tools: [] }, all, [], "run")).toContain("end_routine");
		expect(chatTools({ id: "mara", tools: [] }, all, [], "run")).toContain("end_routine");
	});
});

describe("a routine's end in the feed", () => {
	const live = { busy: false, running: [], thinking: false };
	const ended: Item = {
		id: 9,
		role: "ended",
		routine: "pr",
		name: "pr-142-check",
		text: "Check PR 142",
		why: "PR 142 merged.",
		at: 1,
	};

	it("is one plain line, as a watch that ends says it, under its row's title, and opens its routine", () => {
		const segments = view([ended], [], live, {});
		expect(segments).toEqual([
			{ kind: "ended", key: "9", text: "PR 142 check · done: PR 142 merged.", routine: "pr", at: 1 },
		]);
	});

	it("ends the run before it: a quiet run's wake stays undrawn", () => {
		const wake: Item = { id: 5, role: "wake", routine: "tea", text: "Tea", at: 0 };
		const segments = view([wake, ended], [], live, {});
		expect(segments.map((segment) => segment.kind)).toEqual(["ended"]);
	});
});

describe("what tells the agent a routine can end", () => {
	it("every wake says, once, to end it when what it follows has ended, and not for a quiet run", () => {
		const parsed = parseRoutine("pr", "---\ndescription: PR 142 check\nevery: 10m\n---\nLook at PR 142.");
		if ("errors" in parsed) throw new Error(parsed.errors.join("; "));
		for (const owner of [false, true]) {
			const words = wakeText(parsed.routine, START, owner);
			expect(words.match(/end_routine/g)).toHaveLength(1);
			expect(words).toMatch(
				/Once what it follows has ended \(merged, closed, shipped, the date passed\), end it with end_routine; a run with nothing to say ends nothing\.$/,
			);
			expect(words).not.toMatch(/no longer needed|tell the owner and/);
			expect(wakeAsk(words)).toBe("Look at PR 142.");
		}
	});

	it("schedule sends what follows a connection's object to watch, and says a routine with an end is ended", () => {
		const s = setup("unused");
		const schedule = s.core.extension.tools?.find((tool) => tool.name === "schedule");
		expect(schedule?.description).toMatch(/a pull request, an issue, a CI run, a thread, a file\), use `watch`/);
		expect(schedule?.description).toMatch(/is ended from its run with end_routine\.$/);
		const end = s.core.extension.tools?.find((tool) => tool.name === "end_routine");
		expect(end?.description).toMatch(/has ended \(merged, closed, shipped, the date passed\); never because/);
		expect(end?.description).not.toMatch(/no longer needed/);
	});
});

describe("a routine a run ended", () => {
	const TEA = "---\ndescription: Tea time\nevery: 1d\n---\nTea.\n";
	const PATH = "agents/curro/routines/tea.md";
	const CURRO = "---\nname: Curro\ndescription: Drafts summaries\n---\nCurro.\n";

	/** Curro's routine tea, allowed, and then ended by a run of it, as end_routine leaves it. */
	async function ended() {
		const home = await tempHome();
		const box = openBox(hostBox(home), () => {});
		// the core's own reconcile, as the daemon's: a changed file goes through it
		const core = setup(home);
		const store = await core.open();
		const reconcile = (harness: Harness) => core.core.reconcile(harness);
		const workspace: Workspace = { env: () => box.env(), root: box.workspace, tools: () => [], known: () => true };
		await store.commit(async (tx) => {
			(await tx.doc(Accepted)).files["agents/curro.md"] = { sha: shaOf(CURRO), text: CURRO, at: 0 };
		}, context);
		await mkdir(join(box.workspace, "agents/curro/routines"), { recursive: true });
		await writeFile(join(box.workspace, PATH), TEA);
		const id = (await routineViews(store, workspace, 0))[0]?.id ?? "";
		await acceptRoutine(store, workspace, reconcile, id, shaOf(TEA), 1);
		await store.commit(async (tx) => {
			const it = (await tx.doc(Routines)).routines[id];
			if (it === undefined) throw new Error("no record");
			it.paused = "ended";
			it.ended = { at: 2, why: "it is over", run: 7 };
		}, context);
		const held = async () => (await store.snapshot(Routines, context))?.routines[id];
		return { box, store, workspace, id, held, reconcile };
	}

	it("stays ended when the owner edits it in the panel, as a paused one stays paused, until Resume", async () => {
		const s = await ended();
		try {
			await changeWhen(s.store, s.workspace, s.reconcile, s.id, "every 2h", shaOf(TEA), 3);
			// its file changed: what runs is the owner's version, and it is still held
			expect((await s.held())?.sha).not.toBe(shaOf(TEA));
			expect((await s.held())?.paused).toBe("ended");
			expect((await s.held())?.ended?.why).toBe("it is over");
			const view = (await routineViews(s.store, s.workspace, 4)).find((each) => each.id === s.id);
			expect(view).toMatchObject({ state: "ended", ended: "it is over" });
			expect(view?.next).toBeUndefined();
		} finally {
			await s.store.close(context);
		}
	});

	it("runs again once the owner allows a new version the agent wrote: a new ask", async () => {
		const s = await ended();
		try {
			const next = "---\ndescription: Tea time\nevery: 2d\n---\nTea, every other day.\n";
			await writeFile(join(s.box.workspace, PATH), next);
			await acceptRoutine(s.store, s.workspace, s.reconcile, s.id, shaOf(next), 3);
			expect((await s.held())?.paused).toBeUndefined();
			expect((await s.held())?.ended).toBeUndefined();
		} finally {
			await s.store.close(context);
		}
	});
});
