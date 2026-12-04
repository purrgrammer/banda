/**
 * The process the page-tool fault suite kills: one owner message whose run lists the page's own tools and calls one
 * twice, with two inputs (two calls, two memos). The browser is a fake whose page, in a file, outlives a kill as a real
 * site would: every invocation that reached it is appended to `<home>/page-invoked.jsonl`, at the point the real
 * browser sends `WebMCP.invokeTool`. The fault points are the real browser's, in its order: marked started (the call's
 * memo), about to be sent, sent, answered. In `consequential` mode the page says its tool acts for the owner: each call
 * asks them first (fault points: asked, approved), the owner approves each ask, and says no to running again one that
 * a kill interrupted; the page takes no call without the approval of exactly its tool. Prints a summary as its last line.
 *
 * argv: home, `plain` or `consequential`, fault schedule JSON (Fault[])
 */
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { defineExtension, type TaskId } from "@earendil-works/pi-durable";
import { type Browser, Refused } from "../../src/box/browser.ts";
import { browserTools } from "../../src/box/browser-tools.ts";
import { OWNER } from "../../src/core/gateway.ts";
import { openWaits, status } from "../../src/core/status.ts";
import { context } from "../../src/core/store.ts";
import type { TurnResult } from "../../src/core/turn.ts";
import { openConnected } from "../fixtures/connected.ts";
import { fakeBrowser } from "../fixtures/fake-browser.ts";
import { answerNudge } from "../fixtures/models.ts";
import { type Fault, type FaultPoint, Faults } from "./faults.ts";
import { ownerAnswer } from "./owner.ts";

const [home, mode, scheduleJson] = process.argv.slice(2) as [string, "plain" | "consequential", string];
const consequential = mode === "consequential";
const DIGEST = "d-page-tool";
const ORIGIN = "https://shop.example";
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const fault = (point: string) => faults.hit(point as FaultPoint);
const INVOKED = join(home, "page-invoked.jsonl");
const HANDLE = "pn0x1t1";

const respond = (ctx: { messages: readonly { role: string; content: unknown }[] }) => {
	faults.hit("model");
	const heed = answerNudge(ctx.messages);
	if (heed !== undefined) return heed;
	const after = ctx.messages.length - [...ctx.messages].reverse().findIndex((m) => m.role === "user");
	const results = ctx.messages.slice(after).filter((m) => m.role === "toolResult");
	const plan: [string, Record<string, unknown>][] = [
		["browser_page_tools", {}],
		["browser_call_page_tool", { tool: HANDLE, name: "buy", input: { n: 1 } }],
		["browser_call_page_tool", { tool: HANDLE, name: "buy", input: { n: 2 } }],
	];
	const step = plan[results.length];
	if (step === undefined) return fauxAssistantMessage("Done.");
	return fauxAssistantMessage([fauxToolCall(step[0], step[1] as never, { id: `c${results.length}` })], {
		stopReason: "toolUse",
	});
};

// the shop's fake, with a page that offers one tool; a page started again offers it again, as a reload would
const browser: Browser = {
	...fakeBrowser(home, fault),
	pageTools: async () => `This page offers 1 tool of its own.\n<page-tools>\n[{"handle": "${HANDLE}"}]\n</page-tools>`,
	pageToolInfo: async (_chat, handle) =>
		handle !== HANDLE
			? "That tool is not in your latest list of the page's tools."
			: { name: "buy", description: "Buys it.", origin: ORIGIN, consequential, digest: DIGEST },
	callPageTool: async (_chat, handle, input, hooks) => {
		if (handle !== HANDLE) throw new Refused("That tool is not in your latest list of the page's tools.");
		// as the browser does: a tool that asks is never sent without the approval of exactly it
		if (consequential && (hooks.approved?.digest !== DIGEST || hooks.approved.origin !== ORIGIN))
			throw new Refused("That tool asks the owner first: nothing was called.");
		await hooks.started();
		fault("browser:page-tool:invoke");
		appendFileSync(INVOKED, `${JSON.stringify({ input, approved: hooks.approved !== undefined, pid: process.pid })}\n`);
		fault("browser:page-tool:sent");
		const said = `The page's tool answered.\n<page-tool-output>\n"ok ${JSON.stringify(input)}"\n</page-tool-output>`;
		fault("browser:page-tool:answered");
		return { answer: said, page: 'Page "Shop"' };
	},
};

const s = await openConnected({
	home,
	respond: respond as never,
	wrapStorage: (storage) => faults.storage(storage),
	fault,
	install: (core, registry) =>
		registry.install(
			defineExtension({
				name: "banda.browser",
				tools: browserTools({
					browser: async () => browser,
					effect: core.effect,
					ask: core.ask,
					keep: async () => {},
					giveBack: async () => {},
					fault,
				}),
			}),
		),
});

const received = await s.core.receive(s.harness, {
	id: "m1",
	origin: { gateway: "fake", peer: OWNER },
	text: "use the page's tool twice",
});
if (!("turn" in received)) throw new Error(`the message started no Turn: ${JSON.stringify(received)}`);
const ended = s.harness.waitForTask(received.turn as TaskId<TurnResult>, context).then(() => true);
const web = { gateway: "web", peer: OWNER };
// the owner: approves every ask of the page's tool, and says no to running again one a kill interrupted
while (!(await Promise.race([ended, new Promise<false>((r) => setTimeout(r, 10, false))]))) {
	for (const wait of await openWaits(s.harness)) {
		if (wait.ask.type !== "approval") continue;
		faults.hit("answer");
		const again = wait.ask.interrupted === true;
		appendFileSync(join(home, "answers.txt"), `${again ? "no-again" : `approve ${wait.ask.tool}`}\n`);
		await ownerAnswer(s.harness, wait.key, again ? "deny" : "approve", web, "bearer");
	}
}
const outcome = (await s.harness.getTask(received.turn as TaskId<TurnResult>, context))?.state.outcome;
const { parked } = await status(s.harness);
const invoked = readFileSync(INVOKED, { encoding: "utf8", flag: "a+" })
	.split("\n")
	.filter(Boolean)
	.map((line) => JSON.parse(line) as { input: { n: number }; approved: boolean });
const answers = readFileSync(join(home, "answers.txt"), { encoding: "utf8", flag: "a+" }).split("\n").filter(Boolean);
console.log(
	JSON.stringify({
		outcome,
		parked,
		open: (await openWaits(s.harness)).length,
		invoked: invoked.map((one) => one.input),
		approved: invoked.map((one) => one.approved),
		answers,
		commits: faults.hits("commit:after"),
	}),
);
browser.close();
await s.close();
