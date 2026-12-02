/**
 * The owner sets up an OAuth MCP server through the calls the app's setup makes, against a throwaway daemon and a
 * local OAuth/MCP service: its tools are writes and no agent has it until the owner says so; Save access grants
 * exactly the agents and the tools chosen; a restart keeps only what was granted; and signing out of one of two
 * accounts keeps the other. No browser: the setup's screens are a render of these answers.
 */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { CapabilitiesView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { tempHome } from "./helpers.ts";

it("the owner connects an OAuth MCP server and controls access, kept across a restart and a sign-out", async () => {
	const home = await tempHome();
	const fake = await startFakeMcp({ auth: "oauth", issuerParameter: true });
	fake.instructions = "Ernesto test introduction. Use fs_read to read files.";
	fake.tools = [
		{
			name: "fs_read",
			description: "Read a file",
			inputSchema: { type: "object", properties: { uri: { type: "string" } }, required: ["uri"] },
			readOnlyHint: true,
		},
		{
			name: "execute",
			description: "Run a route, which may write",
			inputSchema: { type: "object", properties: { uri: { type: "string" } }, required: ["uri"] },
		},
	];
	fake.onCall = async () => ({ text: "A disposable MCP response" });
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const models = createModels();
	const faux = fauxProvider();
	models.setProvider(faux.provider);
	faux.setResponses(
		Array.from({ length: 100 }, () => () => fauxAssistantMessage([fauxToolCall("message_user", { text: "Ready." })])),
	);
	let daemon: Daemon = await startDaemon({ home, port: 0, models, box: hostBox(home), log: () => {} });
	const token = (await readDaemonFile(home))?.token;
	const call = async <T = CapabilitiesView>(path: string, body?: object): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	const named = async (name: string) => (await call("/capabilities")).connections.find((each) => each.name === name);
	const signIn = async (name: string) => {
		const started = await call<{ url: string }>(`/capabilities/connections/${name}/signin`, {});
		const consent = await fetch(started.url, { redirect: "manual" });
		const callback = consent.headers.get("location");
		if (callback === null) throw new Error("the consent page did not send the browser back");
		expect((await fetch(callback, { redirect: "manual" })).status).toBe(302);
	};
	const account = (id: string) => encodeURIComponent(id);
	try {
		// Check server: the address added, by the form's body; one record, signed in to by nobody yet
		const added = await call<{ name: string; capabilities: CapabilitiesView }>("/capabilities/mcp", {
			url: fake.url,
			service: "Ernesto test",
			auth: "auto",
		});
		const name = added.name;
		expect(name).toBe("ernesto-test");
		expect(added.capabilities.connections.filter((each) => each.name === name)).toHaveLength(1);

		// Continue to sign in: an account, for no agent, every tool a write until the owner says otherwise
		await signIn(name);
		const connection = await named(name);
		if (connection?.accepted === undefined) throw new Error("the connection is not in effect");
		expect(connection.accounts).toEqual([expect.objectContaining({ id: "account 1", agents: [] })]);
		expect(connection.tools.every((tool) => tool.kind === "write")).toBe(true);
		expect(fake.calls).toEqual([]);

		// Save access: the account's name, fs_read allowed, Sancho switched on, in that order
		await call(`/capabilities/connections/${name}/accounts/${account("account-1")}/label`, { label: "Work" });
		await call(`/capabilities/connections/${name}/tools`, {
			settings: { fs_read: "allow" },
			version: connection.accepted.version,
		});
		const version = (await named(name))?.accepted?.version;
		await call(`/capabilities/connections/${name}/accounts/${account("account-1")}/switch`, {
			agent: "sancho",
			on: true,
			version,
		});
		let connected = await named(name);
		expect(connected?.accounts?.[0]?.agents).toEqual(["sancho"]);
		expect(connected?.accounts?.[0]).toMatchObject({ id: "account 1", label: "Work" });
		expect(connected?.tools.find((tool) => tool.title === "fs_read")?.kind).toBe("read");
		expect(connected?.tools.find((tool) => tool.title === "execute")?.kind).toBe("write");
		expect(fake.calls).toEqual([]);

		// a restart on the same home keeps only the access the owner granted
		const port = daemon.port;
		await daemon.close();
		daemon = await startDaemon({ home, port, models, box: hostBox(home), log: () => {} });
		connected = await named(name);
		expect(connected?.accounts?.map((each) => [each.account, each.label, each.agents])).toEqual([
			["account-1", "Work", ["sancho"]],
		]);
		expect(connected?.tools.find((tool) => tool.title === "fs_read")?.kind).toBe("read");
		expect(connected?.tools.find((tool) => tool.title === "execute")?.kind).toBe("write");
		// each action names the row's own account, as the app's row does: never an id the test assumes
		const work = connected?.accounts?.find((each) => each.label === "Work");
		assert.ok(work);
		await call(`/capabilities/connections/${name}/accounts/${account(work.account)}/switch`, {
			agent: "sancho",
			on: false,
			version: connected?.accepted?.version,
		});
		expect((await named(name))?.accounts?.[0]?.agents).toEqual([]);

		// another sign-in is a new account, named apart, granted to nobody
		await signIn(name);
		const second = (await named(name))?.accounts?.find((each) => each.account !== work.account);
		assert.ok(second);
		await call(`/capabilities/connections/${name}/accounts/${account(second.account)}/label`, { label: "Home" });
		connected = await named(name);
		expect(connected?.accounts?.map((each) => [each.account, each.label, each.agents])).toEqual([
			["account-1", "Work", []],
			["account-2", "Home", []],
		]);
		await call(`/capabilities/connections/${name}/accounts/${account(second.account)}/switch`, {
			agent: "sancho",
			on: true,
			version: connected?.accepted?.version,
		});

		// signing out of one of two keeps the other, and what it was granted
		await call(`/capabilities/connections/${name}/accounts/${account(work.account)}/signout`, {});
		expect((await named(name))?.accounts?.map((each) => [each.label, each.agents])).toEqual([["Home", ["sancho"]]]);
		await call(`/capabilities/connections/${name}/accounts/${account(second.account)}/signout`, {});
		expect((await named(name))?.accounts).toEqual([]);
		expect(fake.calls).toEqual([]);
	} finally {
		await daemon.close();
		await fake.close();
	}
}, 60_000);
