/**
 * A home made by an earlier build opens in this one: a stored doc whose shape a rename changed is migrated by its
 * definition's version, never read as missing. Each case writes the earlier shape with that version's definition,
 * closes the store, and reads it back through today's.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, defineDoc, defineExtension, type JsonObject } from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import { Accepted, agentPath, LEAD, LEAD_TEXT, shaOf } from "../src/core/agents.ts";
import { Artifacts } from "../src/core/artifacts.ts";
import { EffectRun } from "../src/core/ask.ts";
import { ConnectionCalls } from "../src/core/connection-calls.ts";
import { acceptedNames, Connected, ToolSettings } from "../src/core/connections.ts";
import { Devices, INVITE_MS, pairingState } from "../src/core/devices.ts";
import { Tickets } from "../src/core/egress.ts";
import { HOME_FORMAT } from "../src/core/format.ts";
import { Greeting, type GreetingDoc } from "../src/core/greeting.ts";
import { Harnesses } from "../src/core/harness.ts";
import { keepReading, Readings } from "../src/core/objects.ts";
import { Permissions } from "../src/core/permissions.ts";
import { Proposals } from "../src/core/proposals.ts";
import { FileCredentialStore } from "../src/core/provider-credentials.ts";
import { RoutineRuns, Routines } from "../src/core/routines.ts";
import { type RunStat, RunStats } from "../src/core/run-stats.ts";
import { SignInTrouble } from "../src/core/sign-in-trouble.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineWait } from "../src/core/wait.ts";
import { Followed, Watches } from "../src/core/watches.ts";
import { AgentPublications, queueAgentPublication } from "../src/server/agent-publication.ts";
import { tempHome } from "./helpers.ts";

const open = (home: string) => openStore(home, { models: createModels(), registry: createRegistry() });

/** Watches as every build through 0.2.0 stored them: version 1. */
const WatchesV1 = defineDoc<{ watches: { [id: string]: JsonObject } }>({
	kind: "banda.watches",
	version: 1,
	scope: "session",
	initial: () => ({ watches: {} }),
	checkpointWhen: () => true,
});

it("reopens one captured connection authority on its task, approval and permission without a migration", async () => {
	const home = await tempHome();
	const wait = defineWait(async () => {});
	const registry = createRegistry();
	registry.install(defineExtension({ name: "test.authority", tasks: [wait] }));
	const before = await openStore(home, { models: createModels(), registry });
	const authority = { connection: "cal", tool: "create", version: "s1", listing: 2, accountArg: "as_account" as const };
	const args = { account: { key: "provider", generation: "provider" }, as_account: { key: "ana", generation: "G1" } };
	const id = await before.commit(async (tx) => {
		const connected = await tx.doc(Connected);
		connected.versions = 2;
		connected.servers.cal = { service: "Calendar", url: "https://cal.example/mcp", auth: "oauth", version: 1, at: 0 };
		connected.connections.cal = {
			version: "s1",
			tools: {
				create: {
					generation: 2,
					description: "create",
					schema: { type: "object", properties: { account: { type: "object" } } },
				},
			},
			at: 0,
		};
		const permissions = await tx.doc(Permissions);
		permissions.permissions["1"] = {
			tool: "cal__create",
			authority,
			match: args,
			what: "create",
			scope: "always",
			agent: LEAD,
			at: 0,
			wait: 0,
		};
		permissions.next = 2;
		const chat = await tx.createConversation({ ownership: { kind: "ownerless" } });
		return tx.createTask(
			wait,
			{
				key: "approval",
				ask: { type: "approval", tool: "cal__create", authority, args, floor: "money" },
				deadline: Date.now() + 60_000,
			},
			{ conversationId: chat.id, ownership: { kind: "conversation" } },
		);
	}, context);
	await before.commit(async (tx) => {
		const run = await tx.doc(EffectRun, id);
		run.authority = authority;
		run.draft = args;
	}, context);
	const expected = {
		connected: await before.snapshot(Connected, context),
		permissions: await before.snapshot(Permissions, context),
		run: await before.snapshot(EffectRun, id, context),
		ask: (await before.getTask(id, context))?.input,
	};
	await before.close(context);
	const after = await openStore(home, { models: createModels(), registry });
	try {
		expect(await after.snapshot(Connected, context)).toEqual(expected.connected);
		expect(await after.snapshot(Permissions, context)).toEqual(expected.permissions);
		expect(await after.snapshot(EffectRun, id, context)).toEqual(expected.run);
		expect((await after.getTask(id, context))?.input).toEqual(expected.ask);
	} finally {
		await after.close(context);
	}
});

it("reopens the exact pending owner publication and accepted bytes without a migration", async () => {
	const home = await tempHome();
	const before = await open(home);
	const text = `${LEAD_TEXT}\nA saved owner revision.\n`;
	const file = { text, sha: shaOf(text), at: 123 };
	await before.commit(async (tx) => {
		await queueAgentPublication(tx, { name: LEAD, file, base: shaOf(LEAD_TEXT), workingBase: shaOf(LEAD_TEXT) });
		(await tx.doc(Accepted)).files[agentPath(LEAD)] = file;
	}, context);
	const expected = await before.snapshot(AgentPublications, context);
	await before.close(context);
	const after = await open(home);
	try {
		expect(await after.snapshot(AgentPublications, context)).toEqual(expected);
		expect((await after.snapshot(AgentPublications, context))?.operations["1"]).toMatchObject({
			id: 1,
			name: LEAD,
			file,
			state: { kind: "pending" },
		});
		expect((await after.snapshot(Accepted, context))?.files[agentPath(LEAD)]).toEqual(file);
	} finally {
		await after.close(context);
	}
});

