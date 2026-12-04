/**
 * Cut the owner's acceptance of a group an earlier banda's agent proposed at commits; reopen and retry the same request
 * to prove one result. No tool proposes a group now (`create_group` makes one at once), so the proposal is seeded as
 * `propose_group` recorded it: a home may still hold one.
 */
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, type Context as ModelContext } from "@earendil-works/pi-ai";
import {
	type ConversationId,
	createRegistry,
	type JsonObject,
	type Storage,
	type TaskId,
} from "@earendil-works/pi-durable";
import { Accepted, AgentChats, agentPath, shaOf } from "../../src/core/agents.ts";
import { BlobStore } from "../../src/core/blobs.ts";
import type { Gateway } from "../../src/core/gateway.ts";
import { OWNER } from "../../src/core/gateway.ts";
import { Groups } from "../../src/core/groups.ts";
import {
	PROPOSAL_DECIDED,
	PROPOSAL_ENTRY,
	PROPOSAL_RESULT,
	type Proposal,
	Proposals,
} from "../../src/core/proposals.ts";
import { context, openStore } from "../../src/core/store.ts";
import { defineCore, type TurnResult } from "../../src/core/turn.ts";
import type { Area, Deps } from "../../src/server/routes/area.ts";
import { proposals as proposalArea } from "../../src/server/routes/proposals.ts";
import { FAUX_MODEL } from "../fixtures/models.ts";
import { type Fault, Faults, InjectedFault } from "./faults.ts";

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
const gateway: Gateway = {
	name: "fake",
	strength: "bearer",
	can: { buttons: false, files: false, threads: true },
	start() {},
	async send() {
		return "sent";
	},
};
const registry = createRegistry();
const faux = fauxProvider();
const models = createModels();
models.setProvider(faux.provider);
const respond = (request: ModelContext) => {
	const last = request.messages.at(-1);
	const words = last?.role === "user" ? last.content : "";
	const input =
		typeof words === "string" ? words : words.map((part) => (part.type === "text" ? part.text : "")).join("\n");
	return fauxAssistantMessage(input === "" ? "done" : "done");
};
faux.setResponses(Array.from({ length: 100 }, () => respond as never));
const core = defineCore({
	blobs: new BlobStore(join(home, "blobs")),
	gateway: () => gateway,
	model: () => FAUX_MODEL,
	registry,
});
registry.install(core.extension);
const inbound = {
	id: "owner-propose-1",
	origin: { gateway: "fake", peer: OWNER, thread: "main" },
	text: "propose a research group",
	agent: "sancho",
} as const;

type Running = {
	harness: Awaited<ReturnType<typeof openStore>>;
	route: NonNullable<Area["route"]>;
};
async function setup(): Promise<Running> {
	const harness = await openStore(home!, { models, registry, wrapStorage });
	await harness.commit(async (tx) => {
		const accepted = await tx.doc(Accepted);
		for (const [id, name] of [
			["sancho", "Sancho"],
			["reader", "Reader"],
		]) {
			const text = `---\nname: ${name}\ndescription: ${name} agent\nstate: active\n---\nYou are ${name}.\n`;
			accepted.files[agentPath(id)] ??= { text, sha: shaOf(text), at: 1 };
		}
		await tx.doc(Proposals);
	}, context);
	harness.resume();
	const deps = { harness, core, workspace: {} as Deps["workspace"], changed() {} } as unknown as Deps;
	const area = proposalArea.start?.(deps);
	if (area?.route === undefined) throw new Error("proposal route is missing");
	await harness.commit(async (tx) => void (await tx.doc(Proposals)), context);
	return { harness, route: area.route };
}

async function perform(current: Running) {
	const started = await core.receive(current.harness, inbound);
	if ("turn" in started) await current.harness.waitForTask(started.turn as TaskId<TurnResult>, context);
	// the proposal as the earlier tool recorded it, once: its card's entry in the chat with it
	await current.harness.commit(async (tx) => {
		const doc = await tx.doc(Proposals);
		if (doc.proposals.legacy !== undefined) return;
		const chat = (await tx.doc(AgentChats)).chats;
		const source = Number(Object.keys(chat).find((id) => chat[id] === "sancho"));
		const seeded: Proposal = {
			id: "legacy",
			chat: source,
			from: "sancho",
			kind: "group",
			name: "Research",
			members: ["sancho", "reader"],
			memberNames: ["Sancho", "Reader"],
			at: 1,
			state: "pending",
		};
		doc.proposals.legacy = seeded as unknown as JsonObject;
		await tx.appendEntry(source as ConversationId, { kind: PROPOSAL_ENTRY, data: seeded as unknown as JsonObject });
	}, context);
	const doc = await current.harness.snapshot(Proposals, context);
	const proposal = Object.values(doc?.proposals ?? {})
		.map((value) => value as unknown as Proposal)
		.find((value) => value.kind === "group");
	if (proposal === undefined) throw new Error("the group proposal was not seeded");
	await current.route({
		method: "POST",
		path: `/proposals/${encodeURIComponent(proposal.id)}`,
		url: new URL(`http://localhost/api/proposals/${encodeURIComponent(proposal.id)}`),
		api: 1,
		json: async () => ({ action: "accept" }),
		signal: AbortSignal.abort(),
	});
}

/** What the acceptance left, read with no fault armed. */
async function observe(current: Running) {
	const state = await current.harness.snapshot(Proposals, context);
	const groups = await current.harness.snapshot(Groups, context);
	const proposal = Object.values(state?.proposals ?? {})
		.map((value) => value as unknown as Proposal)
		.find((value) => value.kind === "group");
	if (proposal === undefined) throw new Error("missing proposal after acceptance");
	const entries = await current.harness.commit(
		(tx) => tx.scanEntries({ conversationId: proposal.chat as ConversationId, order: "descending" }, 30),
		context,
	);
	return {
		state: proposal.state,
		rooms: Object.keys(groups?.groups ?? {}).length,
		room: groups?.proposalRooms?.[proposal.id],
		proposals: entries.items.filter((entry) => entry.kind === PROPOSAL_ENTRY).length,
		results: entries.items.filter((entry) => entry.kind === PROPOSAL_RESULT).length,
		decided: entries.items.filter((entry) => entry.kind === PROPOSAL_DECIDED).length,
	};
}

/** Whether the request of the attempt under way answered: what it committed was acknowledged. */
let acknowledged = false;

/** Accept the proposal with the schedule armed, then read what it left. */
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

// The injected failure fails the whole Session, whichever commit it hit: pi-durable's group-commit writer stores the
// commits of background tasks (the room's nudge turn, the admit task) with the acceptance's or after it, so a failure
// can reach the observation as well as the request. A request that failed is the owner's to press again, after banda
// reopens. One that answered was acknowledged: its acceptance must still be there once reopened, read before anything
// is pressed again, so a commit the writer lost after acknowledging it fails the sweep instead of being redone. A
// failure that carries no injected fault, or one in the retried attempt, is real and throws.
let current = await setup();
let summary: Awaited<ReturnType<typeof observe>>;
try {
	summary = await attempt(current);
} catch (error) {
	if (!injected(error)) throw error;
	await current.harness.close(context).catch(() => {});
	current = await setup();
	if (acknowledged) {
		summary = await observe(current);
		if (summary.state !== "accepted" || summary.results !== 1 || summary.rooms !== 1)
			throw new Error(`an acknowledged acceptance was lost on reopening: ${JSON.stringify(summary)}`);
	} else summary = await attempt(current);
}
console.log(JSON.stringify({ ...summary, commits: faults.hits("commit:after") }));
await current.harness.close(context);
