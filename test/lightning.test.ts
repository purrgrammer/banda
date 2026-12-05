/** A Lightning wallet over Nostr Wallet Connect, against a relay and a wallet of the test's own: no network. */
import { randomBytes } from "node:crypto";
import { schnorr } from "@noble/curves/secp256k1.js";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { LIGHTNING_TOOLS, lightningRead, lightningResolve, lightningWrite } from "../src/core/lightning.ts";
import { conversationKey, decrypt44, encrypt44, nwcOf } from "../src/core/nwc.ts";
import { clientKey, type Does, hex, invoice, type Request, relay, TOKEN, walletKey } from "./fixtures/lightning.ts";

/** The same wallet behind two relays: a payment is never sent to the second. */
const TWO = `${TOKEN}&relay=wss%3A%2F%2Fother.example`;

const pay = async (does: Does, asked: Request[] = [], down = false, again = false, of = invoice()) => {
	const { text, isError } = await lightningWrite(TWO, "pay_invoice", { invoice: of }, undefined, {
		open: relay(does, asked, down),
		ms: 60,
		wait: 1,
		again,
	});
	return { ...JSON.parse(text), isError };
};

describe("NIP-44", () => {
	it("reads and writes the official vectors", () => {
		const one = `${"0".repeat(63)}1`;
		const key = conversationKey(
			Buffer.from(one, "hex"),
			hex(schnorr.getPublicKey(Buffer.from(`${"0".repeat(63)}2`, "hex"))),
		);
		expect(hex(key)).toBe("c41c775356fd92eadc63ff5a0dc1da211b268cbea22316767095b2871ea1412d");
		const payload =
			"AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABee0G5VSK0/9YypIObAtDKfYEAjD35uVkHyB0F4DwrcNaCXlCWZKaArsGrY6M9wnuTMxWfp1RTN9Xga8no+kF5Vsb";
		expect(encrypt44(key, "a", Buffer.from(one, "hex"))).toBe(payload);
		expect(decrypt44(key, payload)).toBe("a");
	});

	it("gives back any text, and nothing once a byte of it changed", () => {
		const key = new Uint8Array(randomBytes(32));
		fc.assert(
			fc.property(fc.string({ minLength: 1, maxLength: 600, unit: "grapheme" }), fc.nat(), (text, at) => {
				const payload = encrypt44(key, text);
				expect(decrypt44(key, payload)).toBe(text);
				const bytes = Buffer.from(payload, "base64");
				bytes[at % bytes.length] = (bytes[at % bytes.length] ?? 0) ^ 1;
				expect(() => decrypt44(key, bytes.toString("base64"))).toThrow();
			}),
		);
	});
});

describe("a connection string", () => {
	it("names its wallet, and is refused with no relay over TLS or no whole key", () => {
		expect(nwcOf(TOKEN)).toMatchObject({ wallet: walletKey, client: clientKey, relays: ["wss://relay.example"] });
		expect(nwcOf(TOKEN.replace("wss", "ws"))).toBeUndefined();
		expect(nwcOf(TOKEN.slice(0, -1))).toBeUndefined();
	});
});

