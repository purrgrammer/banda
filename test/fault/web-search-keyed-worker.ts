/**
 * The process the web_search fault suite kills on the keyed path: a search provider with a key (Brave Search, faked
 * on loopback in this process). Each run does it all again from the start, each step safe to repeat: Brave Search
 * added, given its key unless it holds one, chosen in Settings (config.json written), then the owner says "find" once
 * and the model calls `web_search` once. Each request the fake Brave gets is appended to `searches.jsonl` as it goes;
 * the last line printed is a summary.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { type ConversationId, defineExtension, type TaskId } from "@earendil-works/pi-durable";
import { ActivityLog } from "../../src/core/activity.ts";
import { ConnectionCalls } from "../../src/core/connection-calls.ts";
import { Connected } from "../../src/core/connections.ts";
import { OWNER } from "../../src/core/gateway.ts";
import { searchGate } from "../../src/core/search-gate.ts";
import { openWaits, status } from "../../src/core/status.ts";
import { context } from "../../src/core/store.ts";
import type { TurnResult } from "../../src/core/turn.ts";
import { WAIT, type WaitEnded } from "../../src/core/wait.ts";
import { WEB_SEARCH, webSearchTool } from "../../src/core/web-search.ts";
import type { Capabilities } from "../../src/server/capabilities.ts";
import { searchSettings } from "../../src/server/search-provider.ts";
import { startFakeBrave } from "../fixtures/brave.ts";
import { openConnected } from "../fixtures/connected.ts";
import { answerNudge } from "../fixtures/models.ts";
import { type Fault, type FaultPoint, Faults } from "./faults.ts";
import { ownerAnswer } from "./owner.ts";

const KEYED_KEY = "BSA-fault-key-0123456789abcdef";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const fault = (point: string) => faults.hit(point as FaultPoint);

const brave = await startFakeBrave({ key: KEYED_KEY });
// every request that reaches the fake, as it goes: the query, and whether the key came with it
const fetchBrave: typeof fetch = async (input, init) => {
	const url = new URL(input instanceof Request ? input.url : String(input));
	const headers = new Headers(init?.headers);
	appendFileSync(
		join(home, "searches.jsonl"),
		`${JSON.stringify({ query: url.searchParams.get("q"), keyed: headers.get("x-subscription-token") === KEYED_KEY })}\n`,
	);
	return brave.fetch(input, init);
};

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

let reader: Capabilities | undefined;
const settings = searchSettings(home, () => reader, undefined, fault);
const s = await openConnected({
	home,
	respond: respond as never,
	fetch: fetchBrave,
	wrapStorage: (storage) => faults.storage(storage),
	fault,
	// as the daemon does: web_search reads the capabilities before the store resumes a search a kill interrupted
	opened: (capabilities) => {
		reader = capabilities;
	},
	install: (_core, registry) =>
		registry.install(
			defineExtension({
				name: "web",
				tools: [
					webSearchTool({
						// as the daemon gives it: the owner's choice, asked at every search
						provider: (ctx) => settings.choice(ctx),
						gate: () => searchGate({ gapMs: 0 }),
						fault,
						fetch: async () => {
							throw new Error("DuckDuckGo is never asked here");
						},
					}),
				],
			}),
		),
});

// the owner's side, each step again in every process: add it, give it its key unless it holds one, choose it
if ((await s.harness.snapshot(Connected, context))?.added.brave === undefined) await s.capabilities.addShipped("brave");
if (!(await s.capabilities.searchProviders()).find((each) => each.name === "brave")?.connected)
	await s.capabilities.setKey("brave", KEYED_KEY);
await settings.choose("brave");

const web = { gateway: "web", peer: OWNER };
const received = await s.core.receive(s.harness, { id: "m1", origin: { gateway: "fake", peer: OWNER }, text: "find" });
if (!("turn" in received)) throw new Error(`the message started no Turn: ${JSON.stringify(received)}`);
const ended = s.harness.waitForTask(received.turn as TaskId<TurnResult>, context).then(() => true);
while (!(await Promise.race([ended, new Promise<false>((r) => setTimeout(r, 10, false))]))) {
	// a run a kill interrupted may ask to run again; the owner says yes
	for (const wait of await openWaits(s.harness))
		if (wait.ask.type === "approval") await ownerAnswer(s.harness, wait.key, "approve", web, "bearer");
}

const page = await (await s.harness.conversation(received.chat as ConversationId, context))!.entries(
	{ order: "ascending" },
	1000,
	undefined,
	context,
);
const { parked } = await status(s.harness);
const calls = (await s.harness.snapshot(ConnectionCalls, context))?.connections.brave ?? {};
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
			.map((line) => JSON.parse(line) as { query: string; keyed: boolean }),
		activity: (await s.harness.snapshot(ActivityLog, context))?.events.map((e) => e.what) ?? [],
		config: readFileSync(join(home, "config.json"), "utf8"),
		view: await settings.view(),
		counted: Object.values(calls).flatMap((tools) => Object.entries(tools)),
		files: readdirSync(home),
		parked,
		open: (await openWaits(s.harness)).length,
		commits: faults.hits("commit:after"),
	}),
);
await s.harness.close(context);
await brave.close();
process.exit(0);
