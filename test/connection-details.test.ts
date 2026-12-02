/**
 * A connection's details, through the calls the app's page makes: the owner's tool settings, an agent switched on, a
 * tool the server adds waiting until the owner says, and Remove taking it whole; signing out of one of two accounts
 * keeping the other, and changing an account's access signing in to that account; and an expired sign-in with nothing
 * to renew it said as such, never refreshed on its own, its tokens never in what the app reads. No browser.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { CapabilitiesView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { tempHome } from "./helpers.ts";

async function daemonFor(shipped?: { readonly name: string; readonly definition: object }) {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const models = createModels();
	const faux = fauxProvider();
	models.setProvider(faux.provider);
	faux.setResponses(
		Array.from({ length: 20 }, () => () => fauxAssistantMessage([fauxToolCall("message_user", { text: "Ready." })])),
	);
	let folder: string | undefined;
	if (shipped !== undefined) {
		folder = join(home, "shipped");
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, `${shipped.name}.json`), JSON.stringify(shipped.definition));
	}
	const daemon = await startDaemon({
		home,
		port: 0,
		models,
		box: hostBox(home),
		...(folder === undefined ? {} : { shipped: folder }),
		log: () => {},
	});
	const base = `http://127.0.0.1:${daemon.port}`;
	const token = (await readDaemonFile(home))?.token as string;
	const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
	const raw = (path: string, body?: object) =>
		fetch(`${base}/api${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers,
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
	const call = async <T = CapabilitiesView>(path: string, body?: object): Promise<T> => {
		const response = await raw(path, body);
		if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	const view = async (name: string) => (await call("/capabilities")).connections.find((each) => each.name === name);
	return { daemon, raw, call, view };
}

/** A sign-in started, consented to and come back: the OAuth round trip the service's page makes. */
async function consent(url: string) {
	const page = await fetch(url, { redirect: "manual" });
	await fetch(page.headers.get("location") ?? "", { redirect: "manual" });
}

it("the owner checks and changes a connection's tools and agents, and Remove takes it whole", async () => {
	const fake = await startFakeMcp();
	const { daemon, call, view } = await daemonFor();
	try {
		const { name } = await call<{ name: string }>("/capabilities/mcp", { url: fake.url, service: "Cal" });
		const version = async () => (await view(name))?.accepted?.version ?? "";
		const tool = async (title: string) => (await view(name))?.tools.find((each) => each.title === title);
		expect((await tool("list_events"))?.classed).toMatchObject({ kind: "read", from: "server" });
		// Allow on what the server only proposed: a read now, and the owner's
		await call(`/capabilities/connections/${name}/tools`, {
			settings: { list_events: "allow" },
			version: await version(),
		});
		expect(await tool("list_events")).toMatchObject({ classed: { kind: "read", from: "you" }, setting: "allow" });
		await call(`/capabilities/connections/${name}/tools`, {
			settings: { list_events: "ask" },
			version: await version(),
		});
		expect((await tool("list_events"))?.setting).toBe("ask");
		await call(`/capabilities/connections/${name}/tools`, {
			settings: { create_event: "always" },
			version: await version(),
		});
		expect((await tool("create_event"))?.setting).toBe("always");
		await call(`/capabilities/connections/${name}/public`, { agent: "sancho", on: true, version: await version() });
		expect((await view(name))?.agents).toEqual(["sancho"]);
		// a tool the server adds later waits, and is not the owner's off until they say so
		fake.tools = [...fake.tools, { name: "archive_events", description: "New.", inputSchema: { type: "object" } }];
		await call(`/capabilities/connections/${name}/refresh`, {});
		expect((await tool("archive_events"))?.waiting).toBeDefined();
		await call(`/capabilities/connections/${name}/tools`, {
			settings: { archive_events: "off" },
			version: await version(),
		});
		expect((await tool("archive_events"))?.waiting).toBeUndefined();
		await call(`/capabilities/connections/${name}/remove`, {});
		expect(await view(name)).toBeUndefined();
	} finally {
		await daemon.close();
		await fake.close();
	}
}, 60_000);

