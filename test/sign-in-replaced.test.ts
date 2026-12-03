/**
 * A replacement sign-in for the same account keeps the owner's permission, rebound to the new sign-in, and refuses a
 * draft prepared under the old one: an approval answers for the bytes and the sign-in it was shown, never another's.
 * Through the daemon's API alone, as the app answers: no browser.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	createModels,
	type FauxResponseFactory,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
} from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { expect, it } from "vitest";
import { Connected } from "../src/core/connections.ts";
import { Permissions } from "../src/core/permissions.ts";
import { context, openStore } from "../src/core/store.ts";
import { startDaemon } from "../src/daemon.ts";
import { ownerToken } from "../src/home.ts";
import { connectionDefinition } from "./fixtures/connected.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { tempHome, until } from "./helpers.ts";

const Account = Type.Object({ key: Type.String(), generation: Type.String() });
const Status = Type.Object({
	waits: Type.Array(Type.Object({ key: Type.String(), ask: Type.Object({ args: Type.Object({ account: Account }) }) })),
});
const Grants = Type.Object({
	permissions: Type.Array(Type.Object({ id: Type.String(), scope: Type.String(), agent: Type.String() })),
});

it("a replacement sign-in keeps the permission, rebound to it, and refuses a draft prepared under the old one", async () => {
	const fake = await startFakeMcp({ auth: "oauth" });
	fake.user = "ana";
	const sent: { title: unknown; token: string }[] = [];
	const refused: string[] = [];
	const told: string[] = [];
	fake.onCall = async (_tool, args, authorization) => {
		sent.push({ title: args.title, token: authorization.slice(7) });
		return { text: "Created the invented event." };
	};
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const shipped = join(home, "shipped");
	await mkdir(shipped);
	await writeFile(
		join(shipped, "cal.json"),
		connectionDefinition({ url: fake.url, auth: "oauth", account: "get_me.login", reads: ["list_events"] }),
	);
	const token = await ownerToken(home);
	const models = createModels();
	const faux = fauxProvider();
	models.setProvider(faux.provider);
	const respond: FauxResponseFactory = (request) => {
		const last = request.messages.filter((message) => message.role !== "system").at(-1);
		if (last?.role === "toolResult" && last.toolName === "message_user") return fauxAssistantMessage("Done.");
		if (last?.role === "toolResult" && last.isError) refused.push(JSON.stringify(last.content));
		if (last?.role === "toolResult" && last.toolName !== "tool_search") {
			const text = last.isError
				? "The old draft could not run. The sign-in changed."
				: "The invented event was created.";
			told.push(text);
			return fauxAssistantMessage([fauxToolCall("message_user", { text })], { stopReason: "toolUse" });
		}
		const user = [...request.messages].reverse().find((message) => message.role === "user");
		const title = JSON.stringify(user?.content).includes("old draft") ? "Old tea" : "Tea";
		const offered = new Set<string>();
		for (const message of request.messages)
			if (message.role === "system") {
				for (const tool of message.toolsAdded ?? []) offered.add(tool.name);
				for (const tool of message.toolsRemoved ?? []) offered.delete(tool.name);
			}
		return fauxAssistantMessage(
			[
				offered.has("cal__create_event")
					? fauxToolCall("cal__create_event", { title, day: "mon" })
					: fauxToolCall("tool_search", { query: "cal__create_event", limit: 5 }),
			],
			{ stopReason: "toolUse" },
		);
	};
	faux.setResponses(Array.from({ length: 100 }, () => respond));
	const daemon = await startDaemon({ home, port: 0, models, shipped, box: hostBox(home), log: () => {} });
	const base = `http://127.0.0.1:${daemon.port}`;
	const api = async <T extends TSchema>(schema: T, path: string, body?: object) => {
		const response = await fetch(`${base}/api${path}`, {
			method: body ? "POST" : "GET",
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
		const result: unknown = await response.json();
		assert.ok(Value.Check(schema, result), `Invalid response from ${path}`);
		return result satisfies Static<T>;
	};
	const say = (text: string) => api(Type.Unknown(), "/messages", { id: randomUUID(), thread: "agent:sancho", text });
	const open = () => until(async () => (await api(Status, "/status")).waits[0]);
	let oldGeneration = "";
	let permissionId = "";
	try {
		await api(Type.Unknown(), "/capabilities/connections/cal/add", {});
		const signIn = async (again: boolean) => {
			const started = await api(Type.Object({ url: Type.String() }), "/capabilities/connections/cal/signin", {
				agent: "sancho",
				...(again ? { account: "ana" } : {}),
			});
			const consent = await fetch(started.url, { redirect: "manual" });
			const callback = consent.headers.get("location");
			assert.ok(callback);
			expect((await fetch(callback, { redirect: "manual" })).status).toBe(302);
		};
		await signIn(false);
		const listed = await api(
			Type.Object({
				connections: Type.Array(
					Type.Object({ name: Type.String(), accepted: Type.Object({ version: Type.String() }) }),
				),
			}),
			"/capabilities",
		);
		const cal = listed.connections.find((connection) => connection.name === "cal");
		assert.ok(cal);
		await api(Type.Unknown(), "/capabilities/connections/cal/tools", {
			version: cal.accepted.version,
			settings: { create_event: "ask" },
		});
		const originalTokens = new Set(fake.tokens);

		await say("Create tea.");
		const first = await open();
		oldGeneration = first.ask.args.account.generation;
		await api(Type.Unknown(), `/waits/${first.key}`, {
			answer: "approve",
			type: "approval",
			via: "web",
			permission: { scope: "always" },
		});
		await until(() => sent.length === 1 && told.length === 1);
		const before = (await api(Grants, "/control")).permissions;
		expect(before).toHaveLength(1);
		assert.ok(before[0]);
		permissionId = before[0].id;

		await say("Prepare the old draft.");
		const pending = await open();
		expect(pending.ask.args.account.generation).toBe(oldGeneration);
		await signIn(true);
		expect((await api(Grants, "/control")).permissions).toEqual(before);
		const connections = await api(
			Type.Object({
				connections: Type.Array(
					Type.Object({
						name: Type.String(),
						accounts: Type.Array(Type.Object({ account: Type.String(), agents: Type.Array(Type.String()) })),
					}),
				),
			}),
			"/capabilities",
		);
		expect(connections.connections.find((item) => item.name === "cal")?.accounts).toMatchObject([
			{ account: "ana", agents: ["sancho"] },
		]);
		// what the app sends for Allow, nothing ticked: the draft as shown
		await api(Type.Unknown(), `/waits/${pending.key}`, { answer: "approve", type: "approval", via: "web", edits: {} });
		await until(() => told.length === 2);
		expect(told[1]).toBe("The old draft could not run. The sign-in changed.");
		expect(sent).toHaveLength(1);
		expect(refused).toHaveLength(1);
		expect(refused[0]).toContain("the sign-in changed since this was prepared");
		expect((await api(Status, "/status")).waits).toEqual([]);

		await say("Create fresh tea.");
		await until(() => sent.length === 2 && told.length === 3);
		expect(sent.map((call) => call.title)).toEqual(["Tea", "Tea"]);
		assert.ok(sent[1]);
		expect(originalTokens.has(sent[1].token)).toBe(false);
		expect((await api(Status, "/status")).waits).toEqual([]);
	} finally {
		await daemon.close();
		await fake.close();
	}
	const store = await openStore(home, { models, registry: createRegistry() });
	try {
		const generation = (await store.snapshot(Connected, context))?.accounts.cal?.ana?.generation;
		expect(generation).not.toBe(oldGeneration);
		const permissions = (await store.snapshot(Permissions, context))?.permissions;
		expect(Object.keys(permissions ?? {})).toEqual([permissionId]);
		expect(permissions?.[permissionId]?.match.account).toEqual({ key: "ana", generation });
	} finally {
		await store.close(context);
	}
}, 110_000);
