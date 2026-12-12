/**
 * Servers not carried over: a home 0.1.0-alpha.8 made holds two servers as that build kept them, accepted files under
 * `connections/` (Charts by its address, with an account on for Sancho and its credentials; Almanac, a command the agent
 * wrote). This build shows each as a row of its own, derived from what is stored; Forget takes the file, its accounts
 * and their credentials in one commit; Add again adds it by the address the owner confirms, under its name, and
 * replaces what the earlier version kept, so the owner signs in again; a command is never added again. Against a
 * daemon on a copy of the fixture as alpha.8 wrote it, with a fake MCP server standing in for Charts' address.
 */
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, createSession, defineDoc, type JsonObject } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActivityLog } from "../src/core/activity.ts";
import { Accepted } from "../src/core/agents.ts";
import { ADDRESS_REFUSED, Connected, withCredentials } from "../src/core/connections.ts";
import { context, openStore } from "../src/core/store.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { CapabilitiesView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { type FakeMcp, startFakeMcp } from "./fixtures/mcp-server.ts";
import { echoModels } from "./fixtures/models.ts";
import { tempHome } from "./helpers.ts";

const FIXTURE = join(import.meta.dirname, "fixtures/homes/0.1.0-alpha.8");
const SHIPPED = join(import.meta.dirname, "../shipped/connections");
const STDIO = join(import.meta.dirname, "fixtures/stdio-mcp-server.ts");
const CHARTS = "https://charts.example";
const OLD_KEY = "charts-key-from-alpha-8";

const open: { daemon?: Daemon; fake?: FakeMcp }[] = [];
afterEach(async () => {
	for (const { daemon, fake } of open.splice(0)) {
		await daemon?.close();
		await fake?.close();
	}
});

/** A copy of the alpha.8 home, Charts' credentials kept as that build kept them (`{url, key, revision}`). */
async function oldHome(): Promise<string> {
	const home = await tempHome();
	await cp(FIXTURE, home, { recursive: true });
	const dir = join(home, "auth", "connections", "charts", "ana");
	await mkdir(dir, { recursive: true, mode: 0o700 });
	await writeFile(
		join(dir, "credentials.json"),
		JSON.stringify({ url: `${CHARTS}/mcp`, key: OLD_KEY, revision: "alpha8" }),
		{ mode: 0o600 },
	);
	return home;
}

/** An accepted file added to `home`'s store as alpha.8 kept one, beside Charts'. */
async function withFile(home: string, path: string, text: string): Promise<void> {
	const AsStored = defineDoc<{ files: { [path: string]: JsonObject } }>({
		kind: "banda.accepted",
		version: 1,
		scope: "session",
		initial: () => ({ files: {} }),
		checkpointWhen: () => true,
	});
	const raw = createSession(await openNodeSqliteStorage(join(home, "durable.db")));
	try {
		await raw.commit(async (tx) => {
			const files = (await tx.doc(AsStored)).files;
			files[path] = { ...(files["connections/charts.md"] as JsonObject), text };
		}, context);
	} finally {
		await raw.close(context);
	}
}

/**
 * The daemon's way out, recorded: what it sends to Charts' address goes to `fake`, anything else is refused here and
 * never reaches the network. Every request is recorded, with an `Authorization` header or not.
 */
function routedTo(fake: FakeMcp) {
	const sent: string[] = [];
	const fetcher: typeof fetch = (input, init) => {
		const url = input instanceof Request ? input.url : String(input);
		if (!url.startsWith(`${CHARTS}/`)) return Promise.reject(new TypeError("no network in a test"));
		sent.push(url);
		return fetch(url.replace(CHARTS, fake.origin), init);
	};
	return { sent, fetcher };
}

async function serve(home: string, extra: { fetch?: typeof fetch; shipped?: string } = {}) {
	const daemon = await startDaemon({
		home,
		port: 0,
		models: echoModels().models,
		box: hostBox(home),
		log: () => {},
		...extra,
	});
	open.push({ daemon });
	const token = (await readDaemonFile(home))?.token;
	const call = async <T = CapabilitiesView>(path: string, body?: object): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		if (!response.ok) throw Object.assign(new Error(await response.text()), { status: response.status });
		return (await response.json()) as T;
	};
	return { daemon, call };
}