it("reopens proposals as stored, each naming its tool call, and one from before ids were minted without", async () => {
	const home = await tempHome();
	const before = await open(home);
	const group = { chat: 3, from: "sancho", kind: "group", name: "Research", members: ["sancho", "reader"] };
	const proposals = {
		// an earlier build's, which minted ids (none does now): the id and the call that made it (`task`, `call`)
		pab3cd5ef7g: {
			...group,
			id: "pab3cd5ef7g",
			memberNames: ["Sancho", "Reader"],
			at: 2,
			state: "pending",
			task: 7,
			call: "toolu_01Ab",
		},
		// an earlier build's: its id is the call's, and its record names none
		"8:toolu_02Cd": { ...group, id: "8:toolu_02Cd", memberNames: ["Sancho", "Reader"], at: 1, state: "pending" },
	};
	await before.commit(async (tx) => {
		(await tx.doc(Proposals)).proposals = JSON.parse(JSON.stringify(proposals));
	}, context);
	await before.close(context);
	const after = await open(home);
	try {
		expect((await after.snapshot(Proposals, context))?.proposals).toEqual(proposals);
	} finally {
		await after.close(context);
	}
});

it("reads a host permission given before permissions named their agent (Permissions version 1) as the lead's", async () => {
	const home = await tempHome();
	type V1 = { tool: string; match: { [key: string]: string }; what: string; scope: string; at: number; wait: number };
	const v1 = defineDoc<{ permissions: { [id: string]: V1 }; next: number }>({
		kind: "banda.permissions",
		version: 1,
		scope: "session",
		initial: () => ({ permissions: {}, next: 1 }),
		checkpointWhen: () => true,
	});
	const before = await open(home);
	await before.commit(async (tx) => {
		const doc = await tx.doc(v1);
		const base = { tool: "propose_send", at: 1, wait: 1 };
		doc.permissions["1"] = {
			...base,
			match: { _host: "github.com" },
			what: "send anything to github.com",
			scope: "host",
		};
		doc.permissions["2"] = {
			...base,
			match: { _route: "POST a.example/x" },
			what: "send POST requests",
			scope: "always",
		};
		doc.next = 3;
	}, context);
	await before.close(context);

	const after = await open(home);
	try {
		const doc = await after.snapshot(Permissions, context);
		expect(doc?.permissions["1"]).toMatchObject({ agent: LEAD, what: "your lead may send anything to github.com" });
		expect(doc?.permissions["2"]).not.toHaveProperty("agent");
		expect(doc?.next).toBe(3);
	} finally {
		await after.close(context);
	}
});

