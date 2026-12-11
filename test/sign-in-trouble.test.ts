/**
 * A provider whose sign-in stops renewing (src/core/sign-in-trouble.ts): told by the credential store where pi-ai's
 * refresh threw, kept in the store, checked until it works, cleared by any credential stored or removed, and called
 * expired only once it kept failing for a quarter of an hour.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRegistry, defineExtension, type Harness, type SetTimer, type TaskId } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vitest";
import { FileCredentialStore } from "../src/core/provider-credentials.ts";
import {
	CONFIRMED_MS,
	defineSignInTrouble,
	expiredSince,
	nextCheck,
	SignInTrouble,
} from "../src/core/sign-in-trouble.ts";
import { context, openStore } from "../src/core/store.ts";
import type { Deps } from "../src/server/routes/area.ts";
import { providersArea } from "../src/server/routes/providers.ts";
import { EXPIRED, PROVIDER, signInModels } from "./fixtures/sign-in.ts";
import { tempHome, until } from "./helpers.ts";

const MINUTE = 60_000;

/** Seed `home` with an expired sign-in for the provider, as a sign-in long ago leaves it. */
async function seed(home: string) {
	await mkdir(join(home, "auth"), { recursive: true });
	await writeFile(join(home, "auth", "providers.json"), JSON.stringify({ credentials: { [PROVIDER]: EXPIRED } }));
}

describe("the credential store tells a sign-in that stops renewing, by where pi-ai failed", () => {
	const told: [string, boolean][] = [];
	const store = (home: string) =>
		new FileCredentialStore(home, {
			signIn: async (provider, broken) => {
				told.push([provider, broken]);
			},
		});
	afterEach(() => {
		told.length = 0;
	});

	it("a refused refresh is broken, in getAuth and in a model request alike; a renewal that works is not", async () => {
		const home = await tempHome();
		await seed(home);
		let refused = true;
		const { models, faux } = signInModels(store(home), () => refused);
		await expect(models.getAuth(PROVIDER)).rejects.toThrow(/OAuth refresh failed/);
		expect(told).toEqual([[PROVIDER, true]]);
		// a model request fails with words only; the store saw where
		const answer = await models.complete(faux.getModel(), {
			messages: [{ role: "user", content: "hi", timestamp: 0 }],
		});
		expect(answer.stopReason).toBe("error");
		expect(told).toEqual([
			[PROVIDER, true],
			[PROVIDER, true],
		]);
		refused = false;
		expect((await models.getAuth(PROVIDER))?.auth.apiKey).toBe("access-1");
		expect(told.at(-1)).toEqual([PROVIDER, false]);
	});

	it("a failure of the store's own, a key and a sign-out are never broken; a key stored or a sign-out clears", async () => {
		const home = await tempHome();
		const credentials = store(home);
		await expect(
			credentials.modify("openai", async () => {
				throw new Error("the disk is full");
			}),
		).rejects.toThrow(/disk is full/);
		expect(told).toEqual([]);
		await credentials.modify("openai", async () => ({ type: "api_key", key: "sk" }));
		await credentials.delete("openai");
		expect(told).toEqual([
			["openai", false],
			["openai", false],
		]);
	});

	it("an abort before the refresh is not broken", async () => {
		const home = await tempHome();
		await seed(home);
		const { models } = signInModels(store(home), () => true);
		const signal = AbortSignal.abort(new Error("the run was stopped"));
		await expect(models.getAuth(PROVIDER, { signal })).rejects.toThrow();
		expect(told.filter(([, broken]) => broken)).toEqual([]);
	});

	it("a bookkeeping failure never fails the change", async () => {
		const home = await tempHome();
		const credentials = new FileCredentialStore(home, {
			signIn: async () => {
				throw new Error("the store is closed");
			},
		});
		expect(await credentials.modify("openai", async () => ({ type: "api_key", key: "sk" }))).toEqual({
			type: "api_key",
			key: "sk",
		});
	});
});

describe("when it is checked again, and when it is called expired", () => {
	it("checks at 1, 5, 15, 30 and 60 minutes from the first failure, then hourly", () => {
		const since = 1_000_000;
		const at = (minutes: number) => nextCheck(since, since + minutes * MINUTE) - since;
		expect([0, 1, 4, 5, 14, 15, 29, 30, 59].map(at)).toEqual(
			[1, 5, 5, 15, 15, 30, 30, 60, 60].map((minutes) => minutes * MINUTE),
		);
		expect(at(60)).toBe(120 * MINUTE);
		expect(at(200)).toBe(260 * MINUTE);
	});

	it("is expired only once its renewal kept failing for a quarter of an hour", () => {
		expect(expiredSince(undefined)).toBeUndefined();
		expect(expiredSince({ since: 0, last: CONFIRMED_MS - 1 })).toBeUndefined();
		expect(expiredSince({ since: 7, last: 7 + CONFIRMED_MS })).toBe(7);
	});
});

