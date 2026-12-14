/**
 * A recovered approval whose agent is archived around the owner's answer settles: no Wait stays open and no task stays
 * live, whichever comes first, the archive or the answer, and when the archive lands while the approved request is
 * being sent. Each order is forced, not raced, and a restart (the store closed and opened again) is tried at each step.
 */

import assert from "node:assert/strict";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createRegistry, type Harness, type TaskId } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import {
	Accepted,
	AgentChats,
	acceptedAgent,
	agentPath,
	isArchived,
	LEAD,
	shaOf,
	startAs,
} from "../src/core/agents.ts";
import { stopArchived } from "../src/core/archive.ts";
import { BlobStore } from "../src/core/blobs.ts";
import { type EgressControl, type HeldRequest, sweepReceipts } from "../src/core/egress.ts";
import { type Gateway, OWNER, routeKey } from "../src/core/gateway.ts";
import { RoutineRuns } from "../src/core/routines.ts";
import { openWaits } from "../src/core/status.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineCore, Routes } from "../src/core/turn.ts";
import { answer } from "../src/core/wait.ts";
import { FAUX_MODEL } from "./fixtures/models.ts";
import { tempHome } from "./helpers.ts";

const web = { gateway: "web", peer: OWNER };

/** Where the owner archives, relative to their answer; `restart` closes and opens the store after that step. */
type Order = {
	readonly archive: "before answer" | "after answer" | "during send" | "during send, stopped" | "during send, closed";
	readonly restart?: "after archive" | "after answer";
};