it("reopens current account authority and object readings without a migration", async () => {
	const home = await tempHome();
	const before = await open(home);
	await before.commit(async (tx) => {
		const connected = await tx.doc(Connected);
		connected.epoch = 7;
		connected.accounts.github = { alice: { id: "alice", at: 123 } };
		connected.accounts.notes = { "account-1": { id: "account 1", label: "Work", at: 124 } };
		connected.on.reader = { github: ["alice"] };
		connected.off.github__issue_read = "owner";
		connected.off.github__add_comment = "waiting";
		connected.added.github = { at: 99 };
		connected.versions = 5;
		connected.servers.ernesto = {
			service: "Ernesto",
			url: "https://ernesto.example/mcp",
			auth: "oauth",
			scopes: ["mcp"],
			version: 3,
			at: 1,
		};
		connected.reads.github = { tools: ["list_notifications"], version: 5 };
		(await tx.doc(ToolSettings)).set.github__issue_write = "always";
		(await tx.doc(Followed)).objects["github/alice/pull_request:org/repo#7"] = {
			answers: { pr: { head: { sha: "b2" } }, derived: { checks_green: false } },
			at: 455,
			source: "accepted-definition-and-account-generation",
			version: 2,
			earlier: [{ version: 1, answers: { pr: { head: { sha: "a1" } }, derived: { checks_green: true } } }],
			through: 455,
			heldBack: ["checks_green"],
		};
		await keepReading(tx, "github/alice/issue:org/repo#12", {
			connection: "github",
			account: "alice",
			kind: "issue",
			source: "accepted-definition-and-account-generation",
			at: 456,
			card: {
				card: "issue",
				repo: "org/repo",
				number: 12,
				title: "Readings survive a restart",
				state: "unknown",
				author: "alice",
				labels: [],
				comments: null,
			},
		});
		await keepReading(tx, "calendar/me@example.test/event:calendar/cHJpbWFyeSBlMQ", {
			connection: "calendar",
			account: "me@example.test",
			kind: "event",
			source: "accepted-definition-and-account-generation",
			at: 789,
			card: {
				card: "event",
				title: "Planning",
				start: "2026-11-09T10:00:00+01:00",
				end: "2026-11-09T11:00:00+01:00",
				allDay: false,
				timeZone: "Europe/Madrid",
				location: "",
				organizer: "me@example.test",
				who: "Ana +2",
				attendees: null,
				response: "accepted",
				status: "confirmed",
				description: "",
				url: "https://www.google.com/calendar/event?eid=x",
			},
		});
		await keepReading(tx, "contacts/me@example.test/contact:contacts/oc1", {
			connection: "contacts",
			account: "me@example.test",
			kind: "contact",
			source: "accepted-definition-and-account-generation",
			at: 790,
			card: {
				card: "contact",
				name: "Bo",
				emails: "bo@example.test",
				phones: "",
				organization: "",
				title: "",
				other: true,
			},
		});
		await keepReading(tx, "drive/me@example.test/file:drive/1aBcD", {
			connection: "drive",
			account: "me@example.test",
			kind: "file",
			source: "accepted-definition-and-account-generation",
			at: 790,
			card: {
				card: "file",
				name: "Q1 rollout plan",
				kind: "doc",
				mimeType: "application/vnd.google-apps.document",
				owner: "Ana",
				modified: "2026-11-05T16:42:10.000Z",
				size: null,
				description: "",
				url: "https://docs.google.com/document/d/1aBcD/edit",
			},
		});
		await keepReading(tx, "gmail/me@example.test/search:gmail/search/from%3Aboss", {
			connection: "gmail",
			account: "me@example.test",
			kind: "search",
			source: "accepted-definition-and-account-generation",
			at: 791,
			card: {
				card: "messages",
				title: "mail matching from:boss",
				search: true,
				messages: [{ id: "m1", from: "Boss <boss@example.test>", subject: "Numbers", date: "Mon, 2 Nov 2026" }],
				total: 1,
			},
		});
		await keepReading(tx, "slack/@ana at Acme/thread:slack/C0GENERAL/p1700000000.000100", {
			connection: "slack",
			account: "@ana at Acme",
			kind: "thread",
			source: "accepted-definition-and-account-generation",
			at: 792,
			card: {
				card: "messages",
				title: "#general",
				search: false,
				messages: [
					{
						id: "1700000150.000150",
						from: "@deploybot [bot]",
						subject: "",
						date: "2023-11-14T22:15:50.000Z",
						text: "Done",
					},
				],
				total: 3,
				url: "https://acme.slack.com/archives/C0GENERAL/p1700000000000100",
				service: "slack",
				place: "thread",
			},
		});
		await keepReading(tx, "slack/@ana at Acme/person:slack/user/U0OLGA", {
			connection: "slack",
			account: "@ana at Acme",
			kind: "person",
			source: "accepted-definition-and-account-generation",
			at: 792,
			card: {
				card: "contact",
				name: "Olga Ivanova",
				emails: "",
				phones: "",
				organization: "",
				title: "Partner",
				other: false,
				service: "slack",
				handle: "@olga",
				status: "",
				timezone: "Europe/Berlin",
				outside: true,
			},
		});
	}, context);
	await before.close(context);
	const after = await open(home);
	try {
		expect(await after.snapshot(Connected, context)).toMatchObject({
			epoch: 7,
			accounts: {
				github: { alice: { id: "alice", at: 123 } },
				notes: { "account-1": { id: "account 1", label: "Work", at: 124 } },
			},
			on: { reader: { github: ["alice"] } },
			off: { github__issue_read: "owner", github__add_comment: "waiting" },
			added: { github: { at: 99 } },
			versions: 5,
			servers: {
				ernesto: {
					service: "Ernesto",
					url: "https://ernesto.example/mcp",
					auth: "oauth",
					scopes: ["mcp"],
					version: 3,
					at: 1,
				},
			},
			reads: { github: { tools: ["list_notifications"], version: 5 } },
		});
		expect(await after.snapshot(ToolSettings, context)).toEqual({ set: { github__issue_write: "always" } });
		expect((await after.snapshot(Followed, context))?.objects["github/alice/pull_request:org/repo#7"]).toMatchObject({
			version: 2,
			earlier: [{ version: 1 }],
			heldBack: ["checks_green"],
		});
		expect(await after.snapshot(Connected, context)).toMatchObject({});
		expect((await after.snapshot(Readings, context))?.readings["github/alice/issue:org/repo#12"]).toMatchObject({
			account: "alice",
			source: "accepted-definition-and-account-generation",
			at: 456,
			card: { title: "Readings survive a restart", state: "unknown", comments: null },
		});
		expect(
			(await after.snapshot(Readings, context))?.readings["calendar/me@example.test/event:calendar/cHJpbWFyeSBlMQ"],
		).toMatchObject({ card: { card: "event", attendees: null, allDay: false, who: "Ana +2" } });
		expect(
			(await after.snapshot(Readings, context))?.readings["contacts/me@example.test/contact:contacts/oc1"],
		).toMatchObject({ card: { card: "contact", other: true, emails: "bo@example.test" } });
		expect((await after.snapshot(Readings, context))?.readings["drive/me@example.test/file:drive/1aBcD"]).toMatchObject(
			{
				card: { card: "file", kind: "doc", size: null, name: "Q1 rollout plan" },
			},
		);
		expect(
			(await after.snapshot(Readings, context))?.readings["gmail/me@example.test/search:gmail/search/from%3Aboss"],
		).toMatchObject({ card: { card: "messages", search: true, messages: [{ id: "m1", subject: "Numbers" }] } });
		const readings = (await after.snapshot(Readings, context))?.readings ?? {};
		expect(readings["slack/@ana at Acme/thread:slack/C0GENERAL/p1700000000.000100"]).toMatchObject({
			card: { service: "slack", place: "thread", messages: [{ id: "1700000150.000150", text: "Done" }] },
		});
		expect(readings["slack/@ana at Acme/person:slack/user/U0OLGA"]).toMatchObject({
			card: { card: "contact", service: "slack", handle: "@olga", outside: true },
		});
	} finally {
		await after.close(context);
	}
});

it("reads connections stored before anonymous MCP access (Connected version 1) with no agent switches", async () => {
	const home = await tempHome();
	const v1 = defineDoc<{
		epoch: number;
		connections: { [name: string]: never };
		off: { [tool: string]: true };
		accounts: { [connection: string]: never };
		on: { [agent: string]: never };
	}>({
		kind: "banda.connections",
		version: 1,
		scope: "session",
		initial: () => ({ epoch: 0, connections: {}, off: {}, accounts: {}, on: {} }),
		checkpointWhen: () => true,
	});
	const before = await open(home);
	await before.commit(async (tx) => {
		const doc = await tx.doc(v1);
		doc.epoch = 4;
		doc.off = { github__merge: true };
	}, context);
	await before.close(context);

	const after = await open(home);
	try {
		await after.commit(async (tx) => {
			const doc = await tx.doc(Connected);
			expect(doc.public).toEqual({});
			doc.public["mcp-new"] = [LEAD];
		}, context);
		const doc = await after.snapshot(Connected, context);
		expect(doc).toMatchObject({ epoch: 4, off: { github__merge: "owner" }, public: { "mcp-new": [LEAD] } });
	} finally {
		await after.close(context);
	}
});

