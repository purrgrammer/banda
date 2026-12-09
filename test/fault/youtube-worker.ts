/**
 * The process the YouTube transcript fault suite kills. The owner says "read" once; the model calls `web_fetch` for a
 * video's address once, then is done. The daemon's reader asks a fake YouTube (the recorded player answer and caption
 * track of test/fixtures/youtube); each request it gets is appended to `gets.jsonl` as it goes. The egress proxy is
 * one that fails when asked anything: this read never goes through the box. Every step is safe to repeat, as the
 * worker does it again from the start in each process; it prints a summary as its last line.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { type ConversationId, createRegistry, defineExtension, type TaskId } from "@earendil-works/pi-durable";
import { webFetchTool } from "../../src/box/web-fetch.ts";
import { ActivityLog } from "../../src/core/activity.ts";
import { BlobStore } from "../../src/core/blobs.ts";
import type { EgressControl } from "../../src/core/egress.ts";
import { type Gateway, OWNER } from "../../src/core/gateway.ts";
import { openWaits, stuck } from "../../src/core/status.ts";
import { context, openStore } from "../../src/core/store.ts";
import { defineCore, type TurnResult } from "../../src/core/turn.ts";
import { WAIT, type WaitEnded } from "../../src/core/wait.ts";
import { answerNudge, FAUX_MODEL } from "../fixtures/models.ts";
import { type Fault, type FaultPoint, Faults } from "./faults.ts";
import { ownerAnswer } from "./owner.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const fault = (point: string) => faults.hit(point as FaultPoint);

const fixture = (name: string) => readFileSync(new URL(`../fixtures/youtube/${name}`, import.meta.url), "utf8");
const PLAYER = fixture("player-manual.json");
const TRACK = fixture("manual.xml");

const never = async (): Promise<never> => {
	throw new Error("a transcript is the daemon's read: the proxy is never asked");
};
const proxy: EgressControl = { take: never, ack: never, replay: never };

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
		return fauxAssistantMessage([fauxToolCall("web_fetch", { url: "https://youtu.be/jNQXAC9IVRw" }, { id: `w${n}` })], {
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
			webFetchTool({
				egress: Object.assign(proxy, { retain: never }),
				fault,
				fetchOne: async () => ({ failed: "the box is never asked" }),
				publicFetch: async (url, init = {}) => {
					const method = init.method ?? "GET";
					appendFileSync(join(home, "gets.jsonl"), `${JSON.stringify({ method, url })}\n`);
					return new Response(new URL(url).pathname === "/youtubei/v1/player" ? PLAYER : TRACK, { status: 200 });
				},
			}),
		],
	}),
);
const harness = await openStore(home, { models, registry, wrapStorage: (storage) => faults.storage(storage) });
harness.resume();

const web = { gateway: "web", peer: OWNER };
const received = await core.receive(harness, { id: "m1", origin: { gateway: "fake", peer: OWNER }, text: "read" });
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
const parked = await stuck(harness);
console.log(
	JSON.stringify({
		waits: page.items.filter((e) => e.kind === WAIT).map((e) => e.data as unknown as WaitEnded),
		results: page.items
			.filter((e) => e.kind === "pi.tool-result")
			.map((e) =>
				((e.model?.[0] as { content?: { text?: string }[] } | undefined)?.content ?? []).map((p) => p.text).join(""),
			),
		gets: readFileSync(join(home, "gets.jsonl"), { encoding: "utf8", flag: "a+" })
			.split("\n")
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { method: string; url: string }),
		activity: (await harness.snapshot(ActivityLog, context))?.events.map((e) => e.what) ?? [],
		parked,
		open: (await openWaits(harness)).length,
		commits: faults.hits("commit:after"),
	}),
);
await harness.close(context);
