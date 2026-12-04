/**
 * The process the codemode fault suite kills. The owner says "run" once; the model answers with one script that calls
 * `lookup` three times in a row and returns what they answered joined, then is done. Each run of `lookup` is appended
 * to `lookups.jsonl` as it goes, so a call a kill interrupted and its rerun both count; the second `lookup` says its
 * answer is from outside, so the script's result must come back framed whatever was killed. Every step is safe to
 * repeat, as the worker does it again from the start in each process; it prints a summary as its last line.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import {
	type ConversationId,
	createRegistry,
	defineExtension,
	defineTool,
	type TaskId,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { OUTSIDE_READ } from "../../src/core/activity.ts";
import { BlobStore } from "../../src/core/blobs.ts";
import { CODEMODE, codemodeExtension, openScripts } from "../../src/core/codemode.ts";
import { type Gateway, OWNER } from "../../src/core/gateway.ts";
import { openWaits, stuck } from "../../src/core/status.ts";
import { context, openStore } from "../../src/core/store.ts";
import { defineCore, type TurnResult } from "../../src/core/turn.ts";
import { answerNudge, FAUX_MODEL } from "../fixtures/models.ts";
import { type Fault, Faults } from "./faults.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);

const SCRIPT = `const a = await tools.lookup({ n: 1 });
const b = await tools.lookup({ n: 2 });
const c = await tools.lookup({ n: 3 });
return [a, b, c].join(",");`;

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
const respond = (ctx: { messages: readonly { role: string; content: unknown }[] }) => {
	const heed = answerNudge(ctx.messages);
	if (heed !== undefined) return heed;
	if (ctx.messages.at(-1)?.role === "user")
		return fauxAssistantMessage([fauxToolCall(CODEMODE, { code: SCRIPT }, { id: "s1" })], { stopReason: "toolUse" });
	return fauxAssistantMessage("Done.");
};
faux.setResponses(Array.from({ length: 200 }, () => respond as never));
const scripts = openScripts();
const registry = createRegistry();
registry.install(core.extension);
registry.install(
	defineExtension({
		name: "test.lookup",
		tools: [
			defineTool({
				name: "lookup",
				description: "Look an item up.",
				parameters: Type.Object({ n: Type.Integer() }),
				replay: "safe",
				execute: async ({ n }) => {
					appendFileSync(join(home, "lookups.jsonl"), `${JSON.stringify({ n, pid: process.pid })}\n`);
					return {
						output: [{ type: "text", text: `item-${n}` }],
						...(n === 2 ? { details: OUTSIDE_READ } : {}),
					};
				},
			}),
		],
	}),
);
registry.install(codemodeExtension(scripts));
const harness = await openStore(home, { models, registry, wrapStorage: (storage) => faults.storage(storage) });
harness.resume();

const received = await core.receive(harness, { id: "m1", origin: { gateway: "fake", peer: OWNER }, text: "run" });
if (!("turn" in received)) throw new Error(`the message started no Turn: ${JSON.stringify(received)}`);
await harness.waitForTask(received.turn as TaskId<TurnResult>, context);

const page = await (await harness.conversation(received.chat as ConversationId, context))!.entries(
	{ order: "ascending" },
	1000,
	undefined,
	context,
);
type Result = { toolName?: string; content?: { text?: string }[]; details?: unknown; isError?: boolean };
const results = page.items
	.filter((e) => e.kind === "pi.tool-result")
	.map((e) => e.model?.[0] as Result | undefined)
	.filter((result): result is Result => result !== undefined);
const parked = await stuck(harness);
console.log(
	JSON.stringify({
		scripts: results
			.filter((result) => result.toolName === CODEMODE)
			.map((result) => ({
				text: (result.content ?? []).map((part) => part.text ?? "").join(""),
				details: result.details,
				isError: result.isError === true,
			})),
		lookups: readFileSync(join(home, "lookups.jsonl"), { encoding: "utf8", flag: "a+" })
			.split("\n")
			.filter(Boolean)
			.map((line) => (JSON.parse(line) as { n: number }).n),
		parked,
		open: (await openWaits(harness)).length,
		commits: faults.hits("commit:after"),
	}),
);
await harness.close(context);
await scripts.close();
