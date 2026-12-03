/**
 * A routine's held request, recovered after a restart, is an approval in its parent's chat: approving it sends the
 * bytes once and the run's report follows; archiving the agent first ends the ask, and answering it then is refused
 * with nothing sent. Through the daemon's API as the app answers: no browser.
 */

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { expect, it } from "vitest";
import type { BoxEgress } from "../src/box/box.ts";
import { AgentChats, LEAD } from "../src/core/agents.ts";
import type { HeldRequest } from "../src/core/egress.ts";
import { RoutineRuns } from "../src/core/routines.ts";
import { context, openStore } from "../src/core/store.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { ownerToken } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until } from "./helpers.ts";

const REPORT = "The retained request finished.";
const Waits = Type.Object({ waits: Type.Array(Type.Object({ key: Type.String(), chat: Type.Number() })) });

it.each(["approve", "archive"])(
	"a recovered routine approval: %s",
	async (action) => {
		const home = await tempHome();
		await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
		const token = await ownerToken(home);
		const models = createModels();
		const faux = fauxProvider();
		models.setProvider(faux.provider);
		faux.setResponses(
			Array.from({ length: 100 }, () => (request) => {
				const last = request.messages.filter((message) => message.role !== "system").at(-1);
				if (last?.role !== "user") return fauxAssistantMessage("Done.");
				const report = JSON.stringify(last.content).includes("<held-request-result>");
				return fauxAssistantMessage(
					[fauxToolCall("message_user", { text: report ? REPORT : "The routine checked the request." })],
					{ stopReason: "toolUse" },
				);
			}),
		);
		const call = async <T extends TSchema>(
			daemon: Daemon,
			path: string,
			schema: T,
			body?: object,
			method = body === undefined ? "GET" : "POST",
		): Promise<Static<T>> => {
			const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
				method,
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			});
			expect(response.ok, `${path}: ${response.status}`).toBe(true);
			const value: unknown = await response.json();
			assert.ok(Value.Check(schema, value));
			return value;
		};
		const start = (egress?: BoxEgress) =>
			startDaemon({
				home,
				port: 0,
				models,
				log: () => {},
				box: { ...hostBox(home), ...(egress === undefined ? {} : { egress }) },
			});
		const first = await start();
		try {
			if (action === "archive")
				await call(
					first,
					"/agents/mara",
					Type.Unknown(),
					{
						base: null,
						text: "---\nname: Mara\ndescription: A second active agent\n---\nBrief and careful.\n",
					},
					"PUT",
				);
			const made = await call(first, "/routines", Type.Object({ id: Type.String(), name: Type.String() }), {
				agent: LEAD,
				description: "Receipt check",
				when: "every 24h",
				ask: "Check the request.",
			});
			await call(first, `/routines/${made.id}/run`, Type.Unknown(), { key: "run-once" });
			const Runs = Type.Object({ runs: Type.Array(Type.Object({ state: Type.String() })) });
			await until(async () =>
				(await call(first, `/routines/${made.id}/runs`, Runs)).runs.some((run) => run.state === "said"),
			);
		} finally {
			await first.close();
		}
		const stored = await openStore(home, { models, registry: createRegistry() });
		let execution: number;
		let parent: number;
		try {
			const runs = Object.entries((await stored.snapshot(RoutineRuns, context))?.runs ?? {});
			expect(runs).toHaveLength(1);
			const [run] = runs;
			assert.ok(run);
			execution = Number(run[0]);
			parent = run[1].chat;
			expect((await stored.snapshot(AgentChats, context))?.chats[execution]).toBeUndefined();
		} finally {
			await stored.close(context);
		}
		const request: HeldRequest = {
			ticket: "t0000000042",
			chat: execution,
			at: Date.now(),
			method: "POST",
			scheme: "https",
			host: "example.com",
			port: 443,
			path: "/routine-receipt",
			headers: [["content-type", "text/plain"]],
			body: Buffer.from("Invented retained request").toString("base64"),
		};
		let pending = [request];
		const sent: HeldRequest[] = [];
		const egress: BoxEgress = {
			env: () => ({}),
			source: () => {},
			configure: async () => "told",
			pass: async () => {},
			receiptChats: async () => (pending.length === 0 ? [] : [execution]),
			take: async () => ({ held: [...pending], reads: [], readBytes: 0 }),
			ack: async (_chat, _bytes, ids) => {
				pending = pending.filter((one) => !ids.includes(one.ticket));
			},
			replay: async (request) => {
				sent.push(request);
				return { status: 200, reason: "OK", headers: [], body: Buffer.from("Accepted").toString("base64") };
			},
		};
		const second = await start(egress);
		try {
			await until(async () => (await call(second, "/status", Waits)).waits.length === 1);
			const [wait] = (await call(second, "/status", Waits)).waits;
			assert.ok(wait);
			expect(sent).toEqual([]);
			if (action === "archive") {
				// what the app's Archive sends: the agent's file in effect, its state archived
				const Agents = Type.Array(
					Type.Object({
						name: Type.String(),
						accepted: Type.Optional(Type.Object({ sha: Type.String(), text: Type.String() })),
					}),
				);
				const sancho = (await call(second, "/agents", Agents)).find((agent) => agent.name === "sancho")?.accepted;
				assert.ok(sancho);
				await call(
					second,
					"/agents/sancho",
					Type.Unknown(),
					{ base: sancho.sha, text: sancho.text.replace(/^---\n/, "---\nstate: archived\n") },
					"PUT",
				);
				await until(async () => (await call(second, "/status", Waits)).waits.length === 0);
				const stale = await fetch(`http://127.0.0.1:${second.port}/api/waits/${wait.key}`, {
					method: "POST",
					headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
					body: JSON.stringify({ answer: "approve", type: "approval", via: "web" }),
				});
				expect(stale.ok).toBe(false);
				expect(await stale.json()).toEqual({ error: "no open ask has this id" });
				expect(sent).toEqual([]);
				return;
			}
			await call(second, `/waits/${wait.key}`, Type.Unknown(), {
				answer: "approve",
				type: "approval",
				via: "web",
				edits: {},
			});
			await until(() => sent.length === 1);
			expect(sent).toEqual([request]);
			// the run's report of what the request answered lands in its parent's chat, as the owner reads it
			const Rows = Type.Array(Type.Object({ chat: Type.Number(), excerpt: Type.Optional(Type.String()) }));
			await until(async () =>
				(await call(second, "/chats", Rows)).find((row) => row.chat === parent)?.excerpt?.includes(REPORT),
			);
			expect(sent).toEqual([request]);
			expect((await call(second, "/status", Waits)).waits).toEqual([]);
		} finally {
			await second.close();
		}
	},
	60_000,
);
