/**
 * The process the web_search fault suite kills. The owner says "find" once; the model calls `web_search` once, then is
 * done. Each request the fake engine gets is appended to `searches.jsonl` as it goes. Every step is safe to repeat, as
 * the worker does it again from the start in each process; it prints a summary as its last line.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { type ConversationId, createRegistry, defineExtension, type TaskId } from "@earendil-works/pi-durable";
import { ActivityLog } from "../../src/core/activity.ts";
import { BlobStore } from "../../src/core/blobs.ts";
import { type Gateway, OWNER } from "../../src/core/gateway.ts";
import { openWaits, status } from "../../src/core/status.ts";
import { context, openStore } from "../../src/core/store.ts";
import { defineCore, type TurnResult } from "../../src/core/turn.ts";
import { WAIT, type WaitEnded } from "../../src/core/wait.ts";
import { type SearchProvider, WEB_SEARCH, webSearchTool } from "../../src/core/web-search.ts";
import { answerNudge, FAUX_MODEL } from "../fixtures/models.ts";
import { type Fault, type FaultPoint, Faults } from "./faults.ts";
import { ownerAnswer } from "./owner.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const fault = (point: string) => faults.hit(point as FaultPoint);

/** The engine: every search answered with the same two results, each request kept. */
const engine: SearchProvider = {
	name: "Fake",
	host: "search.test",
	async search(asked) {
		appendFileSync(join(home, "searches.jsonl"), `${JSON.stringify({ query: asked.query, count: asked.count })}\n`);
		return {
			results: [
				{ title: "One", url: "https://one.example/", snippet: "The first." },
				{ title: "Two", url: "https://two.example/", snippet: "The second." },
			],
		};
	},
};

const gateway: Gateway = {
	name: "fake",
	strength: "bearer",
	can: { buttons: false, files: false, threads: true },
	start() {},
	async send() {
		return `out-${process.pid}-${Math.random()}`;
	},
};
const blobs = new BlobStore(join(home, "blobs"));
const core = defineCore({ blobs, gateway: () => gateway, model: () => FAUX_MODEL, retryDelay: () => 5 });
const faux = fauxProvider();
const models = createModels();
models.setProvider(faux.provider);
let n = 0;
const respond = (ctx: { messages: readonly { role: string; content: unknown }[] }) => {
	const heed = answerNudge(ctx.messages);
	if (heed !== undefined) return heed;
	n += 1;
	if (ctx.messages.at(-1)?.role === "user")
		return fauxAssistantMessage([fauxToolCall(WEB_SEARCH, { query: "pi durable", count: 2 }, { id: `s${n}` })], {
			stopReason: "toolUse",
		});
	return fauxAssistantMessage("Done.");
};
faux.setResponses(Array.from({ length: 200 }, () => respond as never));
const registry = createRegistry();
registry.install(core.extension);
registry.install(
	defineExtension({
		name: "web",
		tools: [
			webSearchTool({
				// as the daemon gives it: the owner's choice, asked at every search
				provider: async () => ({ provider: engine }),
				fault,
				fetch: async () => {
					throw new Error("the fake engine never fetches");
				},
			}),
		],
	}),
);
const harness = await openStore(home, { models, registry, wrapStorage: (storage) => faults.storage(storage) });
harness.resume();

const web = { gateway: "web", peer: OWNER };
const received = await core.receive(harness, { id: "m1", origin: { gateway: "fake", peer: OWNER }, text: "find" });
if (!("turn" in received)) throw new Error(`the message started no Turn: ${JSON.stringify(received)}`);
const ended = harness.waitForTask(received.turn as TaskId<TurnResult>, context).then(() => true);
while (!(await Promise.race([ended, new Promise<false>((r) => setTimeout(r, 10, false))]))) {
	// a run a kill interrupted may ask to run again; the owner says yes
	for (const wait of await openWaits(harness))
		if (wait.ask.type === "approval") await ownerAnswer(harness, wait.key, "approve", web, "bearer");
}

const page = await (await harness.conversation(received.chat as ConversationId, context))!.entries(
	{ order: "ascending" },
	1000,
	undefined,
	context,
);
const { parked } = await status(harness);
console.log(
	JSON.stringify({
		waits: page.items.filter((e) => e.kind === WAIT).map((e) => e.data as unknown as WaitEnded),
		results: page.items
			.filter((e) => e.kind === "pi.tool-result")
			.map((e) =>
				((e.model?.[0] as { content?: { text?: string }[] } | undefined)?.content ?? []).map((p) => p.text).join(""),
			),
		searches: readFileSync(join(home, "searches.jsonl"), { encoding: "utf8", flag: "a+" })
			.split("\n")
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { query: string; count: number }),
		activity: (await harness.snapshot(ActivityLog, context))?.events.map((e) => e.what) ?? [],
		parked,
		open: (await openWaits(harness)).length,
		commits: faults.hits("commit:after"),
	}),
);
await harness.close(context);
