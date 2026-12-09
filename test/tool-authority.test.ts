/**
 * A connection's tool that changed refuses the authority given for the old one and asks again: after a refresh the
 * "always" grant is gone, the old draft's approval is refused with the owner's tick and all, and a fresh request goes to
 * its own approval and runs with the new sign-in. Through the daemon's API as the app answers: no browser.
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
	getCurrentTools,
} from "@earendil-works/pi-ai";
import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { expect, it } from "vitest";
import type { ScopeKind } from "../src/core/permissions.ts";
import { startDaemon } from "../src/daemon.ts";
import { ownerToken } from "../src/home.ts";
import { scopeOf } from "../web/src/lib/permissions.ts";
import { connectionDefinition } from "./fixtures/connected.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { tempHome, until } from "./helpers.ts";

const Account = Type.Object({ key: Type.String(), generation: Type.String() });
const Status = Type.Object({
	waits: Type.Array(
		Type.Object({
			key: Type.String(),
			ask: Type.Object({
				args: Type.Object({
					title: Type.String(),
					account: Type.Optional(Account),
					as_account: Type.Optional(Account),
				}),
				scopes: Type.Optional(Type.Array(Type.Object({ scope: Type.String() }))),
			}),
		}),
	),
});
const Grants = Type.Object({
	permissions: Type.Array(Type.Object({ id: Type.String(), scope: Type.String(), agent: Type.String() })),
});
const Capabilities = Type.Object({
	connections: Type.Array(Type.Object({ name: Type.String(), accepted: Type.Object({ version: Type.String() }) })),
});

async function fixture(respond: FauxResponseFactory, connection: string) {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const shipped = join(home, "shipped");
	await mkdir(shipped);
	await writeFile(join(shipped, "cal.json"), connection);
	const token = await ownerToken(home);
	const models = createModels();
	const faux = fauxProvider();
	models.setProvider(faux.provider);
	faux.setResponses(Array.from({ length: 100 }, () => respond));
	const daemon = await startDaemon({ home, port: 0, models, shipped, box: hostBox(home), log: () => {} });
	const base = `http://127.0.0.1:${daemon.port}`;
	const post = (path: string, body: object) =>
		fetch(`${base}/api${path}`, {
			method: "POST",
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	const api = async <T extends TSchema>(schema: T, path: string, body?: object): Promise<Static<T>> => {
		const response =
			body === undefined
				? await fetch(`${base}/api${path}`, { headers: { authorization: `Bearer ${token}` } })
				: await post(path, body);
		if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
		const result: unknown = await response.json();
		assert.ok(Value.Check(schema, result), `Invalid response from ${path}`);
		return result;
	};
	return {
		api,
		post,
		say: (text: string) => api(Type.Object({}), "/messages", { id: randomUUID(), thread: "agent:sancho", text }),
		close: () => daemon.close(),
	};
}

it("a changed tool refuses old authority and asks again", async () => {
	const fake = await startFakeMcp({ auth: "oauth" });
	fake.user = "ana";
	const originalTools = fake.tools.map((tool) =>
		tool.name !== "create_event"
			? tool
			: {
					...tool,
					inputSchema: {
						...tool.inputSchema,
						properties: { title: { type: "string" }, day: { type: "string" }, account: { type: "object" } },
					},
				},
	);
	fake.tools = originalTools;
	let provider = { key: "ana", generation: "fixture-discovery" };
	let field: "account" | "as_account" = "account";
	const sent: { args: unknown; token: string }[] = [];
	const refused: string[] = [];
	let finished = 0;
	fake.onCall = async (_tool, args, authorization) => {
		sent.push({ args, token: authorization.slice(7) });
		return { text: "Created the invented event." };
	};
	const app = await fixture(
		(request) => {
			const last = request.messages.filter((message) => message.role !== "system").at(-1);
			if (last?.role === "toolResult" && last.toolName === "message_user") return fauxAssistantMessage("Done.");
			if (last?.role === "toolResult" && last.isError) refused.push(JSON.stringify(last.content));
			if (last?.role === "toolResult" && last.toolName !== "tool_search") {
				finished++;
				return fauxAssistantMessage([fauxToolCall("message_user", { text: "The request finished." })], {
					stopReason: "toolUse",
				});
			}
			const user = [...request.messages].reverse().find((message) => message.role === "user");
			const text = JSON.stringify(user?.content);
			const title = text.includes("old draft") ? "Old tea" : text.includes("Discover") ? "Discovery" : "Tea";
			const offered = getCurrentTools(request.messages);
			return fauxAssistantMessage(
				[
					offered.some((tool) => tool.name === "cal__create_event")
						? fauxToolCall("cal__create_event", { title, day: "mon", [field]: provider })
						: fauxToolCall("tool_search", { query: "cal__create_event", limit: 5 }),
				],
				{ stopReason: "toolUse" },
			);
		},
		connectionDefinition({ url: fake.url, auth: "oauth", account: "get_me.login", reads: ["list_events"] }),
	);
	const waits = async () => (await app.api(Status, "/status")).waits;
	try {
		await app.api(Type.Object({}), "/capabilities/connections/cal/add", {});
		const signIn = async (again: boolean) => {
			const started = await app.api(Type.Object({ url: Type.String() }), "/capabilities/connections/cal/signin", {
				agent: "sancho",
				...(again ? { account: "ana" } : {}),
			});
			const consent = await fetch(started.url, { redirect: "manual" });
			const callback = consent.headers.get("location");
			assert.ok(callback);
			expect((await fetch(callback, { redirect: "manual" })).status).toBe(302);
		};
		const enableTool = async () => {
			const cal = (await app.api(Capabilities, "/capabilities")).connections.find((item) => item.name === "cal");
			assert.ok(cal);
			await app.api(Type.Object({}), "/capabilities/connections/cal/tools", {
				version: cal.accepted.version,
				settings: { create_event: "ask" },
			});
		};
		await signIn(false);
		await enableTool();
		const originalTokens = new Set(fake.tokens);

		await app.say("Discover the fixture account generation.");
		const discovery = await until(async () => (await waits())[0]);
		assert.ok(discovery.ask.args.as_account);
		provider = { ...discovery.ask.args.as_account };
		// Don't allow
		await app.api(Type.Object({}), `/waits/${discovery.key}`, { answer: "deny", type: "approval", via: "web" });
		await until(() => finished === 1);
		expect(sent).toEqual([]);

		await app.say("Create tea.");
		const first = await until(async () => (await waits())[0]);
		expect(first.ask.args.account).toEqual(provider);
		await app.api(Type.Object({ chat: Type.Number() }), `/waits/${first.key}`, {
			answer: "approve",
			type: "approval",
			via: "web",
			permission: { scope: "always" },
		});
		await until(() => sent.length === 1 && finished === 2);
		expect(sent[0]?.args).toEqual({ title: "Tea", day: "mon", account: provider });
		assert.ok(sent[0]);
		expect(originalTokens.has(sent[0].token)).toBe(true);
		const granted = (await app.api(Grants, "/control")).permissions;
		expect(granted).toHaveLength(1);
		expect(granted[0]).toMatchObject({ scope: "always", agent: "sancho" });

		await app.say("Prepare an old draft.");
		const pending = await until(async () => (await waits())[0]);
		expect(pending.ask.args.as_account).toEqual(provider);
		fake.tools = originalTools.filter((tool) => tool.name !== "create_event");
		await app.api(Type.Object({}), "/capabilities/connections/cal/refresh", {});
		fake.tools = originalTools.map((tool) =>
			tool.name !== "create_event"
				? tool
				: {
						...tool,
						inputSchema: {
							...tool.inputSchema,
							properties: { title: { type: "string" }, day: { type: "string" }, as_account: { type: "object" } },
						},
					},
		);
		await app.api(Type.Object({}), "/capabilities/connections/cal/refresh", {});
		await enableTool();
		expect((await app.api(Grants, "/control")).permissions).toEqual([]);
		await signIn(true);

		// Allow on the old draft, its offered scope ticked: what the card sends, refused for the changed tool
		const offered = pending.ask.scopes?.[0]?.scope;
		expect(offered).toBeDefined();
		const refusal = await app.post(`/waits/${pending.key}`, {
			answer: "approve",
			type: "approval",
			via: "web",
			edits: {},
			...(offered === undefined ? {} : { permission: scopeOf(offered as ScopeKind) }),
		});
		expect(refusal.ok).toBe(false);
		expect((await refusal.text()).toLowerCase()).toContain("connection tool changed");
		expect(sent).toHaveLength(1);
		expect((await app.api(Grants, "/control")).permissions).toEqual([]);
		expect((await waits()).map((wait) => wait.key)).toEqual([pending.key]);
		await app.api(Type.Object({}), `/waits/${pending.key}`, { answer: "deny", type: "approval", via: "web" });
		await until(() => finished === 3);

		field = "as_account";
		refused.length = 0;
		await app.say("Create tea after the tool changed.");
		const fresh = await until(async () => {
			const waiting = (await waits())[0];
			assert.equal(sent.length, 1, "The changed tool sent before fresh owner approval");
			expect(refused, "A fresh request must reach its own approval").toEqual([]);
			return waiting;
		});
		expect(fresh.key).not.toBe(pending.key);
		expect(fresh.ask.args.as_account).toEqual(provider);
		assert.ok(fresh.ask.args.account);
		expect(fresh.ask.args.account.key).toBe("ana");
		expect(fresh.ask.args.account.generation).not.toBe(provider.generation);
		await app.api(Type.Object({}), `/waits/${fresh.key}`, {
			answer: "approve",
			type: "approval",
			via: "web",
			edits: {},
		});
		await until(() => sent.length === 2 && finished === 4);
		expect(sent[1]?.args).toEqual({ title: "Tea", day: "mon", as_account: provider });
		assert.ok(sent[1]);
		expect(originalTokens.has(sent[1].token)).toBe(false);
		expect(fake.tokens.has(sent[1].token)).toBe(true);
		expect(await waits()).toEqual([]);
		expect((await app.api(Grants, "/control")).permissions).toEqual([]);
	} finally {
		await app.close();
		await fake.close();
	}
}, 60_000);
