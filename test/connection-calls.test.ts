/**
 * Every tool call banda makes on a connection's server is counted, by connection, account, tool and what asked for it:
 * an agent's read, a write the owner approved, an object's card (a Gmail attachment and a Slack file among them), a
 * watch's look and a sign-in's read of whom it is for. A call refused before it goes counts nothing, and Settings >
 * Usage reads the counts back.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vitest";
import { AgentChats, LEAD } from "../src/core/agents.ts";
import { ConnectionCalls, callRecorder, readConnectionCalls } from "../src/core/connection-calls.ts";
import { credentialsOf, keepCredentials } from "../src/core/connections.ts";
import { objectAccess } from "../src/core/object-access.ts";
import type { ObjectRef } from "../src/core/objects.ts";
import { openWaits } from "../src/core/status.ts";
import { context, openStore } from "../src/core/store.ts";
import { readUsage, type UsagePage } from "../src/core/usage.ts";
import { answer } from "../src/core/wait.ts";
import { watchRead } from "../src/server/capabilities.ts";
import { usage } from "../src/server/routes/usage.ts";
import { connectionDefinition, define, switchTool } from "./fixtures/connected.ts";
import { closeAll, fakes, open, web } from "./fixtures/connections-world.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { fakeSlack, ROOT_TS } from "./fixtures/slack.ts";
import { tempHome, until } from "./helpers.ts";

afterEach(async () => {
	delete process.env.BANDA_SLACK_CLIENT_ID;
	await closeAll();
});

/** A daemon with `name` shipped and added, talking to the fake service `fetcher` is. */
async function shippedWith(name: string, fetcher: typeof fetch) {
	const shipped = join(await tempHome(), "shipped");
	mkdirSync(shipped, { recursive: true });
	writeFileSync(
		join(shipped, `${name}.json`),
		readFileSync(new URL(`../shipped/connections/${name}.json`, import.meta.url), "utf8"),
	);
	const s = await open(undefined, shipped, false, fetcher);
	await s.capabilities.addShipped(name);
	return s;
}

/** Sign the lead in to `name`, and the key of the account it came back as. */
async function signIn(s: Awaited<ReturnType<typeof open>>, name: string, scopes: string[]) {
	const started = await s.capabilities.signIn(name, context, LEAD, { scopes });
	if (!("url" in started)) throw new Error("a sign-in opens a page");
	const state = new URL(started.url).searchParams.get("state") ?? "";
	expect(await s.capabilities.callback({ state, code: "one-use-code" })).toMatchObject({ ok: true });
	const account = (await s.capabilities.view()).connections.find((each) => each.name === name)?.accounts?.[0]?.account;
	if (account === undefined) throw new Error("the sign-in kept no account");
	return account;
}

/** The lead's chat, and its authority over `ref` as `account`. */
async function authorityOver(s: Awaited<ReturnType<typeof open>>, ref: ObjectRef, account: string) {
	const ran = await s.say("hello");
	await s.done(ran.turn);
	const access = await s.harness.commit((tx) => objectAccess(tx, ran.chat, ref, account), context);
	if (access === undefined) throw new Error("the lead's chat has no access to the object");
	return { chat: ran.chat, ref, stamp: access.stamp };
}

/** A fake Gmail: Google's token endpoint, the profile, and one message's attachment. */
function fakeGmail() {
	const asked: string[] = [];
	const json = (body: unknown) =>
		new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
	const fetcher = (async (input: string | URL | Request) => {
		const url = new URL(String(input instanceof Request ? input.url : input));
		asked.push(url.pathname);
		if (url.origin === "https://oauth2.googleapis.com" && url.pathname === "/token")
			return json({
				access_token: "fake-gmail-access-token",
				refresh_token: "fake-gmail-refresh-token",
				expires_in: 3600,
				scope: "https://www.googleapis.com/auth/gmail.readonly",
			});
		if (url.pathname === "/gmail/v1/users/me/profile") return json({ emailAddress: "alice@example.test" });
		if (url.pathname === "/gmail/v1/users/me/messages/m_1/attachments/att_1")
			return json({ data: Buffer.from("notes").toString("base64url"), size: 5 });
		return new Response("{}", { status: 404 });
	}) as typeof fetch;
	return { fetch: fetcher, asked };
}