/** A daemon's pieces, on a clock the test moves: the store, the models, and the credential store wired to the doc. */
async function setup() {
	const home = await tempHome();
	await seed(home);
	const clock = { now: Date.UTC(2026, 11, 11, 3, 0) };
	const setTimer: SetTimer = (callback, delay, { background }) => {
		const timer = setTimeout(callback, Math.max(0, Math.min(delay, 5)));
		if (background) timer.unref();
		return () => clearTimeout(timer);
	};
	const provider = { refused: true };
	let harness: Harness | undefined;
	const signIns = defineSignInTrouble({
		renew: async (id) => {
			await models.getAuth(id);
			return true;
		},
	});
	const credentials = new FileCredentialStore(home, {
		signIn: async (id, broken) => {
			if (harness !== undefined) await signIns.told(harness, id, broken, clock.now);
		},
	});
	const { models } = signInModels(credentials, () => provider.refused);
	const registry = createRegistry();
	registry.install(defineExtension({ name: "banda.sign-in", tasks: [signIns.SignInCheck] }));
	harness = await openStore(home, { models, registry, now: () => clock.now, setTimer });
	harness.resume();
	const opened = harness;
	const failing = async () => (await opened.snapshot(SignInTrouble, context))?.providers[PROVIDER];
	const status = async (task: number | undefined) =>
		task === undefined ? undefined : (await opened.getTask(task as TaskId, context))?.state.status;
	return { harness: opened, clock, provider, models, credentials, signIns, failing, status, home };
}

describe("a sign-in that stops renewing, in the store", () => {
	it("is kept from its first failure, checked again on the schedule, expired at a quarter of an hour, and cleared once it renews", async () => {
		const s = await setup();
		const start = s.clock.now;
		await expect(s.models.getAuth(PROVIDER)).rejects.toThrow();
		const first = await s.failing();
		expect(first).toMatchObject({ since: start, last: start });
		expect(expiredSince(first)).toBeUndefined();
		await until(async () => (await s.status(first?.check)) === "sleeping");
		// another failure is the same trouble: its last failure moves on, and no second check starts
		s.clock.now = start + 30_000;
		await expect(s.models.getAuth(PROVIDER)).rejects.toThrow();
		expect(await s.failing()).toEqual({ since: start, last: start + 30_000, check: first?.check });
		// each check renews, which fails again, until a quarter of an hour has gone: then it expired
		for (const minutes of [1, 5]) {
			s.clock.now = start + minutes * MINUTE;
			await until(async () => (await s.failing())?.last === start + minutes * MINUTE);
			expect(expiredSince(await s.failing())).toBeUndefined();
		}
		s.clock.now = start + 15 * MINUTE;
		await until(async () => (await s.failing())?.last === start + 15 * MINUTE);
		expect(expiredSince(await s.failing())).toBe(start);
		// the provider answers again: the next check renews, and the trouble is gone with its check
		s.provider.refused = false;
		s.clock.now = start + 30 * MINUTE;
		await until(async () => (await s.failing()) === undefined);
		await until(async () => (await s.status(first?.check)) === "terminal");
		await s.harness.close(context);
	});

	it("a sign-in again clears it at once and ends the check asleep; a later failure starts a new one", async () => {
		const s = await setup();
		await expect(s.models.getAuth(PROVIDER)).rejects.toThrow();
		const first = await s.failing();
		await until(async () => (await s.status(first?.check)) === "sleeping");
		// pi-ai's login stores the credential through the same modify
		await s.models.login(PROVIDER, "oauth", { prompt: async () => "", notify: () => {} });
		expect(await s.failing()).toBeUndefined();
		// marked in the clear, ended by its abort at once: it never waits out its sleep
		const ended = await until(async () => {
			const task = await s.harness.getTask(first?.check as TaskId, context);
			return task?.state.status === "terminal" ? task.state : undefined;
		});
		expect(ended).toMatchObject({ outcome: { status: "aborted" } });
		// the new sign-in is revoked too, once it runs out
		await s.credentials.modify(PROVIDER, async () => EXPIRED);
		s.clock.now += MINUTE;
		await expect(s.models.getAuth(PROVIDER)).rejects.toThrow();
		const second = await s.failing();
		expect(second?.check).not.toBe(first?.check);
		await until(async () => (await s.status(second?.check)) === "sleeping");
		await s.harness.close(context);
	});

	it("a check that ended without clearing it (a crash loop ends a task) is started again: by a failure, and at a start", async () => {
		const s = await setup();
		await expect(s.models.getAuth(PROVIDER)).rejects.toThrow();
		const ended = async () => {
			const check = (await s.failing())?.check as TaskId;
			await s.harness.abortTask(check, context);
			await until(async () => (await s.status(check)) === "terminal");
			return check;
		};
		const first = await ended();
		await expect(s.models.getAuth(PROVIDER)).rejects.toThrow();
		const second = (await s.failing())?.check;
		expect(second).not.toBe(first);
		await until(async () => (await s.status(second)) === "sleeping");
		await ended();
		await s.signIns.reconcile(s.harness);
		const third = (await s.failing())?.check;
		expect([first, second]).not.toContain(third);
		await until(async () => (await s.status(third)) === "sleeping");
		// a start with its check alive starts none
		await s.signIns.reconcile(s.harness);
		expect((await s.failing())?.check).toBe(third);
		await s.harness.close(context);
	});

	it("a check that starts late, after a restart, checks at once rather than at the step after", async () => {
		const s = await setup();
		const start = s.clock.now;
		await expect(s.models.getAuth(PROVIDER)).rejects.toThrow();
		const first = (await s.failing())?.check as TaskId;
		await s.harness.abortTask(first, context);
		await until(async () => (await s.status(first)) === "terminal");
		// the daemon was down past the first step: its start makes a check, which is due already
		s.clock.now = start + 3 * MINUTE;
		await s.signIns.reconcile(s.harness);
		await until(async () => (await s.failing())?.last === start + 3 * MINUTE);
		await s.harness.close(context);
	});

	it("signing out clears it", async () => {
		const s = await setup();
		await expect(s.models.getAuth(PROVIDER)).rejects.toThrow();
		expect(await s.failing()).toBeDefined();
		await s.models.logout(PROVIDER);
		expect(await s.failing()).toBeUndefined();
		await s.harness.close(context);
	});

	it("a credential renewed by another process is seen at the next check", async () => {
		const s = await setup();
		await expect(s.models.getAuth(PROVIDER)).rejects.toThrow();
		const first = await s.failing();
		await until(async () => (await s.status(first?.check)) === "sleeping");
		// another process (a fork, the CLI) wrote a fresh sign-in, which told this one nothing
		await new FileCredentialStore((s.credentials as FileCredentialStore).home).modify(PROVIDER, async () => ({
			...EXPIRED,
			expires: Date.now() + 3_600_000,
		}));
		expect(await s.failing()).toBeDefined();
		s.clock.now += MINUTE;
		await until(async () => (await s.failing()) === undefined);
		await until(async () => (await s.status(first?.check)) === "terminal");
		await s.harness.close(context);
	});
});