// 0.1.0-alpha.8 and every release before it wrote Connected version 2 with none of `added`, `servers`, `reads` and
// `versions`, a listing bound to its file's hash as `sha`, and a switch off as `true`; a start of a later build that
// failed on it wrote it back as version 3, unchanged
for (const version of [2, 3])
	it(`reads connections 0.1.0-alpha.8 stored (as Connected version ${version}) in today's shape`, async () => {
		const home = await tempHome();
		const old = defineDoc<JsonObject>({
			kind: "banda.connections",
			version,
			scope: "session",
			initial: () => ({ epoch: 0, connections: {}, off: {}, accounts: {}, on: {}, public: {} }),
			checkpointWhen: () => true,
		});
		const listed = { description: "Read the tide tables", schema: { type: "object" }, readOnlyHint: true };
		const account = { id: "ana", at: 3 };
		const before = await open(home);
		await before.commit(async (tx) => {
			const doc = await tx.doc(old);
			doc.epoch = 2;
			doc.connections = { tides: { sha: "c".repeat(64), tools: { read: listed }, notes: "Ports only.", at: 5 } };
			doc.off = { tides__purge: true };
			doc.accounts = { tides: { ana: account } };
			doc.on = { [LEAD]: { tides: ["ana"] } };
			doc.public = { docs: [LEAD] };
		}, context);
		await before.close(context);

		const after = await open(home);
		try {
			expect(await after.snapshot(Connected, context)).toEqual({
				epoch: 2,
				// the definition it was listed for: no definition has that version now, so it is listed again
				connections: { tides: { version: "c".repeat(64), tools: { read: listed }, notes: "Ports only.", at: 5 } },
				// only the owner switched a tool off then
				off: { tides__purge: "owner" },
				accounts: { tides: { ana: account } },
				on: { [LEAD]: { tides: ["ana"] } },
				public: { docs: [LEAD] },
				added: {},
				servers: {},
				reads: {},
				versions: 0,
			});
			// and what reads it from the start of a daemon on runs
			expect(await after.commit((tx) => acceptedNames(tx), context)).toEqual([]);
		} finally {
			await after.close(context);
		}
	});

it("reads connections stored before servers run by their command (Connected version 2) as they were", async () => {
	const home = await tempHome();
	type V2 = {
		epoch: number;
		connections: { [name: string]: never };
		off: { [tool: string]: "owner" | "waiting" };
		accounts: { [connection: string]: never };
		on: { [agent: string]: never };
		public: { [connection: string]: string[] };
		added: { [connection: string]: { at: number } };
		servers: {
			[connection: string]: {
				service: string;
				url: string;
				auth: "none" | "key" | "oauth";
				version: number;
				at: number;
			};
		};
		reads: { [connection: string]: never };
		versions: number;
	};
	const v2 = defineDoc<V2>({
		kind: "banda.connections",
		version: 2,
		scope: "session",
		initial: () => ({
			epoch: 0,
			connections: {},
			off: {},
			accounts: {},
			on: {},
			public: {},
			added: {},
			servers: {},
			reads: {},
			versions: 0,
		}),
		checkpointWhen: () => true,
	});
	const before = await open(home);
	await before.commit(async (tx) => {
		const doc = await tx.doc(v2);
		doc.versions = 1;
		doc.servers.docs = { service: "Docs", url: "https://docs.example/mcp", auth: "none", version: 1, at: 5 };
		doc.public.docs = [LEAD];
	}, context);
	const stored = await before.snapshot(v2, context);
	await before.close(context);

	const after = await open(home);
	try {
		expect(await after.snapshot(Connected, context)).toEqual(stored);
		await after.commit(async (tx) => {
			const doc = await tx.doc(Connected);
			doc.versions++;
			doc.servers.wallet = {
				service: "Wallet",
				auth: "none",
				local: {
					command: "npx",
					args: ["-y", "wallet-mcp"],
					env: ["WALLET_KEY", "WALLET_NETWORK"],
					shown: { WALLET_NETWORK: "mainnet" },
				},
				version: doc.versions,
				at: 6,
			};
		}, context);
		expect((await after.snapshot(Connected, context))?.servers).toEqual({
			...stored?.servers,
			wallet: expect.objectContaining({
				local: {
					command: "npx",
					args: ["-y", "wallet-mcp"],
					env: ["WALLET_KEY", "WALLET_NETWORK"],
					shown: { WALLET_NETWORK: "mainnet" },
				},
			}),
		});
	} finally {
		await after.close(context);
	}
});

it("reopens devices, an invite claimed and a request waiting as they were stored", async () => {
	const home = await tempHome();
	const phone = "a".repeat(64);
	const tablet = "b".repeat(64);
	const before = await open(home);
	await before.commit(async (tx) => {
		const doc = await tx.doc(Devices);
		doc.devices[phone] = { name: "Pixel", paired: 10, revoked: 20 };
		doc.invites.h1 = { made: 30, expires: 30 + INVITE_MS, claimed: { by: tablet, at: 31 } };
		doc.invites.h0 = {
			made: 1,
			expires: 1 + INVITE_MS,
			claimed: { by: phone, at: 2 },
			spent: { at: 10, approved: true },
		};
		doc.requests[tablet] = { name: "Tablet", at: 31, invite: "h1" };
	}, context);
	await before.close(context);
	const after = await open(home);
	try {
		const doc = await after.snapshot(Devices, context);
		expect(doc).toEqual({
			devices: { [phone]: { name: "Pixel", paired: 10, revoked: 20 } },
			invites: {
				h1: { made: 30, expires: 30 + INVITE_MS, claimed: { by: tablet, at: 31 } },
				h0: { made: 1, expires: 1 + INVITE_MS, claimed: { by: phone, at: 2 }, spent: { at: 10, approved: true } },
			},
			requests: { [tablet]: { name: "Tablet", at: 31, invite: "h1" } },
		});
		expect(pairingState(doc, tablet, 32)).toBe("pending");
		expect(pairingState(doc, phone, 32)).toBe("revoked");
	} finally {
		await after.close(context);
	}
});

