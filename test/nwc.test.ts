/** One request to a wallet over the daemon's relays, against a relay and a wallet of the test's own: no network. */
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { getPublicKey, getTagValue } from "applesauce-core/helpers";
import { getCachedConversationKey, nip04, nip44 } from "applesauce-core/helpers/encryption";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askWallet, linesOf, type Nwc, nwcOf, Unanswered, Unreached, WalletError } from "../src/core/nwc.ts";
import { Relays, relayUrl } from "../src/core/relays.ts";
import { conversationKey, decrypt04, decrypt44, encrypt04, encrypt44 } from "./fixtures/cipher.ts";
import { type Does, fakeRelay, hex, type Request, TOKEN } from "./fixtures/lightning.ts";
import { pbtRuns } from "./pbt.ts";

const nwc = nwcOf(TOKEN) as Nwc;
const balance: Does = () => ({ result: { balance: 21_000 } });
const opened = (fake: ReturnType<typeof fakeRelay>) => fake.sockets.length;

afterEach(() => {
	vi.useRealTimers();
});

// what the daemon ciphers with is applesauce's; the test wallet's is its own, on Node's crypto (fixtures/cipher.ts)
describe("NIP-44 and NIP-04", () => {
	const key = (n: number) => new Uint8Array(Buffer.from(n.toString(16).padStart(64, "0"), "hex"));

	it("read and write the official NIP-44 v2 vector, on both sides", () => {
		const conversation = "c41c775356fd92eadc63ff5a0dc1da211b268cbea22316767095b2871ea1412d";
		const payload =
			"AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABee0G5VSK0/9YypIObAtDKfYEAjD35uVkHyB0F4DwrcNaCXlCWZKaArsGrY6M9wnuTMxWfp1RTN9Xga8no+kF5Vsb";
		expect(hex(getCachedConversationKey(key(1), getPublicKey(key(2))))).toBe(conversation);
		expect(hex(nip44.getConversationKey(key(1), getPublicKey(key(2))))).toBe(conversation);
		expect(hex(conversationKey(key(1), getPublicKey(key(2))))).toBe(conversation);
		const shared = Buffer.from(conversation, "hex");
		expect(nip44.encrypt("a", shared, key(1))).toBe(payload);
		expect(nip44.decrypt(payload, shared)).toBe("a");
		expect(encrypt44(shared, "a", key(1))).toBe(payload);
		expect(decrypt44(shared, payload)).toBe("a");
	});

	it("give back any text the other side wrote, and nothing once a byte of it changed", () => {
		const mine = new Uint8Array(randomBytes(32));
		const theirs = new Uint8Array(randomBytes(32));
		const shared = getCachedConversationKey(mine, getPublicKey(theirs));
		expect(hex(conversationKey(theirs, getPublicKey(mine)))).toBe(hex(shared));
		fc.assert(
			fc.property(fc.string({ minLength: 1, maxLength: 600, unit: "grapheme" }), fc.nat(), (text, at) => {
				expect(decrypt44(shared, nip44.encrypt(text, shared))).toBe(text);
				const payload = encrypt44(shared, text);
				expect(nip44.decrypt(payload, shared)).toBe(text);
				const bytes = Buffer.from(payload, "base64");
				bytes[at % bytes.length] = (bytes[at % bytes.length] ?? 0) ^ 1;
				expect(() => nip44.decrypt(bytes.toString("base64"), shared)).toThrow();
				expect(decrypt04(theirs, getPublicKey(mine), nip04.encrypt(mine, getPublicKey(theirs), text))).toBe(text);
				expect(nip04.decrypt(mine, getPublicKey(theirs), encrypt04(theirs, getPublicKey(mine), text))).toBe(text);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("a request", () => {
	it("is read by the wallet in the scheme it names, and its answer is the wallet's", async () => {
		for (const scheme of ["nip44_v2", "nip04", "none"] as const) {
			const asked: Request[] = [];
			const fake = fakeRelay(balance, asked, { scheme });
			expect(await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 2_000 })).toEqual({ balance: 21_000 });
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
		const told = await askWallet(nwc, "pay_invoice", {}, { relays: silent.relays, ms: 2_800 }).catch((error) => {
			expect(error).toBeInstanceOf(Unanswered);
			return Date.now();
		});
		expect(expirationOf(silent)).toBeLessThanOrEqual(Number(told));
		expect(expirationOf(silent)).toBeGreaterThan(Number(told) - 1_000 - 100);
		// and never already expired as it goes out: a whole second at least past when it was made
		for (const { requests } of [answered, silent])
			for (const request of requests)
				expect(Number(getTagValue(request, "expiration"))).toBeGreaterThan(request.created_at);
		for (const each of [answered, silent]) each.relays.close();
	});

	it("is never sent with less than a whole second left before it expires, and is then never reached", async () => {
		// the wallet says how it reads requests late: 0.9 s at most is left of the 2 s, in whole seconds
		const asked: Request[] = [];
		const late = fakeRelay(balance, asked, { lag: 1_100 });
		await expect(askWallet(nwc, "pay_invoice", {}, { relays: late.relays, ms: 2_000 })).rejects.toBeInstanceOf(
			Unreached,
		);
		expect(asked).toEqual([]);
		expect(late.sockets.flatMap(({ frames }) => frames).map(([type]) => type)).not.toContain("EVENT");
		late.relays.close();
	});

	it("passes over what a relay writes that is no event of the wallet's, and hears the answer after it", async () => {
		const events = [null, "EOSE", 21, [], {}, { pubkey: nwc.wallet }, { pubkey: nwc.wallet, tags: null, sig: 1 }];
		const noise = (sub: string) => [
			...events.map((event) => JSON.stringify(["EVENT", sub, event])),
			"not json",
			"{}",
			JSON.stringify([7, sub]),
		];
		const fake = fakeRelay(balance, [], { noise });
		expect(await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 2_000 })).toEqual({ balance: 21_000 });
		fake.relays.close();
	});

	it("takes no answer of another method as the answer to this one", async () => {
		const other = fakeRelay(() => ({ result_type: "get_balance", result: { preimage: "ab", balance: 1 } }));
		await expect(
			askWallet(nwc, "pay_invoice", { invoice: "lnbc1" }, { relays: other.relays, ms: 2_000 }),
		).rejects.toBeInstanceOf(Unanswered);
		other.relays.close();
	});

	it("takes no answer another signed, nor one under the wallet's name it never signed", async () => {
		for (const lie of ["forged", "posed"] as const) {
			const fake = fakeRelay(() => lie);
			const asking = askWallet(nwc, "pay_invoice", { invoice: "lnbc1" }, { relays: fake.relays, ms: 2_000 });
			await expect(asking).rejects.toBeInstanceOf(Unanswered);
			fake.relays.close();
		}
	});

	it("tells a wallet's no, a silence after sending, and a relay never reached apart", async () => {
		const no = fakeRelay(() => ({ error: { code: "INSUFFICIENT_BALANCE", message: "not enough" } }));
		await expect(askWallet(nwc, "pay_invoice", {}, { relays: no.relays, ms: 2_000 })).rejects.toMatchObject({
			constructor: WalletError,
			code: "INSUFFICIENT_BALANCE",
		});
		const silent = fakeRelay(() => "silent");
		await expect(askWallet(nwc, "pay_invoice", {}, { relays: silent.relays, ms: 2_000 })).rejects.toBeInstanceOf(
			Unanswered,
		);
		// a relay's no is not proof nobody passed it on
		const refused = fakeRelay(() => "refused");
		await expect(askWallet(nwc, "pay_invoice", {}, { relays: refused.relays, ms: 2_000 })).rejects.toBeInstanceOf(
			Unanswered,
		);
		const asked: Request[] = [];
		const down = fakeRelay(balance, asked, { down: true });
		await expect(askWallet(nwc, "pay_invoice", {}, { relays: down.relays, ms: 2_000 })).rejects.toBeInstanceOf(
			Unreached,
		);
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
		for (let n = 0; n < 10; n++) await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 2_000 });
		await Promise.all(
			Array.from({ length: 4 }, () => askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 2_000 })),
		);
		expect(opened(fake)).toBe(1);
		fake.relays.close();
	});

	it("close a socket nothing used for a while, and open it again for the next call", async () => {
		const fake = fakeRelay(balance, [], { idle: 40 });
		await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 2_000 });
		await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 2_000 });
		expect(fake.sockets.map(({ open }) => open)).toEqual([true]);
		await new Promise((resolve) => setTimeout(resolve, 120));
		expect(fake.sockets.map(({ open }) => open)).toEqual([false]);
		await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 2_000 });
		expect(fake.sockets.map(({ open }) => open)).toEqual([false, true]);
		fake.relays.close();
	});

	it("wait longer before trying a relay again each time it drops, and ask nothing of it meanwhile", async () => {
		// Date too, from a whole second: a call of 2 s on the real clock may have less than a whole second left to ask in
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
		vi.setSystemTime(Math.ceil(Date.now() / 1_000) * 1_000);
		const asked: Request[] = [];
		const fake = fakeRelay(balance, asked);
		const ask = () => askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 2_000 });
		const settle = async <T>(promise: Promise<T>, ms = 600) => {
			const done = promise.then(
				(value) => ({ value }),
				(error: unknown) => ({ error }),
			);
			await vi.advanceTimersByTimeAsync(ms);
			return done;
		};
		expect(await settle(ask())).toEqual({ value: { balance: 21_000 } });
		fake.down = true;
		fake.drop();
		// waiting for the line to be ready again until the call's clock ends: refused, and never sent
		const sockets = opened(fake);
		expect(await settle(ask(), 2_100)).toMatchObject({ error: expect.any(Unreached) });
		// the wallet's line tries again after the pool's wait, half as long again each time: three tries in nine seconds
		await vi.advanceTimersByTimeAsync(9_000 - 2_100 + 600);
		expect(opened(fake) - sockets).toBe(3);
		expect(asked).toHaveLength(1);
		fake.down = false;
		await vi.advanceTimersByTimeAsync(6_000);
		expect(await settle(ask())).toEqual({ value: { balance: 21_000 } });
		expect(asked).toHaveLength(2);
		fake.relays.close();
	});

	it("let a wallet ask four things at once, and the fifth waits its turn or is never sent", async () => {
		const reasons = (all: PromiseSettledResult<unknown>[]) =>
			all.map((each) => (each.status === "rejected" ? each.reason.constructor : undefined));
		for (const [fifth, sent] of [
			[50, 4],
			[2_500, 5],
		] as const) {
			const asked: Request[] = [];
			const fake = fakeRelay(() => "silent", asked);
			const ask = (ms: number) => askWallet(nwc, "lookup_invoice", {}, { relays: fake.relays, ms });
			const all = await Promise.allSettled([...Array.from({ length: 4 }, () => ask(2_000)), ask(fifth)]);
			expect(reasons(all)).toEqual([...Array(4).fill(Unanswered), sent === 4 ? Unreached : Unanswered]);
			expect(asked).toHaveLength(sent);
			fake.relays.close();
		}
	});

	it("take a relay written two ways as one, in a connection string and in the pool", () => {
		const same = ["wss://relay.example", "wss://relay.example/", "WSS://RELAY.example:443", "wss://Relay.Example/"];
		const token = `${TOKEN}${[...same, "wss://other.example"].map((url) => `&relay=${encodeURIComponent(url)}`).join("")}`;
		expect(nwcOf(token)?.relays).toEqual(["wss://relay.example/", "wss://other.example/"]);
		const relays = new Relays({ WebSocket: fakeRelay(balance).socket });
		const held = same.map((url) => relays.hold(url));
		expect(new Set(held.map((each) => each?.relay)).size).toBe(1);
		expect(relays.held).toEqual(["wss://relay.example/"]);
		relays.close();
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

describe("a wallet's line", () => {
	it("never prints the key it holds, nor what it derived from it", async () => {
		const fake = fakeRelay(balance);
		expect(await askWallet(nwc, "get_balance", {}, { relays: fake.relays, ms: 2_000 })).toEqual({ balance: 21_000 });
		const line = linesOf(fake.relays).get(nwc.client);
		expect(line?.holdsKey).toBe(true);
		const secret = hex(nwc.secret);
		const bytes = [...nwc.secret].slice(0, 4).join(", ");
		for (const printed of [
			JSON.stringify(line),
			inspect(line, { depth: 8, showHidden: true }),
			String(line),
			`${line}`,
			inspect(fake.relays, { depth: 8, showHidden: true }),
		]) {
			expect(printed).not.toContain(secret);
			expect(printed).not.toContain(bytes);
		}
		fake.relays.close();
		expect(line?.holdsKey).toBe(false);
	});
});
