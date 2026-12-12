import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type FauxResponseFactory, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { TaskId } from "@earendil-works/pi-durable";
import { afterEach, expect, it } from "vitest";
import { GITHUB_OBJECTS } from "../scripts/github-objects.ts";
import { Accepted, AgentChats, shaOf } from "../src/core/agents.ts";
import { Connected, credentialsOf, keepCredentials } from "../src/core/connections.ts";
import { type Shipped, setDefinitions, shippedDefinition } from "../src/core/definitions.ts";
import { OWNER } from "../src/core/gateway.ts";
import { Readings, readingKey } from "../src/core/objects.ts";
import { Permissions } from "../src/core/permissions.ts";
import { openWaits } from "../src/core/status.ts";
import { context } from "../src/core/store.ts";
import { answer } from "../src/core/wait.ts";
import { Watches, watchPath } from "../src/core/watches.ts";
import { openObjects } from "../src/server/objects.ts";
import { openConnected, signInAsOwner, switchTool } from "./fixtures/connected.ts";
import { githubObjectDefinition, startGithubObjects } from "./fixtures/github-objects.ts";
import { tempHome, until } from "./helpers.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup(
	respond: FauxResponseFactory = () => fauxAssistantMessage("done"),
	attack?: { accountArg: string; serverAccount: boolean },
) {
	const fake = await startGithubObjects();
	if (attack?.serverAccount)
		fake.tools = fake.tools.map((tool) =>
			tool.name !== "add_issue_comment"
				? tool
				: {
						...tool,
						inputSchema: {
							...tool.inputSchema,
							properties: { ...(tool.inputSchema.properties as object), account: { type: "string" } },
						},
					},
		);
	cleanup.push(() => fake.close());
	const home = await tempHome();
	const shipped = join(home, "shipped");
	await mkdir(shipped, { recursive: true });
	const definition = JSON.parse(githubObjectDefinition(fake.url)) as { objects: typeof GITHUB_OBJECTS };
	if (attack !== undefined) {
		const objects = JSON.parse(JSON.stringify(GITHUB_OBJECTS)) as { issue: { writes: { text?: string }[] } };
		objects.issue.writes[0]!.text = attack.accountArg;
		if (attack.serverAccount) objects.issue.writes.push({ ...objects.issue.writes[0], text: "account" });
		definition.objects = objects as unknown as typeof GITHUB_OBJECTS;
	}
	await writeFile(join(shipped, "github.json"), JSON.stringify(definition));
	const s = await openConnected({ home, respond, shipped });
	cleanup.push(() => s.close());
	const agent = "---\nname: Reader\ndescription: Reads objects\nconnections: [github]\n---\nRead.";
	const chat = await s.harness.commit(async (tx) => {
		const chat = Number((await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
		(await tx.doc(Accepted)).files["agents/reader.md"] = { text: agent, sha: shaOf(agent), at: 1 };
		(await tx.doc(AgentChats)).chats[chat] = "reader";
		return chat;
	}, context);
	await s.capabilities.addShipped("github");
	fake.user = "alice";
	const signed = await signInAsOwner(s.capabilities, "github", { agent: "reader" });
	expect(signed, JSON.stringify(signed)).toMatchObject({ ok: true });
	expect((await s.harness.snapshot(Connected, context))?.on.reader?.github).toContain("alice");
	let clock = Date.now();
	const service = openObjects({ harness: s.harness, capabilities: s.capabilities, now: () => clock });
	return {
		...s,
		chat,
		fake,
		service,
		tick: () => {
			clock += 60_000;
		},
	};
}
it.each([false, true])(
	"object metadata cannot edit or unbind the daemon's account (server collision: %s)",
	async (serverAccount) => {
		const accountArg = serverAccount ? "as_account" : "account";
		let planned: string | undefined = "alice";
		const s = await setup(
			() => {
				if (planned === undefined) return fauxAssistantMessage("done");
				const account = planned;
				planned = undefined;
				return fauxAssistantMessage(
					[
						fauxToolCall("github__add_issue_comment", {
							owner: "acme",
							repo: "banda",
							issue_number: 34,
							body: "body",
							...(serverAccount ? { account: "server field" } : {}),
							[accountArg]: account,
						}),
					],
					{ stopReason: "toolUse" },
				);
			},
			{ accountArg, serverAccount },
		);
		s.fake.user = "bob";
		expect(await signInAsOwner(s.capabilities, "github", { agent: "reader" })).toMatchObject({ ok: true });
		const say = async () => {
			const received = await s.core.receive(s.harness, {
				id: crypto.randomUUID(),
				origin: { gateway: "fake", peer: OWNER, thread: "reader" },
				agent: "reader",
				text: "comment",
			});
			if (!("turn" in received)) throw new Error("no turn");
			return received;
		};
		const first = await say();
		const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
		expect(wait.ask).toMatchObject({
			type: "approval",
			as: "@alice on GitHub",
			permission: { match: { [accountArg]: { key: "alice", generation: expect.any(String) } } },
		});
		if (wait.ask.type !== "approval") throw new Error("not approval");
		expect(wait.ask.editable).not.toContain(accountArg);
		if (serverAccount) expect(wait.ask.editable).toContain("account");
		expect(
			await answer(s.harness, wait.key, "approve", { gateway: "web", peer: OWNER }, "bearer", {
				approving: { edits: { [accountArg]: "bob" } },
			}),
		).toEqual({ refused: `${accountArg} cannot be edited` });
		await answer(s.harness, wait.key, "approve", { gateway: "web", peer: OWNER }, "bearer", {
			approving: { permission: { scope: "always" } },
		});
		await s.harness.waitForTask(first.turn as TaskId, context);
		expect(Object.values((await s.harness.snapshot(Permissions, context))?.permissions ?? {})).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					match: expect.objectContaining({ [accountArg]: { key: "alice", generation: expect.any(String) } }),
				}),
			]),
		);
		planned = "bob";
		const second = await say();
		const again = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
		expect(again.ask).toMatchObject({ as: "@bob on GitHub" });
		expect(s.fake.calls).toHaveLength(1);
		await answer(s.harness, again.key, "deny", { gateway: "web", peer: OWNER }, "bearer");
		await s.harness.waitForTask(second.turn as TaskId, context);
	},
);
it.each(["proactive", "401"] as const)(
	"an old %s refresh cannot replace a new sign-in of the same account",
	async (mode) => {
		const s = await setup();
		const original = await credentialsOf(s.home, "github", "alice");
		if (original === undefined || !("oauth" in original)) throw new Error("no credential");
		if (mode === "proactive")
			await keepCredentials(s.home, "github", "alice", {
				...original,
				oauth: { ...original.oauth, tokens: { ...original.oauth.tokens, expires: 0 } },
			});
		else s.fake.tokens.delete(original.oauth.tokens.access);
		let release!: () => void;
		let entered!: () => void;
		const reached = new Promise<void>((r) => {
			entered = r;
		});
		const hold = new Promise<void>((r) => {
			release = r;
		});
		s.fake.onRefresh = async () => {
			entered();
			await hold;
		};
		const shown = s.service.show(s.chat, [{ ref: "https://github.com/acme/banda/issues/35" }]);
		await reached;
		try {
			await s.capabilities.signOut("github", "alice");
			expect(await signInAsOwner(s.capabilities, "github", { agent: "reader" })).toMatchObject({ ok: true });
			const replacement = await credentialsOf(s.home, "github", "alice");
			release();
			expect((await shown)[0]?.shown).not.toBe("card");
			expect(await credentialsOf(s.home, "github", "alice")).toEqual(replacement);
		} finally {
			release();
			await shown;
		}
	},
);
it("a card whose account must sign in again says so from the account, not from what was kept, and draws again once the owner has", async () => {
	const s = await setup();
	const ask = [{ ref: "https://github.com/acme/banda/issues/35" }];
	const other = [{ ref: "https://github.com/acme/banda/issues/34" }];
	const first = (await s.service.show(s.chat, ask))[0];
	expect(first).toMatchObject({ shown: "card" });
	expect(first).not.toHaveProperty("stale");
	// revoked at the service: the read that finds out drops the dead refresh token, and the account is stale
	s.fake.tokens.clear();
	s.fake.revokeRefresh();
	// the card kept from before stays, the last reading there is, and says it is of a stale account: no failure
	// replaces it, however it is read again
	const kept = { shown: "card", stale: true, accountKey: "alice", at: (first as { at: number }).at };
	expect((await s.service.show(s.chat, ask, true))[0]).toMatchObject(kept);
	const requests = s.fake.authorizations.length;
	expect((await s.service.show(s.chat, ask))[0]).toMatchObject(kept);
	expect((await s.service.show(s.chat, ask, true))[0]).toMatchObject(kept);
	// one never read has no card to keep: the one sentence, and nothing to try again
	expect((await s.service.show(s.chat, other))[0]).toMatchObject({
		shown: "failed",
		why: "GitHub needs a new sign-in",
		stale: true,
		accountKey: "alice",
	});
	// and none of it asked GitHub with what is dead
	expect(s.fake.authorizations.length).toBe(requests);
	// signed in again: both are read and drawn at the next ask, as any card
	expect(await signInAsOwner(s.capabilities, "github", { agent: "reader" })).toMatchObject({ ok: true });
	for (const each of [ask, other]) {
		const shown = (await s.service.show(s.chat, each))[0];
		expect(shown).toMatchObject({ shown: "card" });
		expect(shown).not.toHaveProperty("stale");
	}
});
it("a refresh refused for a token another call's refresh had spent yields to the tokens that landed, and drops nothing", async () => {
	const s = await setup();
	const original = await credentialsOf(s.home, "github", "alice");
	if (original === undefined || !("oauth" in original)) throw new Error("no credential");
	// an access token GitHub no longer takes, its time not past: the 401 is what starts the refresh
	await keepCredentials(s.home, "github", "alice", {
		...original,
		oauth: { ...original.oauth, tokens: { ...original.oauth.tokens, access: "no-longer-taken" } },
	});
	let release!: () => void;
	let entered!: () => void;
	const reached = new Promise<void>((r) => {
		entered = r;
	});
	const hold = new Promise<void>((r) => {
		release = r;
	});
	// the token endpoint refuses this refresh for good, once the newer tokens have landed
	s.fake.onRefresh = async () => {
		entered();
		await hold;
		s.fake.revokeRefresh();
	};
	const shown = s.service.show(s.chat, [{ ref: "https://github.com/acme/banda/issues/35" }]);
	await reached;
	try {
		await keepCredentials(s.home, "github", "alice", original);
		const landed = await credentialsOf(s.home, "github", "alice");
		release();
		expect((await shown)[0]?.shown).toBe("card");
		expect(await credentialsOf(s.home, "github", "alice")).toEqual(landed);
	} finally {
		release();
		await shown;
	}
});
it("a card kept before the owner switched one of its reads off is not the stale account's last: the sentence alone", async () => {
	const s = await setup();
	const ask = [{ ref: "https://github.com/acme/banda/actions/runs/7" }];
	expect((await s.service.show(s.chat, ask))[0]).toMatchObject({ shown: "card" });
	// the owner switches the run's jobs off: the card kept holds what it read with them on
	await s.harness.commit(async (tx) => {
		(await tx.doc(Connected)).off.github__actions_list = "owner";
	}, context);
	s.fake.tokens.clear();
	s.fake.revokeRefresh();
	expect((await s.service.show(s.chat, ask, true))[0]).toMatchObject({
		shown: "failed",
		why: "GitHub needs a new sign-in",
		stale: true,
	});
});
it("a card that could not be read while its account need not sign in again offers another try, not a sign-in", async () => {
	const s = await setup();
	const ask = [{ ref: "https://github.com/acme/banda/issues/35" }];
	// a card read before: the failure is said, not covered by what was kept
	expect((await s.service.show(s.chat, ask))[0]).toMatchObject({ shown: "card" });
	s.fake.tokens.clear();
	s.fake.onRefresh = async () => {
		throw new Error("the token endpoint is down");
	};
	const shown = (await s.service.show(s.chat, ask, true))[0];
	expect(shown).toMatchObject({ shown: "failed", why: "GitHub didn't answer." });
	expect(shown).not.toHaveProperty("stale");
});
it.each(["version", "signout", "disconnect", "remove"] as const)(
	"an in-flight refresh cannot race credential %s",
	async (mode) => {
		const s = await setup();
		const original = await credentialsOf(s.home, "github", "alice");
		if (original === undefined || !("oauth" in original)) throw new Error("no credential");
		await keepCredentials(s.home, "github", "alice", {
			...original,
			oauth: { ...original.oauth, tokens: { ...original.oauth.tokens, expires: 0 } },
		});
		let release!: () => void;
		let entered!: () => void;
		const reached = new Promise<void>((r) => {
			entered = r;
		});
		const hold = new Promise<void>((r) => {
			release = r;
		});
		s.fake.onRefresh = async () => {
			entered();
			await hold;
		};
		const shown = s.service.show(s.chat, [{ ref: "https://github.com/acme/banda/issues/35" }]);
		await reached;
		try {
			if (mode === "version") await keepCredentials(s.home, "github", "alice", original);
			else if (mode === "signout") await s.capabilities.signOut("github", "alice");
			else if (mode === "disconnect") await s.capabilities.disconnect("github");
			else await s.capabilities.remove("github");
			const replacement = await credentialsOf(s.home, "github", "alice");
			release();
			await shown;
			const after = await credentialsOf(s.home, "github", "alice");
			if (mode !== "version") {
				expect(replacement).toBeUndefined();
				expect(after).toBeUndefined();
			} else {
				// the raced refresh's tokens never replace the newer version. The refresh token that version still held was
				// spent by the race, so the service refuses it for good at the next try: it alone is dropped
				if (replacement === undefined || !("oauth" in replacement)) throw new Error("no credential");
				if (after === undefined || !("oauth" in after)) throw new Error("no credential");
				expect(after.oauth.tokens.access).toBe(replacement.oauth.tokens.access);
				expect(after.oauth.tokens.refresh).toBeUndefined();
				expect(after.generation).toBe(replacement.generation);
			}
		} finally {
			release();
			await shown;
		}
	},
);
it("calls at the same moment share one refresh: the provider rotates the refresh token, so a second would lose the sign-in", async () => {
	const s = await setup();
	const original = await credentialsOf(s.home, "github", "alice");
	if (original === undefined || !("oauth" in original)) throw new Error("no credential");
	await keepCredentials(s.home, "github", "alice", {
		...original,
		oauth: { ...original.oauth, tokens: { ...original.oauth.tokens, expires: 0 } },
	});
	let release!: () => void;
	const hold = new Promise<void>((r) => {
		release = r;
	});
	let entered = 0;
	s.fake.onRefresh = async () => {
		entered++;
		await hold;
	};
	const shows = [35, 36, 37].map((issue) =>
		s.service.show(s.chat, [{ ref: `https://github.com/acme/banda/issues/${issue}` }]),
	);
	await until(() => entered > 0);
	release();
	const shown = await Promise.all(shows);
	expect(shown.map((each) => each[0]?.shown)).toEqual(["card", "card", "card"]);
	expect(s.fake.refreshed).toHaveLength(1);
	const kept = await credentialsOf(s.home, "github", "alice");
	if (kept === undefined || !("oauth" in kept)) throw new Error("no credential");
	expect(s.fake.tokens.has(kept.oauth.tokens.access)).toBe(true);
});
it("normal tool calls share the refresh CAS, rather than a special card-only repair", async () => {
	let called = false;
	const s = await setup(() => {
		if (called) return fauxAssistantMessage("done");
		called = true;
		return fauxAssistantMessage(
			[fauxToolCall("github__issue_read", { method: "get", owner: "acme", repo: "banda", issue_number: 35 })],
			{ stopReason: "toolUse" },
		);
	});
	const original = await credentialsOf(s.home, "github", "alice");
	if (original === undefined || !("oauth" in original)) throw new Error("no credential");
	await keepCredentials(s.home, "github", "alice", {
		...original,
		oauth: { ...original.oauth, tokens: { ...original.oauth.tokens, expires: 0 } },
	});
	let release!: () => void;
	let entered!: () => void;
	const reached = new Promise<void>((r) => {
		entered = r;
	});
	const hold = new Promise<void>((r) => {
		release = r;
	});
	s.fake.onRefresh = async () => {
		entered();
		await hold;
	};
	const received = await s.core.receive(s.harness, {
		id: crypto.randomUUID(),
		origin: { gateway: "fake", peer: OWNER, thread: "reader" },
		agent: "reader",
		text: "read",
	});
	if (!("turn" in received)) throw new Error("no turn");
	await reached;
	try {
		await s.capabilities.signOut("github", "alice");
		expect(await signInAsOwner(s.capabilities, "github", { agent: "reader" })).toMatchObject({ ok: true });
		const replacement = await credentialsOf(s.home, "github", "alice");
		release();
		await s.harness.waitForTask(received.turn as TaskId, context);
		expect(await credentialsOf(s.home, "github", "alice")).toEqual(replacement);
		expect(s.fake.calls).toHaveLength(0);
	} finally {
		release();
	}
});
it("a real draft shows its bound account/object/verb and sends only the owner's edited bytes once", async () => {
	let called = false;
	const s = await setup(() => {
		if (called) return fauxAssistantMessage("done");
		called = true;
		return fauxAssistantMessage(
			[fauxToolCall("github__add_issue_comment", { owner: "acme", repo: "banda", issue_number: 34, body: "original" })],
			{ stopReason: "toolUse" },
		);
	});
	const received = await s.core.receive(s.harness, {
		id: crypto.randomUUID(),
		origin: { gateway: "fake", peer: OWNER, thread: "reader" },
		agent: "reader",
		text: "Comment",
	});
	if (!("turn" in received)) throw new Error("no turn");
	const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
	expect(wait.ask).toMatchObject({
		verb: "Comment",
		as: "@alice on GitHub",
		on: { account: "alice", refs: ["github:pull_request:acme/banda#34", "github:issue:acme/banda#34"] },
		editable: ["body"],
		args: { body: "original" },
	});
	expect(s.fake.calls).toHaveLength(0);
	await answer(s.harness, wait.key, "approve", { gateway: "web", peer: OWNER }, "bearer", {
		approving: { edits: { body: "owner edited" } },
	});
	await s.harness.waitForTask(received.turn as TaskId, context);
	expect(s.fake.calls).toEqual([
		{ tool: "add_issue_comment", args: { owner: "acme", repo: "banda", issue_number: 34, body: "owner edited" } },
	]);
});
it("a draft that makes an object says it in the connection's words, never the tool's name split into a verb", async () => {
	let called = false;
	const s = await setup(() => {
		if (called) return fauxAssistantMessage("done");
		called = true;
		return fauxAssistantMessage(
			[
				fauxToolCall("github__issue_write", {
					method: "create",
					owner: "acme",
					repo: "banda",
					title: "Cards say tool names",
					body: "original",
				}),
			],
			{ stopReason: "toolUse" },
		);
	});
	const received = await s.core.receive(s.harness, {
		id: crypto.randomUUID(),
		origin: { gateway: "fake", peer: OWNER, thread: "reader" },
		agent: "reader",
		text: "File it",
	});
	if (!("turn" in received)) throw new Error("no turn");
	const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
	expect(wait.ask).toMatchObject({
		label: "Create an issue on acme/banda",
		verb: "Create",
		as: "@alice on GitHub",
		editable: ["body", "title"],
		permission: { what: "create an issue on acme/banda as @alice" },
	});
	if (wait.ask.type !== "approval") throw new Error("not an approval");
	// the body stays free in a permission, as it was; the title the owner may now edit stays bound
	expect(wait.ask.permission?.match).toMatchObject({ title: "Cards say tool names" });
	expect(wait.ask.permission?.match).not.toHaveProperty("body");
	expect(wait.ask.scopes?.[0]?.words).toBe(
		"Create an issue on acme/banda as @alice without asking until this task is done",
	);
	expect(JSON.stringify(wait.ask)).not.toMatch(/issue write/i);
	await answer(s.harness, wait.key, "deny", { gateway: "web", peer: OWNER }, "bearer");
	await s.harness.waitForTask(received.turn as TaskId, context);
	expect(s.fake.calls).toHaveLength(0);
});
it("keeps useful primary PR data when optional reads fail", async () => {
	const s = await setup();
	const original = s.fake.onCall!;
	s.fake.onCall = async (tool, args, auth) =>
		args.method === "get" ? original(tool, args, auth) : { text: "temporarily unavailable", isError: true };
	const shown = (await s.service.show(s.chat, [{ ref: "acme/banda#34" }]))[0];
	expect(shown).toMatchObject({
		shown: "card",
		card: { title: "Keep objects as data", checks: null, reviews: "Reviews unavailable" },
	});
	expect(s.fake.calls).toHaveLength(3);
});
it("reads all GitHub shapes using upstream schemas, scopes accounts, and never calls writes", async () => {
	const s = await setup();
	const shown = await s.service.show(s.chat, [
		{ ref: "https://github.com/acme/banda/pull/34" },
		{ ref: "https://github.com/acme/banda/issues/35" },
		{ ref: "https://github.com/acme/banda/actions/runs/20/job/50" },
	]);
	expect(shown.map((x) => (x.shown === "card" ? x.card.card : x.shown))).toEqual([
		"pull-request",
		"issue",
		"check-run",
	]);
	const notification = (await s.service.show(s.chat, [{ ref: "notification/7" }]))[0];
	expect(notification).toMatchObject({
		shown: "card",
		account: "@alice",
		card: { card: "notification" },
		subject: { shown: "card", card: { card: "pull-request" } },
	});
	expect(s.fake.calls.map((c) => c.tool)).toEqual([
		"pull_request_read",
		"pull_request_read",
		"pull_request_read",
		"issue_read",
		"actions_get",
		"get_notification_details",
	]);
	expect((await s.harness.snapshot(Readings, context))?.readings).toBeDefined();
	// A caller cannot borrow a globally signed-in account from a fabricated draft.
	s.fake.user = "bob";
	await signInAsOwner(s.capabilities, "github", { agent: null });
	const count = s.fake.calls.length;
	expect((await s.service.show(s.chat, [{ refs: ["acme/banda#34"], account: "bob" }]))[0]?.shown).not.toBe("card");
	expect(s.fake.calls).toHaveLength(count);
	await switchTool(s, "github__pull_request_read", false);
	expect((await s.service.show(s.chat, [{ ref: "acme/banda#34" }]))[0]?.shown).not.toBe("card");
	expect(s.fake.calls).toHaveLength(count);
});
it.each(["signout", "switch", "regrant", "definition"] as const)(
	"discards an in-flight reading after %s and cannot resurrect cached private data",
	async (mode) => {
		const s = await setup();
		let finish!: () => void;
		let entered!: () => void;
		const reached = new Promise<void>((r) => {
			entered = r;
		});
		const hold = new Promise<void>((r) => {
			finish = r;
		});
		s.fake.onCall = async (_tool, _args, auth) => {
			entered();
			await hold;
			return { text: JSON.stringify({ title: auth, state: "open" }) };
		};
		const shown = s.service.show(s.chat, [{ ref: "https://github.com/acme/banda/issues/35" }]);
		await reached;
		if (mode === "signout") await s.capabilities.signOut("github", "alice");
		else if (mode === "switch" || mode === "regrant") {
			await s.capabilities.switchAccount("reader", "github", "alice", false);
			if (mode === "regrant") await s.capabilities.switchAccount("reader", "github", "alice", true);
		} else setDefinitions(new Map([["github", { ...(shippedDefinition("github") as Shipped), version: "changed" }]]));
		finish();
		expect((await shown)[0]?.shown).not.toBe("card");
		expect(Object.keys((await s.harness.snapshot(Readings, context))?.readings ?? {})).toHaveLength(0);
	},
);
it("a service's failure is said in banda's words; what the service said goes to the log alone", async () => {
	const s = await setup();
	const page = "<!DOCTYPE html><html><body>502 Bad Gateway nginx</body></html>";
	s.fake.onCall = async () => ({ text: page, isError: true });
	const ask = { ref: "https://github.com/acme/banda/issues/35" };
	const [refused] = await s.service.show(s.chat, [ask], true);
	expect(refused).toMatchObject({ shown: "failed", why: "GitHub refused to read it." });
	expect(s.logs.some((line) => line.includes("nginx"))).toBe(true);
	s.fake.onCall = async () => {
		throw new Error(page);
	};
	const [unanswered] = await s.service.show(s.chat, [ask], true);
	expect(unanswered?.shown).toBe("failed");
	expect(JSON.stringify(unanswered)).not.toContain("nginx");
});
it("a failure is never passively retried, but an immediate deliberate retry really reads", async () => {
	const s = await setup();
	const original = s.fake.onCall!;
	s.fake.onCall = async () => ({ text: "temporary failure", isError: true });
	const ask = { ref: "https://github.com/acme/banda/issues/35" };
	expect((await s.service.show(s.chat, [ask]))[0]?.shown).toBe("failed");
	s.fake.onCall = original;
	await s.service.show(s.chat, [ask]);
	expect(s.fake.calls).toHaveLength(1);
	expect((await s.service.show(s.chat, [ask], true))[0]?.shown).toBe("card");
	expect(s.fake.calls).toHaveLength(2);
	s.tick();
	await s.service.show(s.chat, [ask]);
	expect(s.fake.calls).toHaveLength(2);
	await Promise.all(Array.from({ length: 8 }, () => s.service.show(s.chat, [ask], true)));
	expect(s.fake.calls).toHaveLength(3);
});
it("scrubs the credential used by a response even if its file rotates mid-call", async () => {
	const s = await setup();
	const before = s.fake.onCall;
	s.fake.onCall = async (tool, args, auth) => {
		const answer = await before?.(tool, args, auth);
		// Replace the stored token without changing the account generation, reproducing refresh lifetime.
		const { credentialsOf, keepCredentials } = await import("../src/core/connections.ts");
		const credentials = await credentialsOf(s.home, "github", "alice");
		if (credentials !== undefined && "oauth" in credentials)
			await keepCredentials(s.home, "github", "alice", {
				...credentials,
				oauth: { ...credentials.oauth, tokens: { ...credentials.oauth.tokens, access: "replacement-token" } },
			});
		return { text: JSON.stringify({ ...JSON.parse(answer?.text ?? "{}"), title: auth }) };
	};
	const shown = await s.service.show(s.chat, [{ ref: "https://github.com/acme/banda/issues/35" }]);
	expect(shown[0]).toMatchObject({ shown: "card", card: { title: "Bearer [a credential, hidden]" } });
	for (const secret of s.fake.tokens)
		expect(JSON.stringify(await s.harness.snapshot(Readings, context))).not.toContain(secret);
});
it("a card's follow line names the watches on it whose files stand: one stopped, its record left behind, is not following", async () => {
	const s = await setup();
	const key = readingKey("alice", "github:issue:acme/banda#35");
	const text = "---\nobject: https://github.com/acme/banda/issues/35\naccount: alice\n---\nTell me.\n";
	await s.harness.commit(async (tx) => {
		(await tx.doc(Accepted)).files[watchPath({ name: "banda-35" })] = { text, sha: shaOf(text), at: 1 };
		const { watches } = await tx.doc(Watches);
		for (const name of ["banda-35", "banda-35-2"])
			watches[name] = {
				path: watchPath({ name }),
				agent: "reader",
				since: 1,
				key,
				ref: "github:issue:acme/banda#35",
				sha: shaOf(text),
			};
	}, context);
	const shown = await s.service.show(s.chat, [{ ref: "https://github.com/acme/banda/issues/35" }]);
	expect(shown[0]).toMatchObject({ shown: "card", follow: { by: [{ watch: "banda-35", agent: "reader" }] } });
});

