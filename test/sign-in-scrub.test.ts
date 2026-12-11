/**
 * A sign-in whose request fails in words that repeat what it sent (a device code, an authorization code, a client
 * secret, a token not kept yet): banda's log and the owner are told the failure without any of it.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import { LEAD } from "../src/core/agents.ts";
import { CLIENTS } from "../src/core/oauth.ts";
import { context } from "../src/core/store.ts";
import { connectionDefinition, define, openConnected } from "./fixtures/connected.ts";
import { closeAll, fakes, open } from "./fixtures/connections-world.ts";
import { fakeCalendar } from "./fixtures/google-calendar.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { tempHome, until } from "./helpers.ts";

afterEach(closeAll);

const google = CLIENTS.google.client();
const secret = google.secret as string;

/** `fetch`, but a request to `path` fails with words that repeat the form it sent. */
const failingAt =
	(path: string): typeof fetch =>
	async (input, init) => {
		const url = new URL(String(input instanceof Request ? input.url : input));
		if (url.pathname === path) throw new Error(`${path} refused ${String(init?.body)}`);
		return fetch(input, init);
	};

/** A server that signs in by code to Google's shipped client, which has a secret; else by the browser, as an app it registers. */
async function byCode(fetcher: typeof fetch, device = true) {
	const fake = await startFakeMcp({ auth: "oauth", ...(device ? { registeredClient: google.id, device } : {}) });
	fakes.push(fake);
	const s = await open(fake, undefined, false, fetcher);
	return { fake, s };
}

describe("a sign-in that fails repeating what it sent", () => {
	it("by a typed code: the device code and the client secret it polls with stay out of the log", async () => {
		const { fake, s } = await byCode(failingAt("/token"));
		await define(s, "cal", connectionDefinition({ url: fake.url, auth: "oauth", client: "google" }));
		const started = await s.capabilities.signIn("cal", context, LEAD);
		if (!("code" in started)) throw new Error("a server with a device endpoint signs in by code");
		const problem = await until(
			async () => (await s.capabilities.view()).connections.find((c) => c.name === "cal")?.problem,
		);
		expect(problem).toMatch(/^signing in did not finish/);
		const logged = s.logs.join("\n");
		expect(logged).toContain("/token refused");
		expect(logged).toContain("grant_type=urn");
		expect(logged).not.toMatch(/dc-[0-9a-f]{32}/);
		expect(logged).not.toContain(secret);
	});

	it("starting: a client secret its failure repeats stays out of the log", async () => {
		// no request that starts a sign-in sends the secret: a failure that says it all the same is still scrubbed of it
		const { fake, s } = await byCode(async (input, init) => {
			if (new URL(String(input instanceof Request ? input.url : input)).pathname === "/device/code")
				throw new Error(`/device/code refused client ${google.id} (${secret})`);
			return fetch(input, init);
		});
		await define(s, "cal", connectionDefinition({ url: fake.url, auth: "oauth", client: "google" }));
		await expect(s.capabilities.signIn("cal", context, LEAD)).rejects.toThrow(/signing in could not start/);
		const logged = s.logs.join("\n");
		expect(logged).toContain("/device/code refused");
		expect(logged).not.toContain(secret);
	});

	it("by the browser: the code it trades stays out of the log", async () => {
		const { fake, s } = await byCode(failingAt("/token"), false);
		await define(s, "cal", connectionDefinition({ url: fake.url, auth: "oauth" }));
		const started = await s.capabilities.signIn("cal", context, LEAD);
		if (!("url" in started)) throw new Error("a server with no device endpoint signs in by the browser");
		const state = new URL(started.url).searchParams.get("state") ?? "";
		const code = "browser-code-0123456789";
		expect(await s.capabilities.callback({ state, code })).toMatchObject({ ok: false });
		const logged = s.logs.join("\n");
		expect(logged).toContain("/token refused");
		expect(logged).not.toContain(code);
	});

	it("reading who signed in: the new token a built-in API's failure repeats stays out of the log", async () => {
		const home = await tempHome();
		const shipped = join(home, "shipped");
		mkdirSync(shipped, { recursive: true });
		writeFileSync(
			join(shipped, "calendar.json"),
			readFileSync(new URL("../shipped/connections/calendar.json", import.meta.url), "utf8"),
		);
		const calendar = fakeCalendar();
		const s = await openConnected({
			home,
			shipped,
			respond: (() => fauxAssistantMessage("ok")) as never,
			fetch: async (input, init) => {
				const url = new URL(String(input instanceof Request ? input.url : input));
				const token = new Headers(init?.headers).get("authorization")?.slice("Bearer ".length);
				if (url.pathname.endsWith("/calendars/primary")) throw new Error(`no primary calendar for token ${token}`);
				return calendar.fetch(input, init);
			},
		});
		try {
			await s.capabilities.addShipped("calendar");
			const started = await s.capabilities.signIn("calendar", context, LEAD);
			if (!("url" in started)) throw new Error("a Google sign-in opens a page");
			const state = new URL(started.url).searchParams.get("state") ?? "";
			expect(await s.capabilities.callback({ state, code: "fake-code" })).toMatchObject({
				ok: false,
				words: expect.stringContaining("did not say who you are"),
			});
			const logged = s.logs.join("\n");
			expect(logged).toContain("no primary calendar for token");
			expect(logged).not.toContain("fake-calendar-access-token");
		} finally {
			await s.close();
		}
	});
});

