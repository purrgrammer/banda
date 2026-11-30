/**
 * A connection whose service bills an app's owner for every read (X): banda ships no app, and each owner signs in with
 * their own, by its client id. The id travels with the sign-in into that account's own credentials, so nothing is
 * stored beside them; signing the account in again reuses it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { context } from "../src/core/store.ts";
import { connectionDefinition, define, signInAsOwner } from "./fixtures/connected.ts";
import { closeAll, fakes, open } from "./fixtures/connections-world.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";

afterEach(() => {
	delete process.env.BANDA_X_CLIENT_ID;
	return closeAll();
});

const world = async () => {
	const fake = await startFakeMcp({ auth: "oauth", registeredClient: "owners-x-app" });
	fakes.push(fake);
	const s = await open(fake);
	// X's own-app row (`client: "x"`) over the fake server
	await define(
		s,
		"social",
		connectionDefinition({
			url: fake.url,
			auth: "oauth",
			client: "x",
			scopes: ["calendar"],
			account: "get_me.login",
			reads: ["whoami"],
		}),
	);
	return { fake, s };
};
const credentials = (home: string, account: string) =>
	JSON.parse(readFileSync(join(home, "auth", "connections", "social", account, "credentials.json"), "utf8")) as {
		oauth: { client: { id: string } };
	};

describe("signing in with the owner's own app", () => {
	it("asks for the app's client id when none is given, and refuses one that is not an id", async () => {
		const { s } = await world();
		await expect(s.capabilities.signIn("social", context, undefined, {})).rejects.toThrow(
			/signs in with your own .* app: give its client id/,
		);
		await expect(s.capabilities.signIn("social", context, undefined, { client: "not an id" })).rejects.toThrow(
			/client id/,
		);
	});

	it("signs in as the app the owner gave, keeps it in that account's credentials, and reuses it signing in again", async () => {
		const { fake, s } = await world();
		fake.user = "ana";
		const started = await s.capabilities.signIn("social", context, undefined, { client: " owners-x-app " });
		expect("url" in started && new URL(started.url).searchParams.get("client_id")).toBe("owners-x-app");
		expect(await signInAsOwner(s.capabilities, "social", { fake, choice: { client: "owners-x-app" } })).toMatchObject({
			ok: true,
		});
		expect(credentials(s.home, "ana").oauth.client.id).toBe("owners-x-app");
		const view = (await s.capabilities.view()).connections.find((c) => c.name === "social");
		expect(view?.state).toBe("connected");
		expect(view?.accounts?.[0]).toMatchObject({ account: "ana" });
		expect(view?.accounts?.[0]?.stale).not.toBe(true);
		// again, with no id: the account's own app
		const again = await s.capabilities.signIn("social", context, undefined, { account: "ana" });
		expect("url" in again && new URL(again.url).searchParams.get("client_id")).toBe("owners-x-app");
	});

	it("signs in through the browser with the owner's app even where the server offers a device code", async () => {
		const fake = await startFakeMcp({ auth: "oauth", registeredClient: "owners-x-app", device: true });
		fakes.push(fake);
		const s = await open(fake);
		await define(
			s,
			"social",
			connectionDefinition({ url: fake.url, auth: "oauth", client: "x", scopes: ["calendar"], reads: ["whoami"] }),
		);
		await expect(s.capabilities.signIn("social", context, undefined, {})).rejects.toThrow(/give its client id/);
		const started = await s.capabilities.signIn("social", context, undefined, { client: "owners-x-app" });
		expect("url" in started && new URL(started.url).searchParams.get("client_id")).toBe("owners-x-app");
	});

	it("a developer's own default stands in when the owner gives none", async () => {
		const { s } = await world();
		process.env.BANDA_X_CLIENT_ID = "owners-x-app";
		const started = await s.capabilities.signIn("social", context, undefined, {});
		expect("url" in started && new URL(started.url).searchParams.get("client_id")).toBe("owners-x-app");
	});
});

describe("changing an account's access", () => {
	it("still asks for the defaults no choice offers: picking only a choice never drops reading or renewal", async () => {
		const fake = await startFakeMcp({
			auth: "oauth",
			registeredClient: "owners-x-app",
			scopes: ["read", "renew", "post"],
		});
		fakes.push(fake);
		const s = await open(fake);
		await define(
			s,
			"social",
			JSON.stringify({
				service: "Social",
				about: "Posts",
				url: fake.url,
				auth: "oauth",
				client: "x",
				scopes: ["read", "renew"],
				access: {
					required: "Read posts",
					choices: [{ label: "Post as you", scopes: ["post"] }],
					note: "Changing access signs in again.",
				},
				account: "get_me.login",
				reads: ["whoami"],
				needs: { create_event: ["post"] },
			}),
		);
		fake.user = "ana";
		expect(
			await signInAsOwner(s.capabilities, "social", { fake, choice: { client: "owners-x-app", scopes: ["post"] } }),
		).toMatchObject({ ok: true });
		const again = await s.capabilities.signIn("social", context, undefined, { account: "ana", scopes: ["post"] });
		const asked = "url" in again ? new URL(again.url).searchParams.get("scope")?.split(" ") : [];
		expect(asked).toEqual(expect.arrayContaining(["read", "renew", "post"]));
	});
});