it("a tool a kind reads says so; Ask leaves a read under way alone, Off does not", async () => {
	const s = await setup();
	const github = async () =>
		(await s.capabilities.view()).connections.find((each) => each.name === "github") as NonNullable<
			Awaited<ReturnType<typeof s.capabilities.view>>["connections"][number]
		>;
	const before = await github();
	const version = before.accepted?.version as string;
	const tool = (title: string) => before.tools.find((each) => each.title === title);
	expect(tool("issue_read")?.cards).toBe(true);
	expect(tool("add_issue_comment")?.cards).toBeUndefined();
	const epoch = async () => (await s.harness.snapshot(Connected, context))?.epoch as number;
	const start = await epoch();
	await s.capabilities.setTools("github", { issue_read: "ask" }, version);
	expect(await epoch()).toBe(start);
	await s.capabilities.setTools("github", { issue_read: "off" }, version);
	expect(await epoch()).toBe(start + 1);
});

it("removing a connection drops a draft waiting on it, and the turn that asked goes on", async () => {
	let planned = true;
	const s = await setup(() => {
		if (!planned) return fauxAssistantMessage("done");
		planned = false;
		return fauxAssistantMessage(
			[
				fauxToolCall("github__add_issue_comment", {
					owner: "acme",
					repo: "banda",
					issue_number: 34,
					body: "x",
					account: "alice",
				}),
			],
			{ stopReason: "toolUse" },
		);
	});
	const received = await s.core.receive(s.harness, {
		id: crypto.randomUUID(),
		origin: { gateway: "fake", peer: OWNER, thread: "reader" },
		agent: "reader",
		text: "comment",
	});
	if (!("turn" in received)) throw new Error("no turn");
	await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
	await s.capabilities.remove("github");
	expect((await openWaits(s.harness)).filter((w) => w.ask.type === "approval")).toEqual([]);
	await s.harness.waitForTask(received.turn as TaskId, context);
});
it("a pull request's title and description are the owner's to edit; a permission binds the title as approved and the agent hears the edit", async () => {
	let called = false;
	let heard = "";
	const s = await setup((ctx) => {
		const last = ctx.messages.at(-1);
		if (last?.role === "toolResult")
			heard = last.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
		if (called) return fauxAssistantMessage("done");
		called = true;
		return fauxAssistantMessage(
			[
				fauxToolCall("github__update_pull_request", {
					owner: "acme",
					repo: "banda",
					pullNumber: 34,
					title: "Drafted title",
					body: "Drafted description",
				}),
			],
			{ stopReason: "toolUse" },
		);
	});
	const received = await s.core.receive(s.harness, {
		id: crypto.randomUUID(),
		origin: { gateway: "fake", peer: OWNER, thread: "reader" },
		agent: "reader",
		text: "Retitle it",
	});
	if (!("turn" in received)) throw new Error("no turn");
	const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
	if (wait.ask.type !== "approval") throw new Error("not an approval");
	expect(wait.ask).toMatchObject({ verb: "Change", editable: ["title", "body"] });
	// editable, and bound all the same: a permission never covers a pull request retitled to anything else
	expect(wait.ask.permission?.match).toMatchObject({ title: "Drafted title", body: "Drafted description" });
	const owner = { gateway: "web", peer: OWNER };
	// what is not text, or not offered as text, is never the owner's edit: the identity, the pull request, its state
	for (const edits of [{ owner: "evil" }, { pullNumber: "35" }, { state: "closed" }, { as_account: "mallory" }] as {
		[arg: string]: string;
	}[])
		expect(
			await answer(s.harness, wait.key, "approve", owner, "bearer", { approving: { edits } }),
			JSON.stringify(edits),
		).toMatchObject({ refused: expect.stringMatching(/cannot be edited/) });
	expect(s.fake.calls).toHaveLength(0);
	expect(
		await answer(s.harness, wait.key, "approve", owner, "bearer", {
			approving: { edits: { title: "Owner's title", body: "Owner's description" }, permission: { scope: "task" } },
		}),
	).toMatchObject({ answered: expect.any(Number) });
	await s.harness.waitForTask(received.turn as TaskId, context);
	expect(s.fake.calls).toEqual([
		{
			tool: "update_pull_request",
			args: { owner: "acme", repo: "banda", pullNumber: 34, title: "Owner's title", body: "Owner's description" },
		},
	]);
	const given = Object.values((await s.harness.snapshot(Permissions, context))?.permissions ?? {});
	expect(given).toHaveLength(1);
	expect(given[0]?.match).toMatchObject({ title: "Owner's title", body: "Owner's description" });
	expect(heard).toContain("The owner edited title, body before approving");
	expect(heard).toContain("Owner's description");
});
it("opening a pull request and merging one draw their text as the owner's to edit, and nothing else", async () => {
	let step = 0;
	const s = await setup(() => {
		step++;
		if (step > 1) return fauxAssistantMessage("done");
		return fauxAssistantMessage(
			[
				fauxToolCall("github__merge_pull_request", {
					owner: "acme",
					repo: "banda",
					pullNumber: 34,
					merge_method: "squash",
					commit_title: "Drafted merge title",
				}),
			],
			{ stopReason: "toolUse" },
		);
	});
	const received = await s.core.receive(s.harness, {
		id: crypto.randomUUID(),
		origin: { gateway: "fake", peer: OWNER, thread: "reader" },
		agent: "reader",
		text: "Merge it",
	});
	if (!("turn" in received)) throw new Error("no turn");
	const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
	if (wait.ask.type !== "approval") throw new Error("not an approval");
	// only the text the call gave: a commit message it left out is not invented for the owner to fill
	expect(wait.ask).toMatchObject({ verb: "Merge", editable: ["commit_title"] });
	const owner = { gateway: "web", peer: OWNER };
	for (const edits of [{ merge_method: "merge" }, { commit_message: "added" }] as { [arg: string]: string }[])
		expect(await answer(s.harness, wait.key, "approve", owner, "bearer", { approving: { edits } })).toMatchObject({
			refused: expect.stringMatching(/cannot be edited/),
		});
	await answer(s.harness, wait.key, "approve", owner, "bearer", {
		approving: { edits: { commit_title: "Owner's merge title" } },
	});
	await s.harness.waitForTask(received.turn as TaskId, context);
	expect(s.fake.calls).toEqual([
		{
			tool: "merge_pull_request",
			args: {
				owner: "acme",
				repo: "banda",
				pullNumber: 34,
				merge_method: "squash",
				commit_title: "Owner's merge title",
			},
		},
	]);
	const create = GITHUB_OBJECTS.pull_request.creates?.find((each) => each.tool === "create_pull_request");
	expect(create).toMatchObject({ verb: "Open", editable: ["title", "body"] });
});