describe("what the app is told", () => {
	it("Settings and the menu say it expired once it is, and signing in again from Settings puts it right", async () => {
		const s = await setup();
		const area = providersArea().start?.({
			home: s.home,
			models: s.models,
			harness: s.harness,
			changed: () => {},
			log: () => {},
		} as unknown as Deps);
		if (area?.route === undefined || area.shell === undefined) throw new Error("the providers area answers nothing");
		const call = async (method: string, body: Record<string, unknown> = {}, path = "/providers") => {
			const reply = await area.route?.({
				method,
				path,
				url: new URL(`http://127.0.0.1/api${path}`),
				api: 1,
				json: async () => body,
				signal: new AbortController().signal,
			});
			return reply !== undefined && "body" in reply ? reply.body : undefined;
		};
		const account = async () =>
			((await call("GET")) as { id: string; accounts: { id: string; signedIn?: true; expired?: number }[] }[])
				.find((each) => each.id === PROVIDER)
				?.accounts.find((each) => each.id === PROVIDER);
		const start = s.clock.now;
		await s.signIns.told(s.harness, PROVIDER, true, start);
		// failing, not yet for long: nothing said
		expect(await account()).toMatchObject({ signedIn: true });
		expect((await account())?.expired).toBeUndefined();
		expect(await area.shell(1)).toEqual([{ type: "providers", expired: [] }]);
		await s.signIns.told(s.harness, PROVIDER, true, start + CONFIRMED_MS);
		expect((await account())?.expired).toBe(start);
		expect(await area.shell(1)).toEqual([{ type: "providers", expired: [PROVIDER] }]);
		// Sign in again: a sign-in over the account, which leaves what the band thinks with alone
		expect(await call("POST", { type: "oauth", use: false }, `/providers/${PROVIDER}`)).toEqual({
			url: "https://sign-in.invalid/",
		});
		await until(async () => (await account())?.expired === undefined);
		expect(await area.shell(1)).toEqual([{ type: "providers", expired: [] }]);
		await area.stop?.();
		await s.harness.close(context);
	});
});