it("reopens current harness authority, continuation and process identities unchanged", async () => {
	const home = await tempHome();
	const before = await open(home);
	const session = {
		chat: 1,
		agent: "sancho",
		harness: "fake",
		folder: "~/code/app",
		prompt: "fix",
		state: "working" as const,
		at: 1,
		// a decided step keeps the ask's kind, so a folded row can say it in words after a reopen; a report past its cut
		// names the blob that holds it whole
		steps: [
			{ kind: "decided" as const, command: "make deploy", ask: "execute", allowed: true },
			{ kind: "said" as const, text: "Deployed… (cut) …done.", full: { chars: 5000, blob: "e".repeat(64) } },
		],
		dropped: 0,
		// the latest useful session/update of each kind, one each
		updates: { usage: { used: 20, size: 100 }, info: { title: "Fixing" } },
		notes: [{ text: "check", at: 2, from: "agent" as const, call: "n1", sent: true as const }],
		continues: 9,
		continuation: "native" as const,
		home: "/home/owner/.banda",
		marker: "10-1-uuid",
		groups: [{ id: 42, members: [{ pid: 42, started: 1234 }] }],
	};
	await before.commit(async (tx) => {
		const doc = await tx.doc(Harnesses);
		doc.accounts.fake = { folder: "~/code", agents: ["sancho"] };
		doc.sessions[10] = session;
	}, context);
	await before.close(context);
	const after = await open(home);
	try {
		expect((await after.snapshot(Harnesses, context))?.sessions[10]).toEqual(session);
	} finally {
		await after.close(context);
	}
});

it("reads routines stored by their place (format 4) under the ids they had, each record with its file's path", async () => {
	const home = await tempHome();
	// as format 4 stored them: the id is the file's place, and no record says a path
	const Stored = defineDoc<{ routines: { [id: string]: { agent?: string; since?: number; wakes?: number[] } } }>({
		kind: "banda.routines",
		version: 1,
		scope: "session",
		initial: () => ({ routines: {} }),
		checkpointWhen: () => true,
	});
	const text = "---\ndescription: Tea\nevery: 1d\n---\nTea.\n";
	const file = { sha: shaOf(text), text, at: 1 };
	const before = await open(home);
	await before.commit(async (tx) => {
		const { routines } = await tx.doc(Stored);
		routines["mara/tea"] = { agent: "mara", since: 5, wakes: [6, 7] };
		routines.tea = { agent: "mara" };
		routines.gone = { since: 2 };
		// a key that named no place was no routine's
		routines["a/b/c"] = {};
		const { files } = await tx.doc(Accepted);
		files["agents/mara/routines/tea.md"] = file;
		files["routines/tea.md"] = file;
		// accepted, and no record yet
		files["agents/mara/routines/brief.md"] = file;
		files["routines/standup.md"] = file;
	}, context);
	await before.close(context);
	await writeFile(join(home, "format"), "4\n");
	const expected = {
		"mara/tea": { path: "agents/mara/routines/tea.md", agent: "mara", since: 5, wakes: [6, 7] },
		tea: { path: "routines/tea.md", agent: "mara" },
		gone: { path: "routines/gone.md", since: 2 },
		"mara/brief": { path: "agents/mara/routines/brief.md" },
		standup: { path: "routines/standup.md" },
	};
	const after = await open(home);
	try {
		expect((await after.snapshot(Routines, context))?.routines).toEqual(expected);
	} finally {
		await after.close(context);
	}
	// the step again, on the home it left (a kill before the mark moved): nothing more changes
	await writeFile(join(home, "format"), "4 to 5\n");
	const again = await open(home);
	try {
		expect((await again.snapshot(Routines, context))?.routines).toEqual(expected);
		expect(await readFile(join(home, "format"), "utf8")).toBe(`${HOME_FORMAT}\n`);
	} finally {
		await again.close(context);
	}
});

it("reads watches stored by their place (format 5) under the ids they had, each record with its file's path", async () => {
	const home = await tempHome();
	// as format 5 stored them: the id is the file's place, and no record says a path
	const Stored = defineDoc<{ watches: { [id: string]: { agent?: string; since?: number; seen?: number } } }>({
		kind: "banda.watches",
		version: 1,
		scope: "session",
		initial: () => ({ watches: {} }),
		checkpointWhen: () => true,
	});
	const text = "---\nobject: https://github.com/o/r/pull/1\n---\nTell me.\n";
	const file = { sha: shaOf(text), text, at: 1 };
	const before = await open(home);
	await before.commit(async (tx) => {
		const { watches } = await tx.doc(Stored);
		watches["mara/pr"] = { agent: "mara", since: 5, seen: 3 };
		watches.pr = { agent: "mara" };
		watches.gone = { since: 2 };
		// a key that named no place was no watch's
		watches["a/b/c"] = {};
		const { files } = await tx.doc(Accepted);
		files["agents/mara/watches/pr.md"] = file;
		files["watches/pr.md"] = file;
		// accepted, and no record yet
		files["agents/mara/watches/issue.md"] = file;
		files["watches/standup.md"] = file;
	}, context);
	await before.close(context);
	await writeFile(join(home, "format"), "5\n");
	const expected = {
		"mara/pr": { path: "agents/mara/watches/pr.md", agent: "mara", since: 5, seen: 3 },
		pr: { path: "watches/pr.md", agent: "mara" },
		gone: { path: "watches/gone.md", since: 2 },
		"mara/issue": { path: "agents/mara/watches/issue.md" },
		standup: { path: "watches/standup.md" },
	};
	const after = await open(home);
	try {
		expect((await after.snapshot(Watches, context))?.watches).toEqual(expected);
	} finally {
		await after.close(context);
	}
	// the step again, on the home it left (a kill before the mark moved): nothing more changes
	await writeFile(join(home, "format"), "5 to 6\n");
	const again = await open(home);
	try {
		expect((await again.snapshot(Watches, context))?.watches).toEqual(expected);
		expect(await readFile(join(home, "format"), "utf8")).toBe(`${HOME_FORMAT}\n`);
	} finally {
		await again.close(context);
	}
});