describe("a payment", () => {
	it("is paid when the wallet says so", async () => {
		const asked: Request[] = [];
		const done = await pay(() => ({ result: { preimage: "ab", fees_paid: 1200 } }), asked);
		expect(done).toEqual({ state: "paid", amount: 1500, fee: 2, isError: false });
		expect(asked.map(({ method }) => method)).toEqual(["pay_invoice"]);
	});

	it("is asked for once, whatever the wallet does after, and only the wallet's own word settles it", async () => {
		const settled = { result: { state: "settled", fees_paid: 0 } };
		const missing = { error: { code: "NOT_FOUND", message: "no such payment" } };
		const no = { error: { code: "INSUFFICIENT_BALANCE", message: "not enough" } };
		const failed = { error: { code: "PAYMENT_FAILED", message: "in flight, or no route" } };
		const going = { result: { state: "pending" } };
		for (const [paying, looking, state] of [
			// it paid and its answer was lost
			["silent", settled, "paid"],
			["silent", missing, "unknown"],
			["silent", "silent", "unknown"],
			["silent", going, "unknown"],
			["refused", settled, "paid"],
			["refused", missing, "unknown"],
			[{ result: null }, missing, "unknown"],
			[failed, missing, "not_paid"],
			[failed, going, "unknown"],
			[failed, "silent", "unknown"],
			[no, "silent", "not_paid"],
			["silent", { result: { state: "failed" } }, "not_paid"],
			// anyone may write to a relay
			["forged", "forged", "unknown"],
			[no, missing, "not_paid"],
			// a run again after a crash: the wallet refuses what it paid before
			[no, settled, "paid"],
			[{ error: { code: "INTERNAL", message: "?" } }, missing, "unknown"],
		] as const) {
			const asked: Request[] = [];
			const done = await pay(({ method }) => (method === "pay_invoice" ? paying : looking), asked);
			expect([paying, looking, done.state]).toEqual([paying, looking, state]);
			expect(done.isError).toBe(state !== "paid");
			expect(asked.filter(({ method }) => method === "pay_invoice")).toHaveLength(1);
		}
	});

	it("asks the wallet first when an earlier run may have paid, and sends nothing until it knows", async () => {
		const old = invoice(1_600_000_000);
		for (const [looking, of, state, sent] of [
			[{ result: { state: "settled" } }, old, "paid", 0],
			["silent", old, "unknown", 0],
			["silent", undefined, "unknown", 0],
			[{ result: { state: "pending" } }, undefined, "unknown", 0],
			[{ error: { code: "NOT_FOUND", message: "none" } }, old, "not_paid", 0],
			[{ error: { code: "NOT_FOUND", message: "none" } }, undefined, "paid", 1],
		] as const) {
			const asked: Request[] = [];
			const does: Does = ({ method }) => (method === "pay_invoice" ? { result: { preimage: "ab" } } : looking);
			const done = await pay(does, asked, false, true, of);
			expect([looking, done.state]).toEqual([looking, state]);
			expect(done.amount).toBe(1500);
			expect(asked.filter(({ method }) => method === "pay_invoice")).toHaveLength(sent);
		}
		expect(await pay(() => "silent", [], true, true)).toMatchObject({ state: "unknown" });
	});

	it("is never what approving another tool does", async () => {
		const asked: Request[] = [];
		const open = relay(() => ({ result: { state: "pending" } }), asked);
		for (const tool of LIGHTNING_TOOLS.map(({ name }) => name).filter((name) => name !== "pay_invoice")) {
			const args = { invoice: invoice(), amount_in_sats: 5 };
			await lightningWrite(TOKEN, tool, args, undefined, { open });
			expect(await lightningResolve(TOKEN, tool, args, undefined, { open })).toEqual({});
		}
		expect(asked.map(({ method }) => method)).not.toContain("pay_invoice");
	});

	it("is not paid when no relay took it", async () => {
		const asked: Request[] = [];
		expect(await pay(() => "silent", asked, true)).toMatchObject({ state: "not_paid" });
		expect(asked).toEqual([]);
	});

	it("drafts nothing for an invoice that cannot be paid, and needs no balance to draft", async () => {
		const resolve = (args: Record<string, unknown>, does: Does = () => "silent") =>
			lightningResolve(TOKEN, "pay_invoice", args, undefined, { open: relay(does), ms: 60 });
		await expect(resolve({ invoice: invoice(1_600_000_000) })).rejects.toThrow("expired");
		await expect(resolve({ invoice: "lnbc1nothing" })).rejects.toThrow("not a whole");
		await expect(resolve({ invoice: invoice(), amount_in_sats: 2 })).rejects.toThrow("1500");
		expect(await resolve({ invoice: invoice() })).toEqual({ _balance: null });
		expect(await resolve({ invoice: invoice() }, () => ({ result: { balance: 5_999 } }))).toEqual({ _balance: 5 });
	});
});

describe("a read", () => {
	it("says what moved, in sats, and leaves out what never did", async () => {
		const transactions = [
			{ type: "outgoing", state: "settled", amount: 1_500_100, description: " Tickets ", settled_at: 5 },
			{ type: "outgoing", state: "failed", amount: 9_000 },
			{ type: "incoming", amount: 2_999, created_at: 4 },
		];
		const { text } = await lightningRead(TOKEN, "list_payments", {}, undefined, {
			open: relay(() => ({ result: { transactions } })),
		});
		expect(JSON.parse(text).payments).toEqual([
			{ direction: "out", amount: 1501, note: "Tickets", at: 5000 },
			{ direction: "in", amount: 2, at: 4000 },
		]);
	});
});
