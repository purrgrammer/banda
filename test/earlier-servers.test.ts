/**
 * Servers not carried over: a home 0.1.0-alpha.8 made holds two servers as that build kept them, accepted files under
 * `connections/` (Charts by its address, with an account and its credentials; Almanac, a command the agent wrote).
 * This build shows each as a row of its own, derived from what is stored; Forget takes the file, its accounts and their
 * credentials in one commit; Add again adds it by the address the owner confirms, under its name, and the row goes; a
 * command is never added again. Against a daemon on a copy of the fixture, with a fake MCP server on loopback.
 */
import { existsSync } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, createSession, defineDoc, type JsonObject } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { afterEach, describe, expect, it } from "vitest";
import { ActivityLog } from "../src/core/activity.ts";
import { Accepted } from "../src/core/agents.ts";
import { Connected } from "../src/core/connections.ts";
import { context, openStore } from "../src/core/store.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { CapabilitiesView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { type FakeMcp, startFakeMcp } from "./fixtures/mcp-server.ts";
import { echoModels } from "./fixtures/models.ts";
import { tempHome } from "./helpers.ts";

const FIXTURE = join(import.meta.dirname, "fixtures/homes/0.1.0-alpha.8");
const OLD_KEY = "charts-key-from-alpha-8";

const open: { daemon?: Daemon; fake?: FakeMcp }[] = [];
afterEach(async () => {
	for (const { daemon, fake } of open.splice(0)) {
		await daemon?.close();
		await fake?.close();
	}
});

/**
 * A copy of the alpha.8 home, Charts' credentials kept as that build kept them (`{url, key, revision}`, no generation);
 * `url` moves Charts' address, and gives its account the generation an alpha.8 sign-in stored, both edited as stored.
 */
async function oldHome(url?: string): Promise<string> {
	const home = await tempHome();
	await cp(FIXTURE, home, { recursive: true });
	if (url !== undefined) {
		// the same home with Charts at the fake's address: its accepted file edited as stored, as alpha.8 kept it
		const AsStored = defineDoc<{ files: { [path: string]: JsonObject } }>({
			kind: "banda.accepted",
			version: 1,
			scope: "session",
			initial: () => ({ files: {} }),
			checkpointWhen: () => true,
		});
		// Connected as alpha.8 stored it: version 2, an account's generation given by its sign-in
		const ConnectedAsStored = defineDoc<{ accounts: { [name: string]: { [account: string]: JsonObject } } }>({
			kind: "banda.connections",
			version: 2,
			scope: "session",
			initial: () => ({ accounts: {} }),
			checkpointWhen: () => true,
		});
		const raw = createSession(await openNodeSqliteStorage(join(home, "durable.db")));
		try {
			await raw.commit(async (tx) => {
				const file = (await tx.doc(AsStored)).files["connections/charts.md"] as { text: string };
				file.text = file.text.replace("https://charts.example/mcp", url);
				const account = (await tx.doc(ConnectedAsStored)).accounts.charts?.ana;
				if (account === undefined) throw new Error("the fixture has no Charts account");
				account.generation = "generation-from-alpha-8";
			}, context);
		} finally {
			await raw.close(context);
		}
	}
	const dir = join(home, "auth", "connections", "charts", "ana");
	await mkdir(dir, { recursive: true, mode: 0o700 });
	await writeFile(
		join(dir, "credentials.json"),
		JSON.stringify({ url: url ?? "https://charts.example/mcp", key: OLD_KEY, revision: "alpha8" }),
		{ mode: 0o600 },
	);
	return home;
}

async function serve(home: string) {
	const daemon = await startDaemon({ home, port: 0, models: echoModels().models, box: hostBox(home), log: () => {} });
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
			{ name: "charts", url: "https://charts.example/mcp", service: "Charts" },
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
		expect(existsSync(join(credentials, "ana", "credentials.json"))).toBe(true);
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
				"You forgot charts, a server from an earlier version",
				"You forgot almanac, a server from an earlier version",
			]),
		);
	});

	it("added again by the address the owner confirms, under its name: the row goes, its account kept to sign in again", async () => {
		const fake = await startFakeMcp({ auth: "key", key: OLD_KEY });
		open.push({ fake });
		const home = await oldHome(fake.url);
		const { call } = await serve(home);
		// shown, with nothing sent anywhere: the server hears nothing until the owner confirms the form
		expect((await call("/capabilities")).earlier).toContainEqual({ name: "charts", url: fake.url, service: "Charts" });
		expect(fake.authorizations).toEqual([]);
		expect((await call("/capabilities")).connections.some((each) => each.name === "charts")).toBe(false);

		// the form, filled in and confirmed: the same name and the same address
		const added = await call<{ name: string; capabilities: CapabilitiesView }>("/capabilities/earlier/charts/again", {
			url: fake.url,
			service: "Charts",
			auth: "auto",
		});
		expect(added.name).toBe("charts");
		expect(added.capabilities.earlier).toEqual([{ name: "almanac", service: "Almanac" }]);
		// the spike, measured: the account alpha.8 signed in and its switch for the lead are kept, but not the sign-in.
		// Credentials are bound to the URL, which is the same; what refuses them is the generation today's calls check on
		// both sides (an alpha.8 sign-in stored it on the account, never in credentials.json), so the account reads
		// "sign in again" and the old key is never sent
		const charts = added.capabilities.connections.find((each) => each.name === "charts");
		expect(charts?.accounts).toEqual([expect.objectContaining({ account: "ana", agents: ["sancho"], stale: true })]);
		expect(fake.authorizations).toEqual([]);
		// the owner gives the key again: it connects, as an account of its own, switched on for nobody yet
		const keyed = await call("/capabilities/connections/charts/key", { key: OLD_KEY });
		const again = keyed.connections.find((each) => each.name === "charts");
		expect(again?.state).toBe("connected");
		expect(again?.accounts?.map((each) => [each.account, each.agents, each.stale === true])).toEqual([
			["account-1", [], false],
			["ana", ["sancho"], true],
		]);
		// and a second Add again finds no row
		await expect(
			call("/capabilities/earlier/charts/again", { url: fake.url, service: "Charts" }),
		).rejects.toMatchObject({ status: 404 });
	});

	it("goes when a server of its name is added another way", async () => {
		const fake = await startFakeMcp({ auth: "none" });
		open.push({ fake });
		const home = await oldHome();
		const { call } = await serve(home);
		// the owner's own form, a service whose name is the row's: the connection is named charts
		const added = await call<{ name: string; capabilities: CapabilitiesView }>("/capabilities/mcp", {
			url: fake.url,
			service: "Charts",
		});
		expect(added.name).toBe("charts");
		expect(added.capabilities.earlier).toEqual([{ name: "almanac", service: "Almanac" }]);
	});
});