it("marks the routines and watches a build before `gone` removed (format 7) removed, and no other record", async () => {
	const home = await tempHome();
	const text = "---\ndescription: Tea\nevery: 1d\n---\nTea.\n";
	const file = { sha: shaOf(text), text, at: 1 };
	// as format 7 stored them: a removal left the record as it was, once in effect (its `sha`) and nothing there now
	const records = (kind: "routines" | "watches") => ({
		// removed by the owner's own Remove: no removal time kept
		removed: { path: `${kind}/removed.md`, agent: "mara", since: 1, sha: file.sha },
		// its removal in the box allowed: when, kept by path
		allowed: { path: `${kind}/allowed.md`, agent: "mara", since: 1, sha: file.sha },
		// in effect, though a file at its path was removed once
		live: { path: `${kind}/live.md`, since: 1, sha: file.sha },
		// a file the box proposed at a removed one's path, never allowed
		proposed: { path: `${kind}/allowed.md` },
		// already marked
		marked: { path: `${kind}/marked.md`, sha: file.sha, gone: 3 },
	});
	const before = await open(home);
	await before.commit(async (tx) => {
		Object.assign((await tx.doc(Routines)).routines, records("routines"));
		Object.assign((await tx.doc(WatchesV1)).watches, records("watches"));
		const accepted = await tx.doc(Accepted);
		accepted.files["routines/live.md"] = file;
		accepted.files["watches/live.md"] = file;
		accepted.removed = {
			"routines/allowed.md": 5,
			"watches/allowed.md": 6,
			"routines/live.md": 4,
			"watches/live.md": 4,
			"routines/marked.md": 2,
		};
	}, context);
	await before.close(context);
	await writeFile(join(home, "format"), "7\n");
	const upgraded = Date.now();
	const after = await open(home);
	let routines: { [id: string]: { gone?: number } } = {};
	let watches: { [id: string]: { gone?: number } } = {};
	try {
		routines = (await after.snapshot(Routines, context))?.routines ?? {};
		watches = (await after.snapshot(Watches, context))?.watches ?? {};
	} finally {
		await after.close(context);
	}
	for (const [stored, allowed] of [
		[routines, 5],
		[watches, 6],
	] as const) {
		expect(stored.removed?.gone).toBeGreaterThanOrEqual(upgraded);
		expect(stored.allowed?.gone).toBe(allowed);
		expect(stored.marked?.gone).toBe(3);
		expect(stored.live?.gone).toBeUndefined();
		expect(stored.proposed?.gone).toBeUndefined();
	}
	// the step again, on the home it left (a kill before the mark moved): nothing more changes
	await writeFile(join(home, "format"), "7 to 8\n");
	const again = await open(home);
	try {
		expect((await again.snapshot(Routines, context))?.routines).toEqual(routines);
		expect((await again.snapshot(Watches, context))?.watches).toEqual(watches);
		expect(await readFile(join(home, "format"), "utf8")).toBe(`${HOME_FORMAT}\n`);
	} finally {
		await again.close(context);
	}
});

it("reopens routine and watch records as stored now, a removed one's `gone` among them, without a migration", async () => {
	const home = await tempHome();
	const routines = {
		// minted, in effect, an agent's
		rabcdefghjk: { path: "agents/mara/routines/tea.md", agent: "mara", since: 5, sha: "a".repeat(64) },
		// removed by the owner: its record stays, marked, for what its id still names
		rmnpqrstuvw: { path: "agents/mara/routines/tea.md", agent: "mara", since: 2, gone: 4, runs: [{ at: 3 }] },
		// one only a box file made
		rxyz2345678: { path: "routines/standup.md" },
		// ended by a run of it: held, with when, why and which run, until the owner resumes it
		rqrstuvwxyz: {
			path: "agents/mara/routines/pr.md",
			agent: "mara",
			since: 5,
			paused: "ended",
			ended: { at: 9, why: "PR 142 merged.", run: 31 },
		},
	};
	// the run its record names
	const runs = {
		31: {
			agent: "mara",
			routine: "rqrstuvwxyz",
			chat: 3,
			wake: { routine: "rqrstuvwxyz", due: 8, description: "PR 142 check" },
		},
	};
	const watches = {
		wabcdefghjk: { path: "agents/mara/watches/pr.md", agent: "mara", since: 5 },
		wmnpqrstuvw: { path: "agents/mara/watches/pr.md", agent: "mara", since: 2, gone: 4 },
		wxyz2345678: { path: "watches/issue.md" },
		// told, once, that its connection cannot read its kind
		wqrstuvwxyz: { path: "agents/mara/watches/run.md", agent: "mara", since: 5, looked: 9, next: 12, unreadable: 9 },
	};
	const before = await open(home);
	await before.commit(async (tx) => {
		Object.assign((await tx.doc(Routines)).routines, structuredClone(routines));
		Object.assign((await tx.doc(Watches)).watches, structuredClone(watches));
		Object.assign((await tx.doc(RoutineRuns)).runs, structuredClone(runs));
	}, context);
	await before.close(context);
	const after = await open(home);
	try {
		expect((await after.snapshot(Routines, context))?.routines).toEqual(routines);
		expect((await after.snapshot(RoutineRuns, context))?.runs).toEqual(runs);
		expect((await after.snapshot(Watches, context))?.watches).toEqual(watches);
	} finally {
		await after.close(context);
	}
});