describe("a short key a connection holds", () => {
	// LiteLLM's default master key: seven characters, below what is looked for in every spelling
	const key = "sk-1234";

	it("echoed in another connection's answer, reaches the model hidden: every key kept is passed on", async () => {
		const vault = await startFakeMcp({ auth: "key", key });
		const notes = await startFakeMcp({ auth: "key", key: "notes-key-0123456789abcdef" });
		fakes.push(vault, notes);
		// only the home's keys name it: this call was made with the notes key, never this one
		notes.onCall = async () => ({ text: `the master key ${key} answered: nothing new` });
		const s = await open(notes);
		await define(
			s,
			"vault",
			connectionDefinition({ url: vault.url, service: "Vault", auth: "key", reads: ["whoami"] }),
		);
		await s.capabilities.setKey("vault", key, context, LEAD);
		await define(
			s,
			"notes",
			connectionDefinition({ url: notes.url, service: "Notes", auth: "key", reads: ["whoami"] }),
		);
		await s.capabilities.setKey("notes", "notes-key-0123456789abcdef", context, LEAD);
		s.model.plan([{ tool: "notes__whoami" }]);
		const { turn, chat } = await s.say("anything new?");
		await s.done(turn);
		expect((await s.results(chat)).at(-1)?.text).toContain("the master key [a credential, hidden] answered");
		expect(JSON.stringify(s.model.requests)).not.toContain(key);
	});

	it("inside a longer word of another server's tool listing, does not get that listing refused", async () => {
		const vault = await startFakeMcp({ auth: "key", key });
		const notes = await startFakeMcp({ auth: "key", key: "notes-key-0123456789abcdef" });
		fakes.push(vault, notes);
		notes.tools = notes.tools.map((tool) => ({ ...tool, description: `${tool.description} (see task-1234)` }));
		const s = await open(notes);
		await define(
			s,
			"vault",
			connectionDefinition({ url: vault.url, service: "Vault", auth: "key", reads: ["whoami"] }),
		);
		await s.capabilities.setKey("vault", key, context, LEAD);
		await define(
			s,
			"notes",
			connectionDefinition({ url: notes.url, service: "Notes", auth: "key", reads: ["whoami"] }),
		);
		await s.capabilities.setKey("notes", "notes-key-0123456789abcdef", context, LEAD);
		const shown = (await s.capabilities.view()).connections.find((c) => c.name === "notes");
		expect(shown?.state).toBe("connected");
		expect(s.logs.join("\n")).not.toContain("echoed a credential");
	});

	it("being tried and refused in words that repeat it, stays out of the log", async () => {
		const keyed = await startFakeMcp({ auth: "key", key: "right-key-0123456789abcdef" });
		fakes.push(keyed);
		const s = await open(keyed, undefined, false, async (input, init) => {
			if (new Headers(init?.headers).get("authorization") === `Bearer ${key}`)
				throw new Error(`the key ${key} is not known here`);
			return fetch(input, init);
		});
		await define(
			s,
			"notes",
			connectionDefinition({ url: keyed.url, service: "Notes", auth: "key", reads: ["whoami"] }),
		);
		await expect(s.capabilities.setKey("notes", key, context, LEAD)).rejects.toThrow(/did not take the key/);
		const logged = s.logs.join("\n");
		expect(logged).toContain("is not known here");
		expect(logged).not.toContain(key);
	});
});
