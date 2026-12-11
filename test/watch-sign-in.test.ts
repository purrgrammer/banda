/**
 * An account that must sign in again is one fact, the account's (`staleAt`), and Connections, the chat and a watch's
 * row each read it when asked: they say the same sentence while it is so, and stop the moment the owner signs in, with
 * no look and no "Check now". A watch keeps nothing of it: no run of failures, no line in its chat. A sign-in the
 * service revoked becomes that fact when its refresh is refused for good; a token endpoint that cannot be reached does
 * not.
 */
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ConversationId } from "@earendil-works/pi-durable";
import { afterEach, expect, it } from "vitest";
import { LEAD } from "../src/core/agent-id.ts";
import { staleAsk, staleWords } from "../src/core/stale.ts";
import { context } from "../src/core/store.ts";
import { Watches } from "../src/core/watches.ts";
import { createWatch, watches } from "../src/server/watches.ts";
import { connectionDefinition, signInAsOwner } from "./fixtures/connected.ts";
import { closeAll, fakes, open } from "./fixtures/connections-world.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { tempHome } from "./helpers.ts";

afterEach(closeAll);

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
/** The one sentence, as the owner reads it and as an agent is told it. */
const SIGN_IN = staleWords("Example", "oauth");
const ASK = `example__get did not run: ${staleAsk("Example", "oauth")}.`;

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

type World = Awaited<ReturnType<typeof open>>;

/** What each of the three places says of the account now, read without a look. */
async function places(s: World, id: string) {
	const shown = (await s.capabilities.view()).connections.find((connection) => connection.name === "example");
	const row = (await watches(s.harness, s.workspace, context, s.capabilities.staleOf)).find((each) => each.id === id);
	return {
		connections: shown?.accounts?.map((account) => account.stale === true),
		row: row?.failed,
		stored: (await s.harness.snapshot(Watches, context))?.watches[id]?.failed,
	};
}

/** The agent reads through the connection in its chat: what its call was answered with. */
async function chat(s: World) {
	s.model.plan([{ tool: "example__get", args: { owner: "acme", repo: "x", number: 1 } }]);
	const ran = await s.say("read it");
	await s.done(ran.turn);
	const result = (await s.results(ran.chat)).at(-1);
	if (result === undefined) throw new Error("no tool result");
	const lines =
		(
			await (
				await s.harness.conversation(ran.chat as ConversationId, context)
			)?.entries({ order: "ascending" }, 1000, undefined, context)
		)?.items.filter((entry) => entry.kind.includes("trouble")).length ?? 0;
	return { ...result, lines };
}

/** The refresh token kept for the one account, in this test's own home. */
function keptRefresh(home: string): string | undefined {
	const dir = join(home, "auth", "connections", "example");
	const [account] = readdirSync(dir);
	return (
		JSON.parse(readFileSync(join(dir, account as string, "credentials.json"), "utf8")) as {
			oauth: { tokens: { refresh?: string } };
		}
	).oauth.tokens.refresh;
}

async function setup(options: Parameters<typeof startFakeMcp>[0] = {}, home?: string) {
	const fake = await startFakeMcp({ auth: "oauth", scopes: ["repo"], ...options });
	fakes.push(fake);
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
	const at = home ?? (await tempHome());
	const shipped = join(at, "shipped");
	await mkdir(shipped, { recursive: true });
	await writeFile(join(shipped, "example.json"), definition(fake.url));
	const s = await open(fake, shipped, false, undefined, true, at);
	await s.capabilities.addShipped("example");
	fake.user = "alice";
	expect(await signInAsOwner(s.capabilities, "example")).toMatchObject({ ok: true });
	// the lead's chat is there once it has answered; its first read goes through
	expect((await chat(s)).error).toBe(false);
	const { id } = await createWatch(
		s.harness,
		s.workspace,
		async () => {},
		(harness, id, ctx) => s.core.lookWatch(harness, id, ctx),
		{ agent: LEAD, object: "https://example.com/acme/x/items/1" },
		Date.now(),
	);
	const look = () => s.core.lookWatch(s.harness, id, context);
	const record = async () => (await s.harness.snapshot(Watches, context))?.watches[id];
	return { s, fake, id, look, record, shipped };
}