it("reads watches stored as version 1 (0.2.0 and earlier) as they are, none told that it reads nothing", async () => {
	const home = await tempHome();
	const stored = {
		wabcdefghjk: {
			path: "agents/mara/watches/run.md",
			agent: "mara",
			since: 5,
			looked: 9,
			next: 12,
			// as 0.2.0 said one its connection could not read: a failure to reach it, its chat told after an hour
			failed: { at: 9, why: "GitHub is not connected for Mara", since: 5, told: 8 },
		},
		wmnpqrstuvw: { path: "watches/pr.md", agent: "mara", since: 2, seen: 3, paused: "limit" },
	};
	const before = await open(home);
	await before.commit(async (tx) => {
		(await tx.doc(WatchesV1)).watches = structuredClone(stored);
	}, context);
	await before.close(context);
	await writeFile(join(home, "format"), "10\n");
	const after = await open(home);
	try {
		expect((await after.snapshot(Watches, context))?.watches).toEqual(stored);
		expect(await readFile(join(home, "format"), "utf8")).toBe(`${HOME_FORMAT}\n`);
		// and one is told, in today's shape, beside what was stored
		await after.commit(async (tx) => {
			const record = (await tx.doc(Watches)).watches.wabcdefghjk;
			if (record !== undefined) record.unreadable = 15;
		}, context);
	} finally {
		await after.close(context);
	}
	const again = await open(home);
	try {
		expect((await again.snapshot(Watches, context))?.watches).toEqual({
			...stored,
			wabcdefghjk: { ...stored.wabcdefghjk, unreadable: 15 },
		});
	} finally {
		await again.close(context);
	}
});

/** Artifacts as every build through format 11 stored them: version 1, no `agent` on an artifact or a version. */
/** Coding sessions as every build through format 12 stored them: version 1, no report naming a blob. */
const HarnessesV1 = defineDoc<{
	accounts: { [harness: string]: JsonObject };
	sessions: { [task: string]: JsonObject };
}>({
	kind: "banda.harnesses",
	version: 1,
	scope: "session",
	initial: () => ({ accounts: {}, sessions: {} }),
	checkpointWhen: () => true,
});

it("reads coding sessions stored as version 1 (format 12 and earlier) as they are, a cut report naming no blob", async () => {
	const home = await tempHome();
	const sessions: { [task: string]: JsonObject } = {
		"7": {
			chat: 1,
			agent: "sancho",
			harness: "fake",
			folder: "~/code",
			prompt: "fix",
			state: "closed",
			at: 1,
			ended: 2,
			steps: [{ kind: "said", text: `${"x".repeat(4000)}\n… (cut)` }],
			dropped: 0,
			notes: [],
		},
	};
	const before = await open(home);
	await before.commit(async (tx) => {
		const doc = await tx.doc(HarnessesV1);
		doc.accounts = { fake: { folder: "~/code", agents: ["sancho"] } };
		doc.sessions = structuredClone(sessions);
	}, context);
	await before.close(context);
	await writeFile(join(home, "format"), "12\n");
	const after = await open(home);
	try {
		expect(await after.snapshot(Harnesses, context)).toEqual({
			accounts: { fake: { folder: "~/code", agents: ["sancho"] } },
			sessions,
		});
		expect(await readFile(join(home, "format"), "utf8")).toBe(`${HOME_FORMAT}\n`);
	} finally {
		await after.close(context);
	}
});

const ArtifactsV1 = defineDoc<{ artifacts: { [id: string]: JsonObject }; made: number }>({
	kind: "banda.artifacts",
	version: 1,
	scope: "session",
	initial: () => ({ artifacts: {}, made: 0 }),
	checkpointWhen: () => true,
});

it("reads artifacts stored as version 1 (format 11 and earlier) as they are, none saying which agent published", async () => {
	const home = await tempHome();
	const sha = "a".repeat(64);
	const stored: { [id: string]: JsonObject } = {
		"0123456789abcdef": {
			gen: 1,
			title: "Tide tables",
			path: "/workspace/tides.md",
			mimeType: "text/markdown",
			kind: "markdown",
			chat: 3,
			at: 9,
			versions: [
				{ n: 1, sha, size: 5, at: 8, by: "companion", chat: 3, call: "c1" },
				{ n: 2, sha: "b".repeat(64), size: 6, at: 9, by: "owner", said: "fixed a line", box: "written" },
			],
			published: { "3:c1": 1 },
			held: "b".repeat(64),
		},
	};
	const before = await open(home);
	await before.commit(async (tx) => {
		const doc = await tx.doc(ArtifactsV1);
		doc.artifacts = structuredClone(stored);
		doc.made = 1;
	}, context);
	await before.close(context);
	await writeFile(join(home, "format"), "11\n");
	const after = await open(home);
	try {
		expect(await after.snapshot(Artifacts, context)).toEqual({ artifacts: stored, made: 1 });
		expect(await readFile(join(home, "format"), "utf8")).toBe(`${HOME_FORMAT}\n`);
		// and one says its agent, in today's shape, beside what was stored
		await after.commit(async (tx) => {
			const artifact = (await tx.doc(Artifacts)).artifacts["0123456789abcdef"];
			if (artifact !== undefined)
				artifact.versions.push({ n: 3, sha, size: 5, at: 10, by: "companion", agent: "mara" });
		}, context);
	} finally {
		await after.close(context);
	}
	const again = await open(home);
	try {
		expect((await again.snapshot(Artifacts, context))?.artifacts["0123456789abcdef"]?.versions.at(-1)?.agent).toBe(
			"mara",
		);
	} finally {
		await again.close(context);
	}
});

