/**
 * Cut the lead's greeting at commits: the request that greets, sent again after each cut as two tabs or a retry would,
 * and the turn it queues, through to its end; reopen and read what is left. One greeting entry per try, at most one
 * try started by a request, and at most one greeting answered: a cut never makes a second turn, and an acknowledged
 * request is never lost.
 */
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { type ConversationId, createRegistry, type Storage, type TaskId } from "@earendil-works/pi-durable";
import { LEAD } from "../../src/core/agent-id.ts";
import { BlobStore } from "../../src/core/blobs.ts";
import type { Gateway } from "../../src/core/gateway.ts";
import { GREETING, Greeting } from "../../src/core/greeting.ts";
import { context, openStore } from "../../src/core/store.ts";
import { defineCore, type TurnResult } from "../../src/core/turn.ts";
import type { AreaRequest, Deps } from "../../src/server/routes/area.ts";
import { greetingArea } from "../../src/server/routes/greeting.ts";
import { FAUX_MODEL } from "../fixtures/models.ts";
import { type Fault, type FaultPoint, Faults, InjectedFault } from "./faults.ts";

const [home, scheduleJson] = process.argv.slice(2);
if (!home || !scheduleJson) throw new Error("home and fault schedule required");
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const injected = (error: unknown): boolean => {
	for (let current = error; current instanceof Error; current = current.cause)
		if (current instanceof InjectedFault) return true;
	return false;
};
let armed = false;
const wrapStorage = (storage: Storage): Storage => {
	const faulted = faults.storage(storage);
	return new Proxy(storage, {
		get(target, key) {
			if (key === "commit") {
				const commit: Storage["commit"] = (...args) => (armed ? faulted : target).commit(...args);
				return commit;
			}
			const value = Reflect.get(target, key, target) as unknown;
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
};
const sent: string[] = [];
const gateway: Gateway = {
	name: "web",
	strength: "bearer",
	can: { buttons: false, files: false, threads: true },
	start() {},
	async send(_to, out) {
		sent.push(out.text ?? "");
		return `out-${sent.length}`;
	},
};
const registry = createRegistry();
const faux = fauxProvider();
const models = createModels();
models.setProvider(faux.provider);
faux.setResponses(
	Array.from({ length: 100 }, () => (request: { messages: readonly { role: string }[] }) => {
		faults.hit("model");
		if (request.messages.at(-1)?.role === "toolResult") return fauxAssistantMessage("done");
		return fauxAssistantMessage([fauxToolCall("message_user", { text: "hello" })], { stopReason: "toolUse" });
	}),
);
const core = defineCore({
	blobs: new BlobStore(join(home, "blobs")),
	gateway: () => gateway,
	model: () => FAUX_MODEL,
	registry,
});
registry.install(core.extension);

type Running = {
	harness: Awaited<ReturnType<typeof openStore>>;
	call: (method: "GET" | "POST", path: string) => Promise<{ state: string }>;
};
async function setup(): Promise<Running> {
	const harness = await openStore(home!, { models, registry, wrapStorage });
	harness.resume();
	const deps = { harness, core, registry, config: { model: FAUX_MODEL }, changed() {} } as unknown as Deps;
	const route = greetingArea({ fault: (point) => faults.hit(point as FaultPoint) }).start?.(deps)?.route;
	if (route === undefined) throw new Error("the greeting area has no route");
	const call = async (method: "GET" | "POST", path: string) => {
		const reply = await route({
			method,
			path,
			url: new URL(`http://localhost/api${path}`),
			api: 2,
			json: async () => ({}),
			signal: new AbortController().signal,
		} satisfies AreaRequest);
		if (reply === undefined || !("body" in reply)) throw new Error(`no answer for ${method} ${path}`);
		return reply.body as { state: string };
	};
	return { harness, call };
}

/** Ask for the greeting, as two tabs would, and wait for its turn to end. */
async function perform(current: Running) {
	await Promise.all([current.call("POST", "/greeting"), current.call("POST", "/greeting")]);
	const doc = await current.harness.snapshot(Greeting, context);
	if (doc?.turn === undefined) throw new Error("no greeting turn after the request");
	await current.harness.waitForTask(doc.turn as TaskId<TurnResult>, context);
}

/** What the greeting left, read with no fault armed. */
async function observe(current: Running) {
	const doc = await current.harness.snapshot(Greeting, context);
	const chat = await core.directChat(current.harness, LEAD);
	const entries =
		chat === undefined
			? []
			: (
					await current.harness.commit(
						(tx) => tx.scanEntries({ conversationId: chat as ConversationId, order: "ascending" }, 100),
						context,
					)
				).items;
	const greetings = entries.filter((entry) => entry.kind === GREETING).map((entry) => entry.data);
	return {
		state: (await current.call("GET", "/greeting")).state,
		tries: doc?.tries ?? 0,
		turn: doc?.turn,
		greetings,
		chats: chat === undefined ? 0 : 1,
	};
}

/** Whether the request of the attempt under way answered: what it committed was acknowledged. */
let acknowledged = false;

async function attempt(current: Running) {
	acknowledged = false;
	armed = true;
	try {
		await perform(current);
		acknowledged = true;
	} finally {
		armed = false;
	}
	return observe(current);
}

// The injected failure fails the whole Session, whichever commit it hit. A request that failed is the app's to send
// again, after banda reopens (as it does: the greeting is asked for while first run shows). One that was acknowledged
// must still be there once reopened, and its turn goes on to its end: it is waited for, never asked again, so a
// commit the writer lost after acknowledging it fails the sweep instead of being redone.
let current = await setup();
let summary: Awaited<ReturnType<typeof observe>>;
try {
	summary = await attempt(current);
} catch (error) {
	if (!injected(error)) throw error;
	await current.harness.close(context).catch(() => {});
	current = await setup();
	if (acknowledged) {
		const doc = await current.harness.snapshot(Greeting, context);
		if (doc?.turn === undefined) throw new Error("an acknowledged greeting was lost on reopening");
		await current.harness.waitForTask(doc.turn as TaskId<TurnResult>, context);
		summary = await observe(current);
	} else summary = await attempt(current);
}
console.log(JSON.stringify({ ...summary, sent: sent.length, commits: faults.hits("commit:after") }));
await current.harness.close(context);