async function scenario(order: Order) {
	const home = await tempHome();
	let acked = false;
	const sends: HeldRequest[] = [];
	let request: HeldRequest | undefined;
	let duringSend: (() => Promise<void>) | undefined;
	let stopping: Promise<void> | undefined;
	const proxy: EgressControl & { receiptChats(): Promise<readonly number[]> } = {
		async receiptChats() {
			return acked || request === undefined ? [] : [request.chat];
		},
		async take() {
			return { held: acked || request === undefined ? [] : [request], sent: [], reads: [], readBytes: 0 };
		},
		async ack() {
			acked = true;
		},
		async replay(sent) {
			sends.push(sent);
			await duringSend?.();
			return { status: 200, reason: "OK", headers: [], body: Buffer.from("ok").toString("base64") };
		},
	};
	const gateway: Gateway = {
		name: "fake",
		strength: "bearer",
		can: { buttons: false, files: false, threads: true },
		start() {},
		async send() {
			return "out";
		},
	};
	const core = defineCore({
		blobs: new BlobStore(`${home}/blobs`),
		gateway: () => gateway,
		model: () => FAUX_MODEL,
		retryDelay: () => 5,
	});
	const holding = core.held(proxy);
	const models = createModels();
	const faux = fauxProvider();
	models.setProvider(faux.provider);
	faux.setResponses(
		Array.from({ length: 50 }, () => (req) => {
			const last = req.messages.at(-1);
			return last?.role === "toolResult"
				? fauxAssistantMessage("Done.")
				: fauxAssistantMessage([fauxToolCall("message_user", { text: "ended" })], { stopReason: "toolUse" });
		}),
	);
	const registry = createRegistry();
	registry.install(core.extension);
	const open = () => openStore(home, { models, registry });
	const archive = (harness: Harness) =>
		harness.commit(async (tx) => {
			if (await isArchived(tx, LEAD)) return;
			const files = (await tx.doc(Accepted)).files;
			const file = files[agentPath(LEAD)];
			assert.ok(file !== undefined);
			const text = file.text.replace("---\n", "---\nstate: archived\n");
			files[agentPath(LEAD)] = { text, sha: shaOf(text), at: Date.now() };
			await core.agentChanged(tx, LEAD);
		}, context);

	// a routed chat and a completed routine run of it, as the fault worker makes them
	let harness = await open();
	const chat = await harness.commit(async (tx) => {
		const agent = await acceptedAgent(tx, LEAD);
		assert.ok(agent !== undefined);
		const tools = registry
			.snapshot()
			.tools()
			.map(({ tool }) => tool.name);
		const parent = await tx.createConversation({ ownership: { kind: "ownerless" } });
		await startAs(tx, parent.id, agent, { model: FAUX_MODEL, tools });
		const origin = { gateway: "fake", peer: OWNER, thread: "receipt" };
		const routes = await tx.doc(Routes);
		routes.chats[Number(parent.id)] = { agent: LEAD, origin };
		routes.routes[routeKey(origin)] = { chat: Number(parent.id) };
		const run = await tx.createConversation({ ownership: { kind: "ownerless" } });
		await startAs(tx, run.id, agent, { model: FAUX_MODEL, tools });
		(await tx.doc(RoutineRuns)).runs[Number(run.id)] = {
			agent: LEAD,
			routine: "receipt",
			chat: Number(parent.id),
			wake: { routine: "receipt", description: "Receipt", due: 1 },
		};
		delete (await tx.doc(AgentChats)).chats[Number(run.id)];
		return Number(run.id);
	}, context);
	request = {
		ticket: "t0000000090",
		chat,
		at: Date.now(),
		method: "POST",
		scheme: "https",
		host: "api.example.com",
		port: 443,
		path: "/v1/issues/90/comments",
		headers: [["Content-Type", "text/plain"]],
		body: Buffer.from("retained").toString("base64"),
	};
	const restart = async () => {
		await harness.close(context);
		harness = await open();
		await stopArchived(harness);
		harness.resume();
	};
	try {
		harness.resume();
		await sweepReceipts(holding, harness, Date.now, "recover", context);
		const [wait] = await untilOpen(harness);
		assert.ok(wait !== undefined);
		if (order.archive.startsWith("during send"))
			duringSend = async () => {
				duringSend = undefined;
				await archive(harness);
				// neither is awaited here: each waits on the release, which waits on this send
				if (order.archive === "during send, stopped") stopping = stopArchived(harness);
				if (order.archive === "during send, closed") stopping = restart();
			};
		if (order.archive === "before answer") {
			await archive(harness);
			await stopArchived(harness);
			if (order.restart === "after archive") await restart();
		}
		const first = await answer(harness, wait.key, "approve", web, "bearer");
		if (order.restart === "after answer") await restart();
		if (order.archive === "after answer") {
			await archive(harness);
			await stopArchived(harness);
			if (order.restart === "after archive") await restart();
		}
		// what the worker's loop does until it settles, with the same test of settled; never another answer
		const deadline = Date.now() + 10_000;
		let stopped = false;
		const refusals: unknown[] = [];
		for (;;) {
			if (stopping !== undefined && !stopped) {
				await stopping;
				stopped = true;
			}
			if (await harness.commit((tx) => isArchived(tx, LEAD), context)) await stopArchived(harness);
			const live = await liveTasks(harness);
			const waits = await openWaits(harness);
			// as the worker's owner does: every open approval is answered, and a refusal it can race is passed over
			for (const wait of waits) refusals.push(await answer(harness, wait.key, "approve", web, "bearer"));
			if (acked && live.length === 0 && waits.length === 0)
				return {
					first,
					sends: sends.length,
					archived: await harness.commit((tx) => isArchived(tx, LEAD), context),
				};
			if (Date.now() > deadline)
				throw new Error(`did not settle: ${JSON.stringify({ acked, live, waits, refusals: refusals.slice(-3) })}`);
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
	} finally {
		await harness.close(context);
	}
}

async function untilOpen(harness: Harness) {
	for (;;) {
		const waits = await openWaits(harness);
		if (waits.length > 0) return waits;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

async function liveTasks(harness: Harness) {
	const graph = await harness.watchTaskGraph(context);
	try {
		return await Promise.all(
			Object.values(graph.value.tasks).map(async (node) => ({
				kind: node.kind,
				graph: node.state.status,
				status: (await harness.getTask(node.id as TaskId, context))?.state.status,
			})),
		);
	} finally {
		await graph.stop();
	}
}

describe("a recovered approval archived around its answer settles", () => {
	const orders: Order[] = [
		{ archive: "before answer" },
		{ archive: "before answer", restart: "after archive" },
		{ archive: "after answer" },
		{ archive: "after answer", restart: "after answer" },
		{ archive: "after answer", restart: "after archive" },
		{ archive: "during send" },
		{ archive: "during send, stopped" },
		{ archive: "during send, closed" },
	];
	it.each(orders)(
		"archive $archive, restart $restart",
		async (order) => {
			const settled = await scenario(order);
			expect(settled.archived).toBe(true);
			expect(settled.sends).toBeLessThanOrEqual(1);
			// archiving ends the ask: the owner's answer after it finds nothing open, and nothing is sent
			if (order.archive === "before answer") {
				expect(settled.first).toEqual({ refused: "no open ask has this id" });
				expect(settled.sends).toBe(0);
			}
		},
		30_000,
	);
});