it("a sign-in revoked at the service: the look that finds out says to sign in again, and so do Connections and the chat, until the owner does", async () => {
	const { s, fake, id, look, record } = await setup();
	expect(await places(s, id)).toEqual({ connections: [false], row: undefined, stored: undefined });
	// the owner revoked banda's access at the service: its token and its refresh are refused
	fake.tokens.clear();
	fake.revokeRefresh();
	const next = (await record())?.next ?? 0;
	expect(await look()).toEqual({ outcome: "failed", why: SIGN_IN });
	// the refresh token the service refused for good is gone from what is kept, and is never sent again
	expect(keptRefresh(s.home)).toBeUndefined();
	expect(fake.refreshed).toHaveLength(1);
	// one fact, the account's: all three say it, and the watch keeps none of it, only when it looks next
	expect(await places(s, id)).toEqual({
		connections: [true],
		row: expect.objectContaining({ why: SIGN_IN, stale: true }),
		stored: undefined,
	});
	expect((await record())?.next).toBeGreaterThan(next);
	const calls = fake.calls.length;
	expect(await chat(s)).toMatchObject({ text: ASK, error: true, lines: 0 });
	// however often it looks, no run of failures and no line in its chat
	expect(await look()).toEqual({ outcome: "failed", why: SIGN_IN });
	expect((await record())?.failed).toBeUndefined();
	expect(fake.refreshed).toHaveLength(1);
	expect(fake.calls.length).toBe(calls);
	// signed in again: clear at once, in all three, with no look and no "Check now"
	expect(await signInAsOwner(s.capabilities, "example")).toMatchObject({ ok: true });
	expect(await places(s, id)).toEqual({ connections: [false], row: undefined, stored: undefined });
	expect(fake.calls.length).toBe(calls);
	expect(await chat(s)).toMatchObject({ error: false, lines: 0 });
	expect((await look()).outcome).not.toBe("failed");
});

it("a sign-in revoked at the service: the chat's call that finds out says the same, and the row says it with no look", async () => {
	const { s, fake, id } = await setup();
	fake.tokens.clear();
	fake.revokeRefresh();
	expect(await chat(s)).toMatchObject({ text: ASK, error: true });
	expect(keptRefresh(s.home)).toBeUndefined();
	expect(await places(s, id)).toEqual({
		connections: [true],
		row: expect.objectContaining({ why: SIGN_IN, stale: true }),
		stored: undefined,
	});
});

it("a token endpoint that fails without refusing the grant is a failure to reach: nothing says to sign in again, and it recovers alone", async () => {
	const { s, fake, id, look } = await setup();
	fake.tokens.clear();
	fake.onRefresh = async () => {
		throw new Error("the token endpoint is down");
	};
	expect(await look()).toEqual({ outcome: "failed", why: "Example didn't answer." });
	const said = await chat(s);
	expect(said.error).toBe(true);
	expect(said.text).toContain("Example could not be reached");
	expect(said.text).not.toContain("sign");
	expect(keptRefresh(s.home)).toBeDefined();
	expect(await places(s, id)).toEqual({
		connections: [false],
		row: expect.objectContaining({ why: "Example didn't answer." }),
		stored: expect.objectContaining({ why: "Example didn't answer." }),
	});
	expect((await places(s, id)).row).not.toHaveProperty("stale");
	// the endpoint is back: the kept refresh token renews the sign-in, with nothing for the owner to do
	delete fake.onRefresh;
	expect((await look()).outcome).not.toBe("failed");
	expect((await places(s, id)).row).toBeUndefined();
});

it("a service that refuses a sign-in banda cannot tell is over is a failure, not a sign-in to renew", async () => {
	// no refresh token, and its access token's time is not past: by what banda holds, the account need not sign in again
	const { s, fake, id, look } = await setup({ refreshes: "never" });
	fake.tokens.clear();
	expect(await look()).toEqual({ outcome: "failed", why: "Example didn't answer." });
	expect(await places(s, id)).toMatchObject({ connections: [false], stored: { why: "Example didn't answer." } });
});

it("after an upgrade moves its connection, all three say to sign in again, calling nothing, and clear at once when the owner does", async () => {
	const { s, fake, id, shipped } = await setup();
	// a new banda ships the connection at another address: each account's sign-in was given for the old one
	await s.close();
	await writeFile(join(shipped, "example.json"), definition(`${fake.url}/v2`));
	const after = await open(fake, shipped, false, undefined, true, s.home);
	expect((await after.capabilities.view()).connections.find((each) => each.name === "example")?.state).toBe("sign-in");
	const look = () => after.core.lookWatch(after.harness, id, context);
	const calls = fake.calls.length;
	expect(await look()).toEqual({ outcome: "failed", why: SIGN_IN });
	expect(await chat(after)).toMatchObject({ text: ASK, error: true, lines: 0 });
	expect(await places(after, id)).toEqual({
		connections: [true],
		row: expect.objectContaining({ why: SIGN_IN, stale: true }),
		stored: undefined,
	});
	expect(fake.calls.length).toBe(calls);
	expect(await signInAsOwner(after.capabilities, "example")).toMatchObject({ ok: true });
	expect(await places(after, id)).toEqual({ connections: [false], row: undefined, stored: undefined });
	expect(fake.calls.length).toBe(calls);
	expect((await look()).outcome).not.toBe("failed");
	expect(fake.calls.length).toBe(calls + 1);
});