it("signing out of one of two accounts keeps the other, and changing access signs in to the account chosen", async () => {
	const fake = await startFakeMcp({ auth: "oauth", scopes: ["calendar", "repo"] });
	const { daemon, call, view } = await daemonFor({
		name: "cal",
		definition: {
			service: "Cal",
			about: "Your days",
			url: fake.url,
			auth: "oauth",
			scopes: ["calendar"],
			account: "get_me.login",
			reads: ["list_events"],
			needs: { create_event: ["repo"] },
			access: {
				choices: [
					{ label: "See your days", scopes: ["calendar"] },
					{ label: "Change them", scopes: ["repo"] },
				],
				note: "Sign in again to change this.",
			},
		},
	});
	const accounts = async () => (await view("cal"))?.accounts?.map((each) => each.account);
	try {
		await call("/capabilities/connections/cal/add", {});
		for (const login of ["ana", "bob"]) {
			fake.user = login;
			await consent(
				(await call<{ url: string }>("/capabilities/connections/cal/signin", { scopes: ["calendar"] })).url,
			);
		}
		expect(await accounts()).toEqual(["ana", "bob"]);
		// each action names the row's own account, as the app's row does: never an id the test assumes
		const rows = (await view("cal"))?.accounts ?? [];
		const [kept, left] = rows;
		assert.ok(kept !== undefined && left !== undefined);
		await call(`/capabilities/connections/cal/accounts/${encodeURIComponent(left.account)}/signout`, {});
		expect(await accounts()).toEqual(["ana"]);
		// Change access on the row kept: the body its dialog sends (`signInBody` in web/src/lib/connect.ts, whose property
		// holds that it names the row's own account), a sign-in for that account alone
		const asked = fake.scopesAsked.length;
		fake.user = kept.account;
		await consent(
			(
				await call<{ url: string }>("/capabilities/connections/cal/signin", {
					scopes: ["calendar", "repo"],
					account: kept.account,
				})
			).url,
		);
		expect(fake.scopesAsked.length).toBe(asked + 1);
		expect(fake.scopesAsked.at(-1)?.split(" ").sort()).toEqual(["calendar", "repo"]);
		expect(await accounts()).toEqual(["ana"]);
		expect((await view("cal"))?.accounts?.[0]?.scopes?.slice().sort()).toEqual(["calendar", "repo"]);
	} finally {
		await daemon.close();
		await fake.close();
	}
}, 60_000);

it("a sign-in that ran out with nothing to renew it is said expired, never refreshed on its own, its tokens never shown", async () => {
	// a server whose access tokens last no time and that gives no refresh token, whatever is asked
	const fake = await startFakeMcp({ auth: "oauth", refreshes: "never", expiresIn: 0 });
	const { daemon, raw, call, view } = await daemonFor({
		name: "cal",
		definition: {
			service: "Cal",
			about: "Your days",
			url: fake.url,
			auth: "oauth",
			account: "get_me.login",
			reads: ["list_events"],
		},
	});
	try {
		await call("/capabilities/connections/cal/add", {});
		fake.user = "ana";
		await consent((await call<{ url: string }>("/capabilities/connections/cal/signin", {})).url);
		expect((await view("cal"))?.accounts?.find((each) => each.account === "ana")?.expired).toBe(true);
		const shown = await (await raw("/capabilities")).text();
		expect(fake.tokens.size).toBeGreaterThan(0);
		for (const issued of fake.tokens) expect(shown).not.toContain(issued);
		// banda signs in again only when the owner asks: nothing was tried on its own
		expect(fake.scopesAsked).toHaveLength(1);
		expect(fake.refreshed).toHaveLength(0);
	} finally {
		await daemon.close();
		await fake.close();
	}
}, 60_000);
