/** One request to a wallet over the daemon's relays, against a relay and a wallet of the test's own: no network. */
import { getTagValue } from "applesauce-core/helpers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askWallet, type Nwc, nwcOf, Unanswered, Unreached, WalletError } from "../src/core/nwc.ts";
import { Relays, relayUrl } from "../src/core/relays.ts";
import { type Does, fakeRelay, type Request, TOKEN } from "./fixtures/lightning.ts";

const nwc = nwcOf(TOKEN) as Nwc;
const balance: Does = () => ({ result: { balance: 21_000 } });
const opened = (fake: ReturnType<typeof fakeRelay>) => fake.sockets.length;

afterEach(() => {
	vi.useRealTimers();
});

describe("a request", () => {
	it("is read by the wallet in the scheme it names, and its answer is the wallet's", async () => {
		for (const scheme of ["nip44_v2", "nip04", "none"] as const) {
			const asked: Request[] = [];
			const fake = fakeRelay(balance, asked, { scheme });
			expect(await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 500 })).toEqual({ balance: 21_000 });
			expect(asked).toEqual([{ method: "get_balance", params: {} }]);
			const tags = fake.requests[0]?.tags ?? [];
			expect(tags.find(([name]) => name === "encryption")?.[1]).toBe(scheme === "nip44_v2" ? "nip44_v2" : "nip04");
			fake.relays.close();
		}
	});

	it("says when it expires: as long as the wallet has to answer, and no longer", async () => {
		const expirationOf = (fake: ReturnType<typeof fakeRelay>) => {
			const request = fake.requests[0];
			return Number(request && getTagValue(request, "expiration")) * 1000;
		};
		const answered = fakeRelay(balance);
		const before = Date.now();
		await askWallet(nwc, "get_balance", {}, { relays: answered.relays, ms: 7_000 });
		expect(expirationOf(answered)).toBeGreaterThan(before + 6_000);
		expect(expirationOf(answered)).toBeLessThanOrEqual(Date.now() + 7_000);
		// never after the owner is told the wallet did not answer, however long the wallet took to say how it reads
		const silent = fakeRelay(() => "silent", [], { lag: 700 });
		const told = await askWallet(nwc, "pay_invoice", {}, { relays: silent.relays, ms: 1_500 }).catch((error) => {
			expect(error).toBeInstanceOf(Unanswered);
			return Date.now();
		});
		expect(expirationOf(silent)).toBeLessThanOrEqual(Number(told));
		expect(expirationOf(silent)).toBeGreaterThan(Number(told) - 1_000 - 100);
		for (const each of [answered, silent]) each.relays.close();
	});

	it("takes no answer another signed, nor one under the wallet's name it never signed", async () => {
		for (const lie of ["forged", "posed"] as const) {
			const fake = fakeRelay(() => lie);
			const asking = askWallet(nwc, "pay_invoice", { invoice: "lnbc1" }, { relays: fake.relays, ms: 150 });
			await expect(asking).rejects.toBeInstanceOf(Unanswered);
			fake.relays.close();
		}
	});

	it("tells a wallet's no, a silence after sending, and a relay never reached apart", async () => {
		const no = fakeRelay(() => ({ error: { code: "INSUFFICIENT_BALANCE", message: "not enough" } }));
		await expect(askWallet(nwc, "pay_invoice", {}, { relays: no.relays, ms: 500 })).rejects.toMatchObject({
			constructor: WalletError,
			code: "INSUFFICIENT_BALANCE",
		});
		const silent = fakeRelay(() => "silent");
		await expect(askWallet(nwc, "pay_invoice", {}, { relays: silent.relays, ms: 80 })).rejects.toBeInstanceOf(
			Unanswered,
		);
		// a relay's no is not proof nobody passed it on
		const refused = fakeRelay(() => "refused");
		await expect(askWallet(nwc, "pay_invoice", {}, { relays: refused.relays, ms: 500 })).rejects.toBeInstanceOf(
			Unanswered,
		);
		const asked: Request[] = [];
		const down = fakeRelay(balance, asked, { down: true });
		await expect(askWallet(nwc, "pay_invoice", {}, { relays: down.relays, ms: 500 })).rejects.toBeInstanceOf(Unreached);
		expect(asked).toEqual([]);
		for (const each of [no, silent, refused, down]) each.relays.close();
	});
});

