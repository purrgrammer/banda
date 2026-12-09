/**
 * The process the payment fault suite kills: the owner adds Lightning as banda ships it and a wallet by its connection
 * string; then one owner message whose run pays an invoice, which the owner approves. A run a kill cut short asks again,
 * and this owner always says Retry: the worst case for paying twice. The fake wallet, in a file of the home, keeps what
 * it paid across kills and refuses an invoice it paid before, as a real one does. Every step is safe to repeat, as each
 * process does them again from the start. Prints a summary as its last line.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { TaskId } from "@earendil-works/pi-durable";
import { LEAD } from "../../src/core/agents.ts";
import { OWNER } from "../../src/core/gateway.ts";
import { linesOf } from "../../src/core/nwc.ts";
import { relays } from "../../src/core/relays.ts";
import { openWaits, stuck } from "../../src/core/status.ts";
import { context } from "../../src/core/store.ts";
import type { TurnResult } from "../../src/core/turn.ts";
import { openConnected } from "../fixtures/connected.ts";
import { fakeRelay, invoice, TOKEN } from "../fixtures/lightning.ts";
import { answerNudge } from "../fixtures/models.ts";
import { type Fault, type FaultPoint, Faults } from "./faults.ts";
import { answersGiven, noteAnswer, ownerAnswer } from "./owner.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const shipped = join(home, "shipped");
if (!existsSync(join(shipped, "lightning.json"))) {
	mkdirSync(shipped, { recursive: true });
	writeFileSync(
		join(shipped, "lightning.json"),
		readFileSync(new URL("../../shipped/connections/lightning.json", import.meta.url), "utf8"),
	);
}
const kept = (name: string, value: () => string) => {
	const path = join(home, name);
	if (!existsSync(path)) writeFileSync(path, value());
	return readFileSync(path, "utf8");
};
const asked = kept("invoice.txt", () => invoice());

// the wallet: one line for each payment it made
const ledger = join(home, "paid.txt");
const paid = () => readFileSync(ledger, { encoding: "utf8", flag: "a+" }).split("\n").filter(Boolean);
const wallet = fakeRelay(({ method, params }) => {
	if (method === "get_balance") return { result: { balance: 9_000_000 } };
	if (method === "lookup_invoice")
		return paid().includes(String(params.invoice))
			? { result: { state: "settled", fees_paid: 0 } }
			: { error: { code: "NOT_FOUND", message: "no such payment" } };
	if (method !== "pay_invoice") return { result: {} };
	if (paid().includes(String(params.invoice)))
		return { error: { code: "PAYMENT_FAILED", message: "invoice already paid" } };
	appendFileSync(ledger, `${String(params.invoice)}\n`);
	return { result: { preimage: "ab", fees_paid: 0 } };
});
// the daemon's own relays open what the process calls a WebSocket
globalThis.WebSocket = wallet.socket;
// the moment between the line being ready and the request going out
linesOf(relays()).onSend = () => faults.hit("wallet:send");

const respond = (ctx: { messages: readonly { role: string; content: unknown }[] }) => {
	faults.hit("model");
	const heed = answerNudge(ctx.messages);
	if (heed !== undefined) return heed;
	const after = ctx.messages.length - [...ctx.messages].reverse().findIndex((m) => m.role === "user");
	const result = ctx.messages.slice(after).find((m) => m.role === "toolResult");
	if (result !== undefined) {
		writeFileSync(join(home, "answer.txt"), JSON.stringify(result.content));
		return fauxAssistantMessage("Done.");
	}
	return fauxAssistantMessage([fauxToolCall("lightning__pay_invoice", { invoice: asked }, { id: "c1" })], {
		stopReason: "toolUse",
	});
};

const s = await openConnected({
	home,
	shipped,
	respond: respond as never,
	wrapStorage: (storage) => faults.storage(storage),
	fault: (point) => faults.hit(point as FaultPoint),
});

const shown = async () => (await s.capabilities.view()).connections.find((c) => c.name === "lightning");
if ((await shown())?.accepted === undefined) await s.capabilities.addShipped("lightning");
if ((await shown())?.accounts?.[0]?.agents.includes(LEAD) !== true)
	await s.capabilities.setKey("lightning", TOKEN, context, LEAD, "Savings");

const received = await s.core.receive(s.harness, {
	id: "m1",
	origin: { gateway: "fake", peer: OWNER },
	text: "pay this",
});
if (!("turn" in received)) throw new Error(`the message started no Turn: ${JSON.stringify(received)}`);
const ended = s.harness.waitForTask(received.turn as TaskId<TurnResult>, context).then(() => true);
const web = { gateway: "web", peer: OWNER };
while (!(await Promise.race([ended, new Promise<false>((r) => setTimeout(r, 10, false))]))) {
	for (const wait of await openWaits(s.harness)) {
		if (wait.ask.type !== "approval") continue;
		faults.hit("answer");
		noteAnswer(home, wait.ask.interrupted === true ? "retry" : "approve", wait.key);
		await ownerAnswer(s.harness, wait.key, "approve", web, "bearer", { type: "approval" });
	}
}

const outcome = (await s.harness.getTask(received.turn as TaskId<TurnResult>, context))?.state.outcome;
const parked = await stuck(s.harness);
console.log(
	JSON.stringify({
		outcome,
		parked,
		answers: answersGiven(home),
		open: (await openWaits(s.harness)).length,
		paid: paid().length,
		said: kept("answer.txt", () => ""),
		commits: faults.hits("commit:after"),
		points: Object.fromEntries(
			(["connection:call", "wallet:send", "connection:answered", "answer", "model"] as const).map((point) => [
				point,
				faults.hits(point),
			]),
		),
	}),
);
await s.close();
