/**
 * A watch whose account must sign in again: the owner's to renew, as Connections says, not the service failing. Its row
 * says so in the same words, it never counts toward a run of failures nor draws a line in its chat, and the first look
 * after the owner signs in reads as any other.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { ConversationId } from "@earendil-works/pi-durable";
import { afterEach, expect, it } from "vitest";
import { Accepted, AgentChats, shaOf } from "../src/core/agents.ts";
import { context } from "../src/core/store.ts";
import { Watches } from "../src/core/watches.ts";
import { createWatch, watches } from "../src/server/watches.ts";
import { connectionDefinition, openConnected, signInAsOwner } from "./fixtures/connected.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { tempHome } from "./helpers.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const close of cleanup.splice(0).reverse()) await close();
});

const args = { owner: "{owner}", repo: "{repo}", number: "{number}" };
const OBJECTS = {
	item: {
		card: "issue",
		name: "{owner}/{repo} #{number}",
		urls: ["https://example.com/{owner}/{repo}/items/{number}"],
		ids: ["{owner}/{repo}#{number}"],
		reads: { issue: { tool: "get", args } },
		fields: { title: "issue.title", state: "issue.state" },
		follow: { ends: {}, otherwise: "tell", rules: [{ on: "issue.state", does: "wake", says: "now {to}" }] },
	},
};
const SIGN_IN = "Example needs a new sign-in: sign in again in Connections.";

const definition = (url: string) =>
	connectionDefinition({
		url,
		service: "Example",
		auth: "oauth",
		scopes: ["repo"],
		account: "get_me.login",
		reads: ["get"],
		objects: OBJECTS,
	});

async function setup() {
	const fake = await startFakeMcp({ auth: "oauth", scopes: ["repo"] });
	cleanup.push(() => fake.close());
	fake.tools = [
		{
			name: "get",
			description: "read an item",
			inputSchema: {
				type: "object",
				properties: { owner: { type: "string" }, repo: { type: "string" }, number: { type: "integer" } },
			},
			readOnlyHint: true,
		},
	];
	fake.toolsAt = (_at, tools) => [...tools];
	fake.onCall = async () => ({ text: JSON.stringify({ title: "An item", state: "open" }) });
	const home = await tempHome();
	const shipped = join(home, "shipped");
	await mkdir(shipped, { recursive: true });
	await writeFile(join(shipped, "example.json"), definition(fake.url));
	const s = await openConnected({ home, respond: () => fauxAssistantMessage("done"), shipped, watchReads: true });
	cleanup.push(() => s.close());
	const agent = "---\nname: Reader\ndescription: Watches items\nconnections: [example]\n---\nWatch.";
	const chat = await s.harness.commit(async (tx) => {
		const chat = Number((await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
		(await tx.doc(Accepted)).files["agents/reader.md"] = { text: agent, sha: shaOf(agent), at: 1 };
		(await tx.doc(AgentChats)).chats[chat] = "reader";
		return chat;
	}, context);
	await s.capabilities.addShipped("example");
	fake.user = "alice";
	expect(await signInAsOwner(s.capabilities, "example", { agent: "reader" })).toMatchObject({ ok: true });
	const { id } = await createWatch(
		s.harness,
		s.workspace,
		async () => {},
		(harness, id, ctx) => s.core.lookWatch(harness, id, ctx),
		{ agent: "reader", object: "https://example.com/acme/x/items/1" },
		Date.now(),
	);
	const look = () => s.core.lookWatch(s.harness, id, context);
	const record = async () => (await s.harness.snapshot(Watches, context))?.watches[id];
	const lines = async () =>
		(
			await (
				await s.harness.conversation(chat as ConversationId, context)
			)?.entries({ order: "ascending" }, 1000, undefined, context)
		)?.items.filter((entry) => entry.kind.includes("trouble")).length ?? 0;
	return { s, fake, id, home, look, record, lines };
}

it("a watch whose sign-in the service refused says to sign in again, in no run of failures, and recovers once signed in", async () => {
	const { s, fake, id, look, record, lines } = await setup();
	expect(fake.calls.map((call) => call.tool)).toEqual(["get"]);
	// the owner revoked banda's access at the service: its token and its refresh are refused
	fake.tokens.clear();
	fake.revokeRefresh();
	expect(await look()).toEqual({ outcome: "failed", why: SIGN_IN });
	expect((await record())?.failed).toMatchObject({ why: SIGN_IN, signIn: true });
	// however long it lasts, it is no run of the service's failures: no line in the chat, never told
	await s.harness.commit(async (tx) => {
		const failed = (await tx.doc(Watches)).watches[id]?.failed;
		if (failed !== undefined) failed.since -= 2 * 60 * 60_000;
	}, context);
	expect(await look()).toEqual({ outcome: "failed", why: SIGN_IN });
	expect((await record())?.failed?.told).toBeUndefined();
	expect(await lines()).toBe(0);
	const view = (await watches(s.harness, s.workspace, context)).find((each) => each.id === id);
	expect(view?.failed).toMatchObject({ why: SIGN_IN, signIn: true });
	// the owner signs in again; the service failing at that very look starts its own run, from now, untold
	expect(await signInAsOwner(s.capabilities, "example", { agent: "reader" })).toMatchObject({ ok: true });
	const answer = fake.onCall;
	fake.onCall = async () => ({ text: "busy", isError: true });
	const before = Date.now();
	expect(await look()).toEqual({ outcome: "failed", why: "Example refused to read it." });
	expect((await record())?.failed?.since).toBeGreaterThanOrEqual(before);
	expect((await record())?.failed?.told).toBeUndefined();
	expect(await lines()).toBe(0);
	fake.onCall = answer;
	// then the next look reads as any other
	const calls = fake.calls.length;
	expect((await look()).outcome).not.toBe("failed");
	expect(fake.calls.length).toBe(calls + 1);
	expect((await record())?.failed).toBeUndefined();
});

it("after an upgrade moves its connection, a watch says what Connections says, calling nothing, and recovers once signed in", async () => {
	const { s, fake, id, home } = await setup();
	// a new banda ships the connection at another address: each account's sign-in was given for the old one
	await s.close();
	await writeFile(join(home, "shipped", "example.json"), definition(`${fake.url}/v2`));
	const after = await openConnected({
		home,
		respond: () => fauxAssistantMessage("done"),
		shipped: join(home, "shipped"),
		watchReads: true,
	});
	cleanup.push(() => after.close());
	const shown = (await after.capabilities.view()).connections.find((connection) => connection.name === "example");
	expect(shown?.state).toBe("sign-in");
	expect(shown?.accounts?.map((account) => account.stale)).toEqual([true]);
	const look = () => after.core.lookWatch(after.harness, id, context);
	const record = async () => (await after.harness.snapshot(Watches, context))?.watches[id];
	const calls = fake.calls.length;
	expect(await look()).toEqual({ outcome: "failed", why: SIGN_IN });
	expect(fake.calls.length).toBe(calls);
	expect((await record())?.failed).toMatchObject({ signIn: true });
	expect(await signInAsOwner(after.capabilities, "example", { agent: "reader" })).toMatchObject({ ok: true });
	expect((await look()).outcome).not.toBe("failed");
	expect(fake.calls.length).toBe(calls + 1);
	expect((await record())?.failed).toBeUndefined();
});