describe("the daemon's relays", () => {
	it("speak to a relay over TLS, or on this computer, and never with credentials in its address", () => {
		expect(relayUrl("wss://relay.example")).toBe(true);
		expect(relayUrl("ws://127.0.0.1:7777")).toBe(true);
		expect(relayUrl("ws://localhost:7777")).toBe(true);
		expect(relayUrl("ws://relay.example")).toBe(false);
		expect(relayUrl("wss://me:pw@relay.example")).toBe(false);
		expect(relayUrl("https://relay.example")).toBe(false);
		expect(new Relays().hold("ws://relay.example")).toBeUndefined();
	});

	it("open one socket for a relay, however many calls go through it", async () => {
		const fake = fakeRelay(balance);
		for (let n = 0; n < 10; n++) await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 500 });
		await Promise.all(
			Array.from({ length: 4 }, () => askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 500 })),
		);
		expect(opened(fake)).toBe(1);
		fake.relays.close();
	});

	it("close a socket nothing used for a while, and open it again for the next call", async () => {
		const fake = fakeRelay(balance, [], { idle: 40 });
		await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 500 });
		await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 500 });
		expect(fake.sockets.map(({ open }) => open)).toEqual([true]);
		await new Promise((resolve) => setTimeout(resolve, 120));
		expect(fake.sockets.map(({ open }) => open)).toEqual([false]);
		await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 500 });
		expect(fake.sockets.map(({ open }) => open)).toEqual([false, true]);
		fake.relays.close();
	});

	it("wait longer before trying a relay again each time it drops, and ask nothing of it meanwhile", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
		const asked: Request[] = [];
		const fake = fakeRelay(balance, asked);
		const ask = () => askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 500 });
		const settle = async <T>(promise: Promise<T>) => {
			const done = promise.then(
				(value) => ({ value }),
				(error: unknown) => ({ error }),
			);
			await vi.advanceTimersByTimeAsync(600);
			return done;
		};
		expect(await settle(ask())).toEqual({ value: { balance: 21_000 } });
		fake.down = true;
		fake.drop();
		// waiting: refused before a socket opens, and never sent
		const sockets = opened(fake);
		expect(await settle(ask())).toMatchObject({ error: expect.any(Unreached) });
		expect(opened(fake)).toBe(sockets);
		// the first wait is a second; then it tries, fails, and waits half as long again
		await vi.advanceTimersByTimeAsync(1_000);
		expect(await settle(ask())).toMatchObject({ error: expect.any(Unreached) });
		expect(opened(fake)).toBe(sockets + 1);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(await settle(ask())).toMatchObject({ error: expect.any(Unreached) });
		expect(opened(fake)).toBe(sockets + 1);
		fake.down = false;
		await vi.advanceTimersByTimeAsync(1_000);
		expect(await settle(ask())).toEqual({ value: { balance: 21_000 } });
		expect(asked).toHaveLength(2);
		fake.relays.close();
	});

	it("let a wallet ask four things at once, and the fifth waits its turn or is never sent", async () => {
		const reasons = (all: PromiseSettledResult<unknown>[]) =>
			all.map((each) => (each.status === "rejected" ? each.reason.constructor : undefined));
		for (const [fifth, sent] of [
			[50, 4],
			[2_000, 5],
		] as const) {
			const asked: Request[] = [];
			const fake = fakeRelay(() => "silent", asked);
			const ask = (ms: number) => askWallet(nwc, "lookup_invoice", {}, { relays: fake.relays, ms });
			const all = await Promise.allSettled([...Array.from({ length: 4 }, () => ask(300)), ask(fifth)]);
			expect(reasons(all)).toEqual([...Array(4).fill(Unanswered), sent === 4 ? Unreached : Unanswered]);
			expect(asked).toHaveLength(sent);
			fake.relays.close();
		}
	});

	it("hold sixteen relays at most, letting one nothing uses go for a new one", () => {
		const relays = new Relays({ WebSocket: fakeRelay(balance).socket });
		const held = Array.from({ length: 16 }, (_, n) => relays.hold(`wss://r${n}.example`));
		expect(held.every(Boolean)).toBe(true);
		expect(relays.hold("wss://busy.example")).toBeUndefined();
		held[3]?.free();
		expect(relays.hold("wss://new.example")).toBeDefined();
		expect(relays.held).not.toContain("wss://r3.example/");
		expect(relays.held).toHaveLength(16);
		relays.close();
	});
});
