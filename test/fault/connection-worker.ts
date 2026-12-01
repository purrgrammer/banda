/**
 * The process the connection fault suite kills: a calendar banda ships that signs in with OAuth; the owner adds it and
 * signs in; then one owner message whose run reads the calendar and creates an event, which the owner
 * approves. A run interrupted while it created the event asks to run it again, and the owner says no, so a write that
 * may have reached the server is never sent twice. Every step is safe to repeat, as each process does them again from
 * the start; the fake server, in the test's own process, keeps counting across kills. Prints a summary as its last line.
 *
 * With "code", the definition names its client and the owner signs in by code, typed on the fake server's page; a sign-in by
 * code dies with the process that waited for it, so a restart starts it again.
 *
 * With "carry", the run reaches its draft for the event, and the store is opened again on a build whose definition says
 * create_event only reads. The old approval is refused, gives no permission, and the owner denies the old draft.
 * A fresh owner message asks again under the owner's Ask setting and is approved once. With "carry-deny", there is
 * no fresh request, so any call that went on as a read, unasked, is seen at once at the server.
 *
 * With "shipped", the calendar is a definition banda ships, the owner adds it as a switch. With "remove", the owner adds
 * it, signs in, and removes it: the process ends with no fact, no account and no credential of it, whatever was killed.
 *
 * With "upload", the event's title is media banda uploads first (`uploads`): an image the chat holds, uploaded once the
 * owner approves, its id in the title. A kill around an upload asks again, and the owner says no: the event is never
 * made twice, and never without its approval.
 *
 * argv: home, the fake server's URL, "callback" or "code" or another mode, fault schedule JSON (Fault[])
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { TaskId } from "@earendil-works/pi-durable";
import { hold } from "../../src/core/blobs.ts";
import { Connected } from "../../src/core/connections.ts";
import { OWNER } from "../../src/core/gateway.ts";
import { Permissions } from "../../src/core/permissions.ts";
import { openWaits, status } from "../../src/core/status.ts";
import { context } from "../../src/core/store.ts";
import type { TurnResult } from "../../src/core/turn.ts";
import { answer } from "../../src/core/wait.ts";
import { connectionDefinition, openConnected, signInAsOwner, typingAt } from "../fixtures/connected.ts";
import { answerNudge } from "../fixtures/models.ts";
import { type Fault, type FaultPoint, Faults } from "./faults.ts";
import { answersGiven, noteAnswer, ownerAnswer } from "./owner.ts";

const [home, url, mode, scheduleJson] = process.argv.slice(2) as [
	string,
	string,
	(
		| "callback"
		| "code"
		| "shipped"
		| "remove"
		| "remove-server"
		| "rule"
		| "address"
		| "mcp"
		| "carry"
		| "carry-deny"
		| "upload"
	),
	string,
];
const carrying = mode === "carry" || mode === "carry-deny";
const byCode = mode === "code" || mode === "shipped" || mode === "remove" || carrying;
const calendar = connectionDefinition({
	url,
	auth: "oauth",
	// "rule": the read is list_events only for day=mon, the call the model makes; any other day would ask
	reads: [mode === "rule" ? "list_events(day=mon)" : "list_events"],
	// the write the run makes, named: a tool the server lists and the definition does not name waits off
	needs: { create_event: ["calendar"] },
	...(byCode ? { client: "banda-app", scopes: ["calendar"] } : {}),
	...(mode === "upload"
		? {
				uploads: {
					create_event: { arg: "title", tool: "send_payment", file: "amount", with: { to: "x" }, id: "data.id" },
				},
			}
		: {}),
});
// "upload": the image the event's title carries, by its sha
const IMAGE = Buffer.from("an image, as far as anyone knows");
const IMAGE_SHA = createHash("sha256").update(IMAGE).digest("hex");
// "carry": what the next build ships, which says the tool of the waiting draft only reads
const nextBuild = connectionDefinition({
	url,
	auth: "oauth",
	reads: ["list_events", "create_event"],
	client: "banda-app",
	scopes: ["calendar"],
});
// what banda ships, in a folder of its own: every mode but the servers the owner adds
const shipped = join(home, "shipped");
const shipping = mode !== "address" && mode !== "mcp" && mode !== "remove-server";
if (shipping && !existsSync(shipped)) {
	mkdirSync(shipped, { recursive: true });
	writeFileSync(
		join(shipped, "cal.json"),
		mode === "shipped" || mode === "remove"
			? JSON.stringify({
					service: "Calendar",
					about: "Your days",
					url,
					auth: "oauth",
					client: "banda-app",
					scopes: ["calendar"],
					reads: ["list_events"],
					needs: { create_event: ["calendar"] },
				})
			: calendar,
	);
}
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);

// the model: after the owner's message, read Monday; after that, create the event; then done
const respond = (ctx: { messages: readonly { role: string; content: unknown }[] }) => {
	faults.hit("model");
	const heed = answerNudge(ctx.messages);
	if (heed !== undefined) return heed;
	const after = ctx.messages.length - [...ctx.messages].reverse().findIndex((m) => m.role === "user");
	const results = ctx.messages.slice(after).filter((m) => m.role === "toolResult").length;
	const fresh = ctx.messages.some(
		(m) => m.role === "user" && JSON.stringify(m.content).includes("fresh tea on monday"),
	);
	// "upload": the owner's first word, which only opens the chat the image is put in
	const last = [...ctx.messages].reverse().find((m) => m.role === "user");
	if (results === 0 && JSON.stringify(last?.content ?? "").includes("hello")) return fauxAssistantMessage("Hi.");
	if (results === 0)
		return fauxAssistantMessage([fauxToolCall("cal__list_events", { day: "mon" }, { id: fresh ? "fresh-c1" : "c1" })], {
			stopReason: "toolUse",
		});
	if (results === 1)
		return fauxAssistantMessage(
			[
				fauxToolCall(
					"cal__create_event",
					{ title: mode === "upload" ? [IMAGE_SHA] : fresh ? "Fresh tea" : "Tea", day: "mon" },
					{ id: fresh ? "fresh-c2" : "c2" },
				),
			],
			{
				stopReason: "toolUse",
			},
		);
	return fauxAssistantMessage("Done.");
};

const open = () =>
	openConnected({
		home,
		respond: respond as never,
		wrapStorage: (storage) => faults.storage(storage),
		fault: (point) => faults.hit(point as FaultPoint),
		...(shipping ? { shipped } : {}),
	});
let s = await open();

const hasRecord = async () => (await s.harness.snapshot(Connected, context))?.servers.cal !== undefined;

// "remove-server": a server the owner added, then removed; a kill anywhere ends with it gone
if (mode === "remove-server") {
	const removing = join(home, "removing");
	if (!existsSync(removing)) {
		await s.capabilities.addMcp({ url, service: "Cal" });
		writeFileSync(removing, "");
	}
	if (await hasRecord()) await s.capabilities.remove("cal");
	const connected = await s.harness.snapshot(Connected, context);
	console.log(
		JSON.stringify({
			record: await hasRecord(),
			listed: connected?.connections.cal !== undefined,
			reads: connected?.reads.cal !== undefined,
		}),
	);
	await s.close();
	process.exit(0);
}

// "remove": added and signed in to once, then removed; a kill after it was removed leaves it for the next start to
// finish, and adding it again is what must not happen
if (mode === "remove") {
	const removing = join(home, "removing");
	if (!existsSync(removing)) {
		if ((await s.harness.snapshot(Connected, context))?.added.cal === undefined) await s.capabilities.addShipped("cal");
		const before = (await s.capabilities.view()).connections.find((c) => c.name === "cal");
		if (before?.state === "sign-in") {
			const signed = await signInAsOwner(s.capabilities, "cal", { fake: typingAt(new URL(url).origin) });
			if (!signed.ok) throw new Error(signed.words);
		}
		writeFileSync(removing, "");
	}
	if ((await s.harness.snapshot(Connected, context))?.added.cal !== undefined) await s.capabilities.remove("cal");
	const connected = await s.harness.snapshot(Connected, context);
	console.log(
		JSON.stringify({
			added: connected?.added.cal !== undefined,
			accounts: Object.keys(connected?.accounts.cal ?? {}),
			listed: connected?.connections.cal !== undefined,
			credentials: existsSync(join(home, "auth", "connections", "cal"))
				? readdirSync(join(home, "auth", "connections", "cal")).length
				: 0,
			commits: faults.hits("commit:after"),
		}),
	);
	await s.close();
	process.exit(0);
}

// the agent proposes it, or the owner adds the one banda ships
// "mcp": the owner sets it up from Connections, and after a kill sets it up again: the same connection, never a second
if (mode === "mcp") {
	const named = await s.capabilities.addMcp({ url, service: "Cal" });
	if (named !== "cal") throw new Error(`setting it up again made ${named}, not cal`);
} else if (mode === "address") {
	if (!(await hasRecord())) await s.capabilities.addByAddress(url, context, "cal");
} else if ((await s.harness.snapshot(Connected, context))?.added.cal === undefined)
	await s.capabilities.addShipped("cal");
// and signs in, unless the credentials are in already (the start listed its tools then)
const state = (await s.capabilities.view()).connections.find((c) => c.name === "cal")?.state;
if (state === "sign-in") {
	const signed = await signInAsOwner(s.capabilities, "cal", byCode ? { fake: typingAt(new URL(url).origin) } : {});
	if (!signed.ok) throw new Error(signed.words);
}
// "address": its reads are none at first; the owner lets what the server says only reads run without asking
if (mode === "address" || mode === "mcp") {
	const hinted = ((await s.capabilities.view()).connections.find((c) => c.name === "cal")?.tools ?? [])
		.filter((t) => t.classed?.kind === "read" && t.classed.from === "server")
		.map((t) => t.title);
	const seen = (await s.capabilities.view()).connections.find((c) => c.name === "cal")?.accepted?.version;
	if (hinted.includes("list_events") && seen !== undefined)
		await s.capabilities.setTools("cal", { list_events: "allow" }, seen);
	// and sets one of them to ask: the same after a kill, whichever side of the commit it died on
	const current = (await s.capabilities.view()).connections.find((c) => c.name === "cal");
	if (current?.accepted?.version !== undefined)
		await s.capabilities.setTools("cal", { whoami: "ask" }, current.accepted.version);
}

// "upload": a chat opened by a first word, and the image put in it, before the message that makes the event
if (mode === "upload") {
	const opened = await s.core.receive(s.harness, { id: "m0", origin: { gateway: "fake", peer: OWNER }, text: "hello" });
	if (!("turn" in opened)) throw new Error(`the first word started no Turn: ${JSON.stringify(opened)}`);
	await s.harness.waitForTask(opened.turn as TaskId<TurnResult>, context);
	const sha = await s.blobs.put(IMAGE);
	if (sha !== IMAGE_SHA) throw new Error("the image's hash moved");
	await s.harness.commit(
		(tx) => hold(tx, opened.chat, { sha, name: "cat.png", mimeType: "image/png", size: IMAGE.byteLength }, "owner", 1),
		context,
	);
}

const received = await s.core.receive(s.harness, {
	id: "m1",
	origin: { gateway: "fake", peer: OWNER },
	text: "tea on monday",
});
if (!("turn" in received)) throw new Error(`the message started no Turn: ${JSON.stringify(received)}`);
const onNextBuild = join(home, "on-next-build");
if (carrying && !existsSync(onNextBuild)) {
	while (!(await openWaits(s.harness)).some((wait) => wait.ask.type === "approval"))
		await new Promise((resolve) => setTimeout(resolve, 10));
	writeFileSync(join(shipped, "cal.json"), nextBuild);
	writeFileSync(onNextBuild, "");
	await s.close();
	s = await open();
}
const web = { gateway: "web", peer: OWNER };
async function finish(turn: number, stale: boolean) {
	const ended = s.harness.waitForTask(turn as TaskId<TurnResult>, context).then(() => true);
	while (!(await Promise.race([ended, new Promise<false>((r) => setTimeout(r, 10, false))]))) {
		for (const wait of await openWaits(s.harness)) {
			if (wait.ask.type !== "approval") continue;
			faults.hit("answer");
			if (stale) {
				const refused = await answer(s.harness, wait.key, "approve", web, "bearer", {
					approving: { permission: { scope: "always" } },
				});
				if (
					!("refused" in refused) ||
					refused.refused !== "the connection tool changed since this approval was prepared"
				)
					throw new Error(`an old approval was not refused after definition turnover: ${JSON.stringify(refused)}`);
				if (Object.keys((await s.harness.snapshot(Permissions, context))?.permissions ?? {}).length !== 0)
					throw new Error("an old approval gave a permission after definition turnover");
				noteAnswer(home, "refused", wait.key);
			}
			const again = wait.ask.interrupted === true;
			const no = stale || again;
			noteAnswer(home, again ? "no-again" : no ? "deny" : "approve", wait.key);
			await ownerAnswer(s.harness, wait.key, no ? "deny" : "approve", web, "bearer");
		}
	}
	return (await s.harness.getTask(turn as TaskId<TurnResult>, context))?.state.outcome;
}
const oldOutcome = await finish(received.turn, carrying);
let outcome = oldOutcome;
if (mode === "carry") {
	const version = (await s.capabilities.view()).connections.find((c) => c.name === "cal")?.accepted?.version;
	await s.capabilities.setTools("cal", { create_event: "ask" }, version);
	const fresh = await s.core.receive(s.harness, {
		id: "m2",
		origin: { gateway: "fake", peer: OWNER },
		text: "fresh tea on monday",
	});
	if (!("turn" in fresh)) throw new Error(`the fresh message started no Turn: ${JSON.stringify(fresh)}`);
	outcome = await finish(fresh.turn, false);
}

const { parked } = await status(s.harness);
const accepted = (await s.harness.snapshot(Connected, context))?.added.cal !== undefined || (await hasRecord());
const connected = (await s.harness.snapshot(Connected, context))?.connections.cal !== undefined;
const answers = answersGiven(home);
const due = (await s.harness.snapshot(Connected, context))?.connections.cal?.due === true;
console.log(
	JSON.stringify({
		outcome,
		oldOutcome,
		permissions: Object.keys((await s.harness.snapshot(Permissions, context))?.permissions ?? {}),
		parked,
		accepted,
		connected,
		answers,
		due,
		open: (await openWaits(s.harness)).length,
		commits: faults.hits("commit:after"),
		points: Object.fromEntries(
			(
				[
					"connection:carry",
					"connection:carried",
					"connection:stays-write",
					"connection:call",
					"connection:answered",
					"connection:upload",
					"connection:uploaded",
					"answer",
					"model",
				] as const
			).map((point) => [point, faults.hits(point)]),
		),
	}),
);
await s.close();