async function stored(home: string) {
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	try {
		return {
			files: (await store.snapshot(Accepted, context))?.files ?? {},
			connected: (await store.snapshot(Connected, context))!,
			activity: ((await store.snapshot(ActivityLog, context))?.events ?? []).map((event) => event.what),
		};
	} finally {
		await store.close(context);
	}
}

describe("a server an earlier version had, not carried over", () => {
	it("shows a row each: one by its address, one the agent's own; the command is never converted", async () => {
		const home = await oldHome();
		const { daemon, call } = await serve(home);
		expect((await call("/capabilities")).earlier).toEqual([
			{ name: "almanac", service: "Almanac" },
			{
				name: "charts",
				where: "charts.example",
				url: `${CHARTS}/mcp`,
				service: "Charts",
				signedIn: true,
				agents: ["sancho"],
			},
		]);
		// the agent's own server is only forgotten: Add again is refused, and nothing became a record
		await expect(
			call("/capabilities/earlier/almanac/again", { url: "http://127.0.0.1:9/mcp", service: "Almanac" }),
		).rejects.toMatchObject({ status: 409 });
		await daemon.close();
		open.length = 0;
		const { connected, files } = await stored(home);
		expect(connected.servers).toEqual({});
		expect(Object.keys(files).filter((path) => path.startsWith("connections/"))).toEqual(
			expect.arrayContaining(["connections/charts.md", "connections/almanac.md"]),
		);
	});

	it("is forgotten whole: its file, its accounts and their credentials, in one commit said in the activity", async () => {
		const home = await oldHome();
		const credentials = join(home, "auth", "connections", "charts");
		const { daemon, call } = await serve(home);
		// still there after the start: the store names the account
		expect(existsSync(join(credentials, "ana", "credentials.json"))).toBe(true);
		const after = await call("/capabilities/earlier/charts/forget", {});
		expect(after.earlier).toEqual([{ name: "almanac", service: "Almanac" }]);
		expect(existsSync(credentials)).toBe(false);
		// forgotten once: a second Forget is refused in the daemon's words
		await expect(call("/capabilities/earlier/charts/forget", {})).rejects.toMatchObject({ status: 404 });
		expect((await call("/capabilities/earlier/almanac/forget", {})).earlier).toBeUndefined();
		await daemon.close();
		open.length = 0;
		const { files, connected, activity } = await stored(home);
		expect(files["connections/charts.md"]).toBeUndefined();
		expect(files["connections/almanac.md"]).toBeUndefined();
		expect(connected.accounts.charts).toBeUndefined();
		expect(connected.on.sancho).toEqual({ github: ["ana"] });
		// GitHub's file, account and switch are not touched
		expect(files["connections/github.md"]).toBeDefined();
		expect(connected.accounts.github).toEqual({ ana: { id: "ana", at: 1_700_000_000_000 } });
		expect(activity).toEqual(
			expect.arrayContaining([
				"You forgot Charts, a server from an earlier version",
				"You forgot Almanac, a server from an earlier version",
			]),
		);
	});

	it("added again by the address the owner confirms, under its name, replaces the earlier sign-in", async () => {
		const fake = await startFakeMcp({ auth: "key", key: OLD_KEY });
		open.push({ fake });
		const home = await oldHome();
		const { sent, fetcher } = routedTo(fake);
		const { daemon, call } = await serve(home, { fetch: fetcher });
		// shown, with nothing sent to its address: the server hears nothing until the owner confirms the form
		const row = (await call("/capabilities")).earlier?.find((each) => each.name === "charts");
		expect(row).toMatchObject({ url: `${CHARTS}/mcp`, signedIn: true, agents: ["sancho"] });
		await call("/capabilities");
		expect(sent).toEqual([]);

		// the form, filled in and confirmed: the same name and the same address
		const added = await call<{ name: string; capabilities: CapabilitiesView }>("/capabilities/earlier/charts/again", {
			url: `${CHARTS}/mcp`,
			service: "Charts",
			auth: "auto",
		});
		expect(sent.length).toBeGreaterThan(0);
		expect(added.name).toBe("charts");
		expect(added.capabilities.earlier).toEqual([{ name: "almanac", service: "Almanac" }]);
		// the earlier sign-in is gone with its credentials: the owner gives the key again
		const charts = added.capabilities.connections.find((each) => each.name === "charts");
		expect(charts?.state).toBe("key");
		expect(charts?.accounts ?? []).toEqual([]);
		expect(existsSync(join(home, "auth", "connections", "charts"))).toBe(false);

		// the key given again, and the review's agents (the row's) switched on: one account, on for whom it was
		const keyed = await call("/capabilities/connections/charts/key", { key: OLD_KEY });
		const [account] = keyed.connections.find((each) => each.name === "charts")?.accounts ?? [];
		expect(account).toBeDefined();
		for (const agent of row?.agents ?? [])
			await call(`/capabilities/connections/charts/accounts/${account?.account}/switch`, { agent, on: true });
		const after = (await call("/capabilities")).connections.find((each) => each.name === "charts");
		expect(after?.state).toBe("connected");
		expect(after?.accounts?.map((each) => [each.account, each.agents, each.stale === true])).toEqual([
			[account?.account, ["sancho"], false],
		]);
		// no credential file of the earlier version's is left: only the new account's
		expect(await readdir(join(home, "auth", "connections", "charts"))).toEqual([account?.account]);
		// and a second Add again finds no row
		await expect(
			call("/capabilities/earlier/charts/again", { url: `${CHARTS}/mcp`, service: "Charts" }),
		).rejects.toMatchObject({ status: 404 });
		await daemon.close();
		open.length = 0;
		const { files, connected, activity } = await stored(home);
		expect(files["connections/charts.md"]).toBeUndefined();
		expect(Object.keys(connected.accounts.charts ?? {})).toEqual([account?.account]);
		// said in the activity: the earlier file it removed
		expect(activity).toContain("You removed the earlier Charts");
	});

	it("is refused if it was forgotten while its server was checked, and nothing is added", async () => {
		const fake = await startFakeMcp({ auth: "key", key: OLD_KEY });
		open.push({ fake });
		const home = await oldHome();
		const { sent, fetcher } = routedTo(fake);
		let forgetting: Promise<unknown> | undefined;
		let call: Awaited<ReturnType<typeof serve>>["call"] | undefined;
		// the first request to its address waits for a Forget the owner pressed meanwhile, from another device
		const racing: typeof fetch = async (input, init) => {
			if (sent.length === 0 && call !== undefined) {
				forgetting = call("/capabilities/earlier/charts/forget", {});
				await forgetting;
			}
			return fetcher(input, init);
		};
		const served = await serve(home, { fetch: racing });
		call = served.call;
		await expect(
			call("/capabilities/earlier/charts/again", { url: `${CHARTS}/mcp`, service: "Charts", auth: "auto" }),
		).rejects.toMatchObject({ status: 404 });
		expect(forgetting).toBeDefined();
		await served.daemon.close();
		open.length = 0;
		const { connected } = await stored(home);
		expect(connected.servers).toEqual({});
	});

	it("is not added again under a name banda now ships: only forgotten, and the row says where it is", async () => {
		const home = await oldHome();
		await withFile(home, "connections/slack.md", "---\nservice: Slack\nurl: https://slack.example/mcp\n---\n");
		const { daemon, call } = await serve(home);
		const words = "Slack now comes with banda. Connecting it removes the earlier Slack.";
		expect((await call("/capabilities")).earlier?.find((each) => each.name === "slack")).toEqual({
			name: "slack",
			where: "slack.example",
			service: "Slack",
			refused: words,
		});
		const refused = await call("/capabilities/earlier/slack/again", {
			url: "https://slack.example/mcp",
			service: "Slack",
		}).catch((error: Error & { status?: number }) => error);
		expect(refused).toMatchObject({ status: 409 });
		expect((refused as Error).message).toContain(words);
		expect((await call("/capabilities/earlier/slack/forget", {})).earlier?.map((each) => each.name)).toEqual([
			"almanac",
			"charts",
		]);
		await daemon.close();
		open.length = 0;
		expect((await stored(home)).connected.servers).toEqual({});
	});

	it("is not added again at an address typed in its form that a connection already has", async () => {
		const fake = await startFakeMcp({ auth: "none" });
		open.push({ fake });
		const home = await oldHome();
		const { call } = await serve(home);
		await call("/capabilities/mcp", { url: fake.url, service: "Graphs" });
		const refused = await call("/capabilities/earlier/charts/again", { url: fake.url, service: "Charts" }).catch(
			(error: Error & { status?: number }) => error,
		);
		expect(refused).toMatchObject({ status: 409 });
		expect((refused as Error).message).toContain("That address is already connected as Graphs.");
		expect((await call("/capabilities")).earlier?.map((each) => each.name)).toEqual(["almanac", "charts"]);
	});

	it("is not added again at an address a connection already has: the row says which, and it is only forgotten", async () => {
		const fake = await startFakeMcp({ auth: "none" });
		open.push({ fake });
		const home = await oldHome();
		const { fetcher } = routedTo(fake);
		const { call } = await serve(home, { fetch: fetcher });
		const other = await call<{ name: string }>("/capabilities/mcp", { url: `${CHARTS}/mcp`, service: "Charts" });
		expect(other.name).toBe("charts-2");
		const words = "That address is already connected as Charts.";
		const row = (await call("/capabilities")).earlier?.find((each) => each.name === "charts");
		expect(row).toMatchObject({ where: "charts.example", refused: words });
		expect(row?.url).toBeUndefined();
		await expect(
			call("/capabilities/earlier/charts/again", { url: `${CHARTS}/mcp`, service: "Charts" }),
		).rejects.toMatchObject({ status: 409 });
		expect((await call("/capabilities")).earlier?.map((each) => each.name)).toEqual(["almanac", "charts"]);
	});

	it("keeps its name from a server added another way, which takes a name of its own", async () => {
		const fake = await startFakeMcp({ auth: "none" });
		open.push({ fake });
		const home = await oldHome();
		const { call } = await serve(home);
		// the owner's own form, a service whose name is the row's: the old account is not the new server's
		const added = await call<{ name: string; capabilities: CapabilitiesView }>("/capabilities/mcp", {
			url: fake.url,
			service: "Charts",
		});
		expect(added.name).toBe("charts-2");
		expect(added.capabilities.earlier?.map((each) => each.name)).toEqual(["almanac", "charts"]);
		expect(existsSync(join(home, "auth", "connections", "charts", "ana", "credentials.json"))).toBe(true);
	});

	it("is never a connection in use, even one whose definition did not load", async () => {
		// a release without GitHub's file, or one that fails its check: the home added it, so it is in use
		const shipped = await tempHome();
		for (const file of await readdir(SHIPPED))
			if (file !== "github.json") await cp(join(SHIPPED, file), join(shipped, file));
		const home = await oldHome();
		const github = join(home, "auth", "connections", "github", "ana", "credentials.json");
		await mkdir(join(github, ".."), { recursive: true });
		await writeFile(github, "{}");
		const { call } = await serve(home, { shipped });
		expect((await call("/capabilities")).earlier?.map((each) => each.name)).toEqual(["almanac", "charts"]);
		await expect(call("/capabilities/earlier/github/forget", {})).rejects.toMatchObject({ status: 404 });
		await expect(
			call("/capabilities/earlier/github/again", { url: "https://api.githubcopilot.com/mcp/" }),
		).rejects.toMatchObject({ status: 404 });
		expect(existsSync(github)).toBe(true);
	});

	it("is never a shipped connection the owner added, nor one banda shipped as a file", async () => {
		const home = await oldHome();
		// a server of the owner's that banda came to ship under its name, then added from what banda ships
		await withFile(home, "connections/slack.md", "---\nservice: Slack\nurl: https://slack.example/mcp\n---\n");
		const { call } = await serve(home);
		expect((await call("/capabilities")).earlier?.map((each) => each.name)).toEqual(["almanac", "charts", "slack"]);
		await call("/capabilities/connections/slack/add", {});
		expect((await call("/capabilities")).earlier?.map((each) => each.name)).toEqual(["almanac", "charts"]);
		await expect(call("/capabilities/earlier/slack/forget", {})).rejects.toMatchObject({ status: 404 });
		// GitHub, removed since: its accepted file from alpha.8 stays, and it was never a server
		await call("/capabilities/connections/github/remove", {});
		expect((await call("/capabilities")).earlier?.map((each) => each.name)).toEqual(["almanac", "charts"]);
		await expect(call("/capabilities/earlier/github/forget", {})).rejects.toMatchObject({ status: 404 });
	});

	it("ends when a connection is added under its name: Slack as banda ships it starts with no sign-in of its", async () => {
		const home = await oldHome();
		// alpha.8's Slack server, signed in as Charts was: an account on for Sancho, its credentials on disk
		const credentials = join(home, "auth", "connections", "slack");
		await mkdir(join(credentials, "ana"), { recursive: true, mode: 0o700 });
		await writeFile(join(credentials, "ana", "credentials.json"), JSON.stringify({ key: "old", revision: "alpha8" }));
		const store = await openStore(home, { models: createModels(), registry: createRegistry() });
		await store.commit(async (tx) => {
			const files = (await tx.doc(Accepted)).files;
			files["connections/slack.md"] = {
				...files["connections/charts.md"]!,
				text: "---\nservice: Slack\nurl: https://slack.example/mcp\n---\n",
			};
			const connected = await tx.doc(Connected);
			connected.accounts.slack = { ana: { id: "ana", at: 1_700_000_000_000 } };
			connected.on.sancho = { ...connected.on.sancho, slack: ["ana"] };
		}, context);
		await store.close(context);
		// nothing leaves the test, and nothing is sent to the earlier server's address
		const sent: string[] = [];
		const { daemon, call } = await serve(home, {
			fetch: (input) => {
				sent.push(input instanceof Request ? input.url : String(input));
				return Promise.reject(new TypeError("no network in a test"));
			},
		});
		// the row says what connecting Slack does to it, and offers only Forget
		expect((await call("/capabilities")).earlier?.find((each) => each.name === "slack")).toEqual({
			name: "slack",
			where: "slack.example",
			service: "Slack",
			signedIn: true,
			agents: ["sancho"],
			refused: "Slack now comes with banda. Connecting it removes the earlier Slack and signs you out of it.",
		});
		// the same words for the button that adds Slack, while the add is ahead
		expect((await call("/capabilities")).shipped?.find((each) => each.name === "slack")?.ends).toBe(
			"Slack now comes with banda. Connecting it removes the earlier Slack and signs you out of it.",
		);
		const after = await call("/capabilities/connections/slack/add", {});
		expect(after.earlier?.map((each) => each.name)).toEqual(["almanac", "charts"]);
		// Slack is added with nothing of the earlier server's: no account, on for no agent, no credentials
		const slack = after.connections.find((each) => each.name === "slack");
		expect(slack).toBeDefined();
		expect(slack?.accounts ?? []).toEqual([]);
		expect(existsSync(credentials)).toBe(false);
		expect(sent.filter((url) => url.includes("slack.example"))).toEqual([]);
		await daemon.close();
		open.length = 0;
		const { files, connected, activity } = await stored(home);
		expect(files["connections/slack.md"]).toBeUndefined();
		expect(connected.added.slack).toBeDefined();
		// said in the activity: the earlier file it removed
		expect(activity).toContain("You removed the earlier Slack");
		expect(connected.accounts.slack).toBeUndefined();
		expect(connected.on.sancho).toEqual({ charts: ["ana"], github: ["ana"] });
	});

	it("adds under the name's lock: nothing of the name changes while another holds it", async () => {
		const home = await oldHome();
		await withFile(home, "connections/slack.md", "---\nservice: Slack\nurl: https://slack.example/mcp\n---\n");
		const { call } = await serve(home, { fetch: () => Promise.reject(new TypeError("no network in a test")) });
		// a sign-in's writer holds Slack's credentials: the add waits for it, its commit included
		let release = () => {};
		const held = withCredentials(home, "slack", () => new Promise<void>((resolve) => (release = resolve)));
		const adding = call("/capabilities/connections/slack/add", {});
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect((await call("/capabilities")).earlier?.map((each) => each.name)).toContain("slack");
		release();
		await held;
		expect((await adding).earlier?.map((each) => each.name)).toEqual(["almanac", "charts"]);
	});

	it("deletes no credentials on an add that is refused", async () => {
		const home = await oldHome();
		const github = join(home, "auth", "connections", "github", "ana", "credentials.json");
		await mkdir(join(github, ".."), { recursive: true });
		await writeFile(github, "{}");
		const { call } = await serve(home, { fetch: () => Promise.reject(new TypeError("no network in a test")) });
		// GitHub is added in this home, signed in as ana: adding it again is refused, and its sign-in is as it was
		await expect(call("/capabilities/connections/github/add", {})).rejects.toMatchObject({ status: 409 });
		expect(existsSync(github)).toBe(true);
	});

	/**
	 * A home where the owner added a server of their own called Slack while banda shipped none, signed in and on for
	 * Sancho; then a banda that ships Slack opens it: the record is under a name the definition now stands in front of.
	 */
	async function namedBeforeShipped(fake: FakeMcp, after?: (local: typeof fetch) => typeof fetch) {
		const without = await tempHome();
		for (const file of await readdir(SHIPPED))
			if (file !== "slack.json") await cp(join(SHIPPED, file), join(without, file));
		const home = await oldHome();
		const local: typeof fetch = (input, init) =>
			(input instanceof Request ? input.url : String(input)).startsWith(fake.origin)
				? fetch(input, init)
				: Promise.reject(new TypeError("no network in a test"));
		const before = await serve(home, { shipped: without, fetch: local });
		const added = await before.call<{ name: string }>("/capabilities/mcp", { url: fake.url, service: "Slack" });
		expect(added.name).toBe("slack");
		const keyed = await before.call("/capabilities/connections/slack/key", { key: OLD_KEY });
		const [account] = keyed.connections.find((each) => each.name === "slack")?.accounts ?? [];
		await before.call(`/capabilities/connections/slack/accounts/${account?.account}/switch`, {
			agent: "sancho",
			on: true,
		});
		await before.daemon.close();
		open.length = 0;
		expect(existsSync(join(home, "auth", "connections", "slack"))).toBe(true);
		return { home, ...(await serve(home, { fetch: after?.(local) ?? local })) };
	}

	/** What is left under the name Slack: one connection, the one banda ships, with nothing of the owner's server. */
	async function onlyShippedSlack(home: string, daemon: Daemon) {
		await daemon.close();
		open.length = 0;
		const { connected } = await stored(home);
		expect(connected.servers.slack).toBeUndefined();
		expect(connected.added.slack).toBeDefined();
		expect(connected.accounts.slack).toBeUndefined();
		expect(connected.on.sancho?.slack).toBeUndefined();
		expect(existsSync(join(home, "auth", "connections", "slack"))).toBe(false);
	}

	it("ends a server of the owner's under a name banda came to ship, when that one is connected", async () => {
		const fake = await startFakeMcp({ auth: "key", key: OLD_KEY });
		open.push({ fake });
		const { home, daemon, call } = await namedBeforeShipped(fake);
		// the view says what connecting Slack ends, for the button that adds it; nothing for a name that holds nothing
		const ends = (view: CapabilitiesView, name: string) => view.shipped?.find((each) => each.name === name)?.ends;
		const before = await call("/capabilities");
		expect(ends(before, "slack")).toBe(
			"Slack now comes with banda. Connecting it removes the Slack you added and signs you out of it.",
		);
		expect(before.shipped?.filter((each) => each.ends !== undefined).map((each) => each.name)).toEqual(["slack"]);
		const after = await call("/capabilities/connections/slack/add", {});
		expect(ends(after, "slack")).toBeUndefined();
		const slack = after.connections.filter((each) => each.name === "slack");
		expect(slack.map((each) => [each.accepted?.connection?.url, each.accounts ?? []])).toEqual([
			["https://slack.com/api", []],
		]);
		await onlyShippedSlack(home, daemon);
	});

	it("removes a server of the owner's under a name banda came to ship, and that one connects after", async () => {
		const fake = await startFakeMcp({ auth: "key", key: OLD_KEY });
		open.push({ fake });
		const { home, daemon, call } = await namedBeforeShipped(fake);
		const removed = await call("/capabilities/connections/slack/remove", {});
		expect(removed.connections.some((each) => each.name === "slack")).toBe(false);
		expect(existsSync(join(home, "auth", "connections", "slack"))).toBe(false);
		await call("/capabilities/connections/slack/add", {});
		await onlyShippedSlack(home, daemon);
	});

	it("shows the owner's server banda's name stands in front of as earlier, until it is forgotten", async () => {
		const fake = await startFakeMcp({ auth: "key", key: OLD_KEY });
		open.push({ fake });
		const { home, call } = await namedBeforeShipped(fake);
		const view = await call("/capabilities");
		expect(view.earlier?.find((each) => each.name === "slack")).toEqual({
			name: "slack",
			where: new URL(fake.url).host,
			url: fake.url,
			service: "Slack",
			signedIn: true,
			agents: ["sancho"],
			behind: "Slack",
		});
		const forgotten = await call("/capabilities/earlier/slack/forget", {});
		expect(forgotten.earlier?.some((each) => each.name === "slack")).toBe(false);
		expect(forgotten.shipped?.find((each) => each.name === "slack")?.ends).toBeUndefined();
		expect(existsSync(join(home, "auth", "connections", "slack"))).toBe(false);
		const { connected, activity } = await stored(home);
		expect(Object.keys(connected.servers)).toEqual([]);
		// said in the activity as the server the owner added, by its own name
		expect(activity.at(-1)).toBe("You forgot Slack, a server you added");
	});

	it("adds the owner's server again under a name of its own, and its record and key go", async () => {
		const fake = await startFakeMcp({ auth: "key", key: OLD_KEY });
		open.push({ fake });
		const { home, call } = await namedBeforeShipped(fake);
		const added = await call<{ name: string; capabilities: CapabilitiesView }>("/capabilities/earlier/slack/again", {
			url: fake.url,
			service: "Slack",
		});
		expect(added.name).toBe("slack-2");
		expect(added.capabilities.earlier?.some((each) => each.name === "slack")).toBe(false);
		expect(existsSync(join(home, "auth", "connections", "slack"))).toBe(false);
		const { connected, activity } = await stored(home);
		expect(Object.keys(connected.servers)).toEqual(["slack-2"]);
		expect(connected.accounts.slack).toBeUndefined();
		expect(connected.on.sancho?.slack).toBeUndefined();
		// said in the activity: the add, and the record it ended
		expect(activity.slice(-2)).toEqual(["You added Slack", "You removed the earlier Slack"]);
	});

	it("refuses Add again of the owner's server forgotten while it was checked, and deletes nothing of its name", async () => {
		const fake = await startFakeMcp({ auth: "key", key: OLD_KEY });
		open.push({ fake });
		let call: Awaited<ReturnType<typeof serve>>["call"] | undefined;
		let home = "";
		const kept = () => join(home, "auth", "connections", "slack", "since", "credentials.json");
		// the first request to its address waits for the owner forgetting it from another device, and a sign-in under
		// its name landing since (Slack as banda ships it)
		let raced = false;
		const racing =
			(local: typeof fetch): typeof fetch =>
			async (input, init) => {
				if (!raced && call !== undefined) {
					raced = true;
					await call("/capabilities/earlier/slack/forget", {});
					await withCredentials(home, "slack", (locked) =>
						locked.keep("since", { url: "https://slack.com/api", key: "since-key" }),
					);
				}
				return local(input, init);
			};
		const served = await namedBeforeShipped(fake, racing);
		({ home, call } = served);
		await expect(call("/capabilities/earlier/slack/again", { url: fake.url, service: "Slack" })).rejects.toMatchObject({
			status: 404,
		});
		expect(raced).toBe(true);
		expect(existsSync(kept())).toBe(true);
		await served.daemon.close();
		open.length = 0;
		expect((await stored(home)).connected.servers).toEqual({});
	});

	it("stops the owner's server run by its command, under a name banda came to ship, when that one is added", async () => {
		const without = await tempHome();
		for (const file of await readdir(SHIPPED))
			if (file !== "slack.json") await cp(join(SHIPPED, file), join(without, file));
		const home = await oldHome();
		const before = await serve(home, { shipped: without });
		const added = await before.call<{ name: string }>("/capabilities/mcp", {
			mcpServers: { slack: { command: process.execPath, args: [STDIO], env: { TOKEN: "local-token-1234" } } },
		});
		expect(added.name).toBe("slack");
		await before.daemon.close();
		open.length = 0;
		const env = join(home, "auth", "servers", "slack", "env.json");
		expect(existsSync(env)).toBe(true);
		const { call } = await serve(home, { fetch: () => Promise.reject(new TypeError("no network in a test")) });
		expect((await call("/capabilities")).earlier?.find((each) => each.name === "slack")).toMatchObject({
			refused: "To use it again, forget it, then add its command as a new server.",
			behind: "Slack",
		});
		await call("/capabilities/connections/slack/add", {});
		expect(existsSync(env)).toBe(false);
	});

	it("refuses the same command again while its record is behind a shipped name; forgotten, its values go", async () => {
		const without = await tempHome();
		for (const file of await readdir(SHIPPED))
			if (file !== "slack.json") await cp(join(SHIPPED, file), join(without, file));
		const home = await oldHome();
		const command = {
			mcpServers: { slack: { command: process.execPath, args: [STDIO], env: { TOKEN: "local-token-1234" } } },
		};
		const before = await serve(home, { shipped: without });
		expect((await before.call<{ name: string }>("/capabilities/mcp", command)).name).toBe("slack");
		await before.daemon.close();
		open.length = 0;
		const env = join(home, "auth", "servers", "slack", "env.json");
		const { call } = await serve(home, { fetch: () => Promise.reject(new TypeError("no network in a test")) });
		// the record is no connection: the add is refused in the row's own words, and nothing changes
		await expect(call("/capabilities/mcp", command)).rejects.toMatchObject({
			status: 409,
			message: expect.stringContaining("To use it again, forget it, then add its command as a new server."),
		});
		expect(existsSync(env)).toBe(true);
		// forgotten, its environment's values go with it; then the command is a new server under a name of its own
		await call("/capabilities/earlier/slack/forget", {});
		expect(existsSync(env)).toBe(false);
		expect((await call<{ name: string }>("/capabilities/mcp", command)).name).toBe("slack-2");
	});

	it("reads what the view shows in one commit beside the view's own: no commit of its own per read", async () => {
		const { call } = await serve(await oldHome());
		await call("/capabilities");
		// every session's commits, the daemon's included; the fewest of a few reads, so a commit something else made
		// meanwhile does not count
		const storage = await openNodeSqliteStorage(join(await tempHome(), "count.db"));
		const counting = vi.spyOn(Object.getPrototypeOf(createSession(storage)), "commit");
		const counts: number[] = [];
		for (let read = 0; read < 5; read++) {
			counting.mockClear();
			await call("/capabilities");
			counts.push(counting.mock.calls.length);
		}
		counting.mockRestore();
		expect(Math.min(...counts)).toBe(2);
	});

	it("names a server after a connection the home added whose definition does not load, apart from it", async () => {
		const fake = await startFakeMcp({ auth: "none" });
		open.push({ fake });
		const shipped = await tempHome();
		for (const file of await readdir(SHIPPED))
			if (file !== "github.json") await cp(join(SHIPPED, file), join(shipped, file));
		const { call } = await serve(await oldHome(), { shipped });
		// GitHub's switch, account and agents stay under its name: the owner's own "GitHub" takes another
		const added = await call<{ name: string }>("/capabilities/mcp", { url: fake.url, service: "GitHub" });
		expect(added.name).toBe("github-2");
	});

	it("shows the host an address reaches, and refuses one the add form refuses, in its words", async () => {
		const home = await oldHome();
		await withFile(
			home,
			"connections/sneaky.md",
			"---\nservice: Sneaky\nurl: https://charts.example.com:443@evil.example/mcp\n---\n",
		);
		// under a name banda now ships, whatever the file held (here a command), the row says what connecting that does
		await withFile(home, "connections/brave.md", "---\nservice: Brave\ncommand: node brave.js\n---\n");
		const { call } = await serve(home);
		expect((await call("/capabilities")).earlier?.find((each) => each.name === "brave")).toEqual({
			name: "brave",
			service: "Brave",
			refused: "Brave Search now comes with banda. Connecting it removes the earlier Brave.",
		});
		expect((await call("/capabilities")).earlier?.find((each) => each.name === "sneaky")).toEqual({
			name: "sneaky",
			service: "Sneaky",
			where: "evil.example",
			refused: ADDRESS_REFUSED,
		});
		const refused = await call("/capabilities/earlier/sneaky/again", {
			url: "https://charts.example.com:443@evil.example/mcp",
		}).catch((error: Error & { status?: number }) => error);
		expect(refused).toMatchObject({ status: 409 });
		expect((refused as Error).message).toContain(ADDRESS_REFUSED);
		// the add form refuses it the same way
		await expect(call("/capabilities/mcp", { url: "https://charts.example.com:443@evil.example/mcp" })).rejects.toThrow(
			ADDRESS_REFUSED,
		);
	});
});