const objects = {
	day: {
		card: "issue",
		name: "{day}",
		urls: ["https://cal.example/{day}"],
		ids: ["day:{day}"],
		fields: { title: "events.title" },
		reads: { events: { tool: "list_events", args: { day: "{day}" } } },
	},
};

async function calendar() {
	const fake = await startFakeMcp();
	fakes.push(fake);
	const s = await open(fake);
	await define(s, "cal", connectionDefinition({ url: fake.url, reads: ["list_events"], objects }));
	return { s, fake };
}

const counts = async (s: Awaited<ReturnType<typeof calendar>>["s"]) =>
	(await s.harness.snapshot(ConnectionCalls, context))?.connections ?? {};

describe("connection calls", () => {
	it("count an agent's read, an approved write, a card's read and a watch's read, each by its source", async () => {
		const { s, fake } = await calendar();
		s.model.plan(
			[{ tool: "cal__list_events", args: { day: "mon" } }],
			[{ tool: "cal__create_event", args: { title: "Tea", day: "mon" } }],
		);
		const ran = await s.say("what is on monday? and add tea");
		const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
		// drafted, not yet approved: only the read went out
		expect(await counts(s)).toEqual({ cal: { "": { list_events: { chat: 1 } } } });
		await answer(s.harness, wait.key, "approve", web, "bearer");
		await s.done(ran.turn);
		expect(await counts(s)).toEqual({ cal: { "": { list_events: { chat: 1 }, create_event: { approved: 1 } } } });

		const chat = ran.chat;
		expect((await s.harness.snapshot(AgentChats, context))?.chats[chat]).toBe(LEAD);
		const ref: ObjectRef = { connection: "cal", kind: "day", values: { day: "tue" } };
		const access = await s.harness.commit((tx) => objectAccess(tx, chat, ref, ""), context);
		if (access === undefined) throw new Error("the lead's chat has no access to the object");
		const authority = { chat, ref, stamp: access.stamp };
		expect(await s.capabilities.readFor("cal", undefined, "list_events", { day: "tue" }, authority, "card")).toEqual({
			text: expect.stringContaining("list_events ok"),
		});
		await s.capabilities.readFor("cal", undefined, "list_events", { day: "tue" }, authority, "watch");
		await s.capabilities.readFor("cal", undefined, "list_events", { day: "tue" }, authority, "watch");
		expect(fake.calls.map((call) => call.tool)).toEqual([
			"list_events",
			"create_event",
			"list_events",
			"list_events",
			"list_events",
		]);
		expect(await counts(s)).toEqual({
			cal: { "": { list_events: { chat: 1, card: 1, watch: 2 }, create_event: { approved: 1 } } },
		});
		expect(await readConnectionCalls(s.harness, context)).toEqual([
			{
				connection: "cal",
				account: "",
				tool: "list_events",
				chat: 1,
				approved: 0,
				card: 1,
				watch: 2,
				"sign-in": 0,
				total: 4,
			},
			{
				connection: "cal",
				account: "",
				tool: "create_event",
				chat: 0,
				approved: 1,
				card: 0,
				watch: 0,
				"sign-in": 0,
				total: 1,
			},
		]);
	});

	it("count a sign-in's read of whom it is for, under no account, and a Gmail attachment as a card's", async () => {
		const gmail = fakeGmail();
		const s = await shippedWith("gmail", gmail.fetch);
		const account = await signIn(s, "gmail", ["https://www.googleapis.com/auth/gmail.readonly"]);
		// the profile read once, and nothing else counted: the tools a built-in API has are not asked for
		expect(await counts(s)).toEqual({ gmail: { "": { get_profile: { "sign-in": 1 } } } });
		const ref: ObjectRef = { connection: "gmail", kind: "email", values: { id: "m_1" } };
		const authority = await authorityOver(s, ref, account);
		expect(await s.capabilities.readAttachment("gmail", account, "m_1", "att_1", authority)).toEqual({
			bytes: Buffer.from("notes"),
		});
		expect(await counts(s)).toEqual({
			gmail: { "": { get_profile: { "sign-in": 1 } }, [account]: { attachment: { card: 1 } } },
		});
	});

	it("an attachment is never asked for with a sign-in that ran out", async () => {
		const gmail = fakeGmail();
		const s = await shippedWith("gmail", gmail.fetch);
		const account = await signIn(s, "gmail", ["https://www.googleapis.com/auth/gmail.readonly"]);
		const ref: ObjectRef = { connection: "gmail", kind: "email", values: { id: "m_1" } };
		const authority = await authorityOver(s, ref, account);
		// its time is past and nothing renews it: the owner signs in again
		const held = await credentialsOf(s.home, "gmail", account);
		if (held === undefined || !("oauth" in held)) throw new Error("no sign-in");
		const { refresh: _refresh, ...tokens } = held.oauth.tokens;
		await keepCredentials(s.home, "gmail", account, {
			...held,
			oauth: { ...held.oauth, tokens: { ...tokens, expires: Date.now() - 1 } },
		});
		const asked = gmail.asked.length;
		expect(await s.capabilities.readAttachment("gmail", account, "m_1", "att_1", authority)).toHaveProperty("failed");
		expect(gmail.asked.length).toBe(asked);
	});

	it("a sign-in whose account the service cannot say ends in banda's words; the error is the log's", async () => {
		const gmail = fakeGmail();
		const failing = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			if (url.includes("/profile")) throw new TypeError("getaddrinfo ENOTFOUND gmail.googleapis.com");
			return gmail.fetch(input, init);
		}) as typeof fetch;
		const s = await shippedWith("gmail", failing);
		const started = await s.capabilities.signIn("gmail", context, LEAD, {
			scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
		});
		if (!("url" in started)) throw new Error("a sign-in opens a page");
		const state = new URL(started.url).searchParams.get("state") ?? "";
		expect(await s.capabilities.callback({ state, code: "one-use-code" })).toEqual({
			ok: false,
			words: "Signing in to Gmail did not finish: Gmail did not say who you are",
		});
		expect(s.logs.some((line) => line.includes("ENOTFOUND"))).toBe(true);
	});

	it("an attachment the service fails to give says so in banda's words; what it answered is the log's", async () => {
		const gmail = fakeGmail();
		const page = "<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>";
		const failing = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			return url.includes("/attachments/")
				? new Response(page, { status: 502, headers: { "content-type": "text/html" } })
				: gmail.fetch(input, init);
		}) as typeof fetch;
		const s = await shippedWith("gmail", failing);
		const account = await signIn(s, "gmail", ["https://www.googleapis.com/auth/gmail.readonly"]);
		const ref: ObjectRef = { connection: "gmail", kind: "email", values: { id: "m_1" } };
		const authority = await authorityOver(s, ref, account);
		const read = await s.capabilities.readAttachment("gmail", account, "m_1", "att_1", authority);
		expect(read).toEqual({ failed: "it did not answer" });
		expect(s.logs.some((line) => line.startsWith("it did not answer") && line.includes("502"))).toBe(true);
	});

	it("count a Slack sign-in's read of whom it is for, and a file's bytes as a card's", async () => {
		process.env.BANDA_SLACK_CLIENT_ID = "dev.slack";
		const slack = fakeSlack();
		slack.granted += ",files:read";
		const s = await shippedWith("slack", slack.fetch);
		const account = await signIn(s, "slack", ["channels:read", "files:read"]);
		expect(await counts(s)).toEqual({ slack: { "": { whoami: { "sign-in": 1 } } } });
		const ref: ObjectRef = { connection: "slack", kind: "thread", values: { channel: "C0GENERAL", ts: ROOT_TS } };
		const authority = await authorityOver(s, ref, account);
		expect(await s.capabilities.readSlackFile(account, "F0LOG", authority)).toMatchObject({ name: "deploy-41.log" });
		expect(await counts(s)).toEqual({
			slack: { "": { whoami: { "sign-in": 1 } }, [account]: { file: { card: 1 } } },
		});
	});

	it("a watch's reads are counted as a watch's, and wait for the connections to open", async () => {
		const sources: string[] = [];
		let capabilities: { readFor: (...args: never[]) => Promise<{ text: string }> } | undefined;
		const read = watchRead(() => capabilities as never);
		const authority = { chat: 1, ref: { connection: "cal", kind: "day", values: { day: "mon" } }, stamp: "s" };
		expect(await read("cal", undefined, "list_events", {}, authority, context)).toEqual({
			failed: "banda is still starting",
		});
		capabilities = {
			readFor: async (...args: unknown[]) => {
				sources.push(String(args[5]));
				return { text: "ok" };
			},
		};
		expect(await read("cal", undefined, "list_events", {}, authority, context)).toEqual({ text: "ok" });
		expect(sources).toEqual(["watch"]);
	});

	it("a call refused before it goes counts nothing", async () => {
		const { s, fake } = await calendar();
		await switchTool(s, "cal__list_events", false);
		s.model.plan([{ tool: "cal__list_events", args: { day: "mon" } }]);
		const ran = await s.say("what is on monday?");
		await s.done(ran.turn);
		expect((await s.results(ran.chat))[0]?.error).toBe(true);
		// a denied write does not go out either
		s.model.plan([{ tool: "cal__create_event", args: { title: "Tea", day: "mon" } }]);
		const write = await s.say("add tea");
		const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
		await answer(s.harness, wait.key, "deny", web, "bearer");
		await s.done(write.turn);
		expect(fake.calls).toEqual([]);
		expect(await counts(s)).toEqual({});
		expect(await readConnectionCalls(s.harness, context)).toEqual([]);
	});

	it("Settings > Usage reads them, most called first; the report without them is what read_usage answers", async () => {
		const harness = await openStore(await tempHome(), { models: createModels(), registry: createRegistry() });
		try {
			const record = callRecorder(harness);
			await record("x", "ana", "search", "watch");
			await record("x", "ana", "search", "watch");
			await record("x", "ana", "post", "approved");
			await record("cal", "", "list_events", "card");
			await record("x", "", "get_me", "sign-in");
			const started = (await usage.start?.({ harness } as never)) as {
				route: (request: { method: string; path: string }) => Promise<{ body: UsagePage }>;
			};
			const answered = await started.route({ method: "GET", path: "/usage" });
			expect(answered.body.connections).toEqual([
				{
					connection: "x",
					account: "ana",
					tool: "search",
					chat: 0,
					approved: 0,
					card: 0,
					watch: 2,
					"sign-in": 0,
					total: 2,
				},
				{
					connection: "cal",
					account: "",
					tool: "list_events",
					chat: 0,
					approved: 0,
					card: 1,
					watch: 0,
					"sign-in": 0,
					total: 1,
				},
				{
					connection: "x",
					account: "",
					tool: "get_me",
					chat: 0,
					approved: 0,
					card: 0,
					watch: 0,
					"sign-in": 1,
					total: 1,
				},
				{
					connection: "x",
					account: "ana",
					tool: "post",
					chat: 0,
					approved: 1,
					card: 0,
					watch: 0,
					"sign-in": 0,
					total: 1,
				},
			]);
			expect(await readUsage(harness, context)).not.toHaveProperty("connections");
		} finally {
			await harness.close(context);
		}
	});

	it("a record that fails is logged, and never rejects", async () => {
		const lines: string[] = [];
		const record = callRecorder(
			{
				commit: async () => {
					throw new Error("disk full");
				},
			},
			(line) => lines.push(line),
		);
		await expect(record("x", "ana", "search", "chat")).resolves.toBeUndefined();
		expect(lines).toEqual(["call to x not recorded: disk full"]);
	});
});