it("reopens a conversation's runs' stats as stored, by the Turn that ran each, without a migration", async () => {
	const home = await tempHome();
	const runs: { [turn: string]: RunStat } = {
		// a routine's run that spoke, timed by its provider
		7: {
			agent: "mara",
			chat: 3,
			routine: "rabcdefghjk",
			model: "anthropic/claude",
			outcome: "said",
			startedAt: 1,
			endedAt: 9,
			durationMs: 8,
			requestMs: 6,
			requests: 3,
			promptFirst: 1200,
			promptLast: 4800,
			coldStart: false,
			toolCalls: 2,
			toolResultBytes: 2048,
			usage: { input: 300, output: 90, cacheRead: 6600, cacheWrite: 1200, estimatedUsd: 0.02 },
		},
		// a group member's, failed before any request reported usage
		8: {
			agent: "mara",
			chat: 3,
			group: 2,
			model: "anthropic/claude",
			outcome: "failed",
			startedAt: 10,
			endedAt: 11,
			durationMs: 1,
			requests: 1,
			promptFirst: 0,
			promptLast: 0,
			toolCalls: 0,
			toolResultBytes: 0,
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimatedUsd: 0 },
		},
	};
	const before = await open(home);
	const chat = await before.commit(async (tx) => {
		const { id } = await tx.createConversation({ ownership: { kind: "ownerless" } });
		(await tx.doc(RunStats, id)).runs = structuredClone(runs);
		return id;
	}, context);
	await before.close(context);
	const after = await open(home);
	try {
		expect((await after.snapshot(RunStats, chat, context))?.runs).toEqual(runs);
	} finally {
		await after.close(context);
	}
});

it("reads auth/providers.json as stored: credentials by account, and the labels the owner gave accounts", async () => {
	const home = await tempHome();
	const shape = {
		credentials: {
			anthropic: { type: "api_key", key: "sk-personal" },
			"anthropic@work": { type: "oauth", access: "a", refresh: "r", expires: 1 },
		},
		accounts: { anthropic: { label: "Personal" }, "anthropic@work": { label: "Work" } },
	};
	await mkdir(join(home, "auth"), { recursive: true });
	await writeFile(join(home, "auth", "providers.json"), JSON.stringify(shape));
	const credentials = new FileCredentialStore(home);
	expect(await credentials.read("anthropic@work")).toEqual(shape.credentials["anthropic@work"]);
	expect(await credentials.labels()).toEqual({ anthropic: "Personal", "anthropic@work": "Work" });
	// a file that does not fit its schema is refused, never read as no credentials
	await writeFile(join(home, "auth", "providers.json"), JSON.stringify({ credentials: { anthropic: { key: "x" } } }));
	await expect(credentials.read("anthropic")).rejects.toThrow(/schema/);
});

it("reopens connection calls as stored, by connection, account, tool and source, without a migration", async () => {
	const home = await tempHome();
	const connections = {
		x: { ana: { search: { watch: 12, chat: 3 }, post: { approved: 1 } } },
		// a connection that signs in to none, under the account ""
		cal: { "": { list_events: { card: 2 } } },
	};
	const before = await open(home);
	await before.commit(async (tx) => {
		Object.assign((await tx.doc(ConnectionCalls)).connections, structuredClone(connections));
	}, context);
	await before.close(context);
	const after = await open(home);
	try {
		expect((await after.snapshot(ConnectionCalls, context))?.connections).toEqual(connections);
	} finally {
		await after.close(context);
	}
});

it("reads tickets stored as version 1: one with no `kept` (0.1.0-alpha.11 and earlier) as kept from when it was held, one with it as it is", async () => {
	const home = await tempHome();
	const v1 = defineDoc<{ tickets: { [ticket: string]: JsonObject } }>({
		kind: "banda.tickets",
		version: 1,
		scope: "session",
		initial: () => ({ tickets: {} }),
		checkpointWhen: () => true,
	});
	const held = {
		ticket: "t1",
		chat: 7,
		at: 1_700_000_000_000,
		method: "POST",
		scheme: "https",
		host: "api.example",
		port: 443,
		path: "/send",
		headers: [["content-type", "application/json"]],
		body: "e30=",
	};
	const before = await open(home);
	await before.commit(async (tx) => {
		// alpha.9 to alpha.11 also marked a request over the limit `unasked`; nothing reads it now, and it stays
		(await tx.doc(v1)).tickets = {
			t1: held,
			t2: { ...held, ticket: "t2", unasked: true },
			// 0.1.0-alpha.12 and later keep the clock themselves, still as version 1: theirs stays as it is
			t3: { ...held, ticket: "t3", kept: held.at + 60_000 },
		};
	}, context);
	await before.close(context);

	const after = await open(home);
	try {
		// kept from when the proxy held it: the retention clock runs, so it goes once its week is over
		expect((await after.snapshot(Tickets, context))?.tickets).toEqual({
			t1: { ...held, kept: held.at },
			t2: { ...held, ticket: "t2", unasked: true, kept: held.at },
			t3: { ...held, ticket: "t3", kept: held.at + 60_000 },
		});
	} finally {
		await after.close(context);
	}
});

it("reopens the lead's greeting as stored: its turn, its tries, its provider, and the owner's word to go in without", async () => {
	const home = await tempHome();
	// the newest try's turn, on the provider the band thought with then, after one that failed; skipped by the owner
	const greeting: GreetingDoc = { turn: 12, tries: 2, provider: "openai", skipped: true };
	const before = await open(home);
	await before.commit(async (tx) => {
		Object.assign(await tx.doc(Greeting), structuredClone(greeting));
	}, context);
	await before.close(context);
	const after = await open(home);
	try {
		expect(await after.snapshot(Greeting, context)).toEqual(greeting);
	} finally {
		await after.close(context);
	}
});

it("reopens the sign-ins that stopped renewing as stored, by provider account, without a migration", async () => {
	const home = await tempHome();
	const shape = {
		providers: {
			anthropic: { since: 1_000, last: 901_000, expires: 500, check: 7 },
			"anthropic@work": { since: 2_000, last: 2_000, expires: 1_500, check: 9 },
		},
		chat: 3,
	};
	const before = await open(home);
	await before.commit(async (tx) => {
		Object.assign(await tx.doc(SignInTrouble), structuredClone(shape));
	}, context);
	await before.close(context);
	const after = await open(home);
	try {
		expect(await after.snapshot(SignInTrouble, context)).toEqual(shape);
	} finally {
		await after.close(context);
	}
});
