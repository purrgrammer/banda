/**
 * A wallet's line (`nwc.ts`): one subscription for every call, ready before anything is sent, and the key's bytes held
 * only while it lives. Against a relay and a wallet of the test's own, on a fake clock: no network.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NostrEvent } from "applesauce-core/helpers";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetCredentials, keepCredentials } from "../src/core/connections.ts";
import {
	askWallet,
	CONNECT_MS,
	endWallet,
	type LineState,
	linesOf,
	MAX_LINES,
	type Nwc,
	nwcOf,
	QUIET_MS,
	Unanswered,
	Unreached,
	WalletError,
} from "../src/core/nwc.ts";
import { type Does, type FakeRelay, fakeRelay, hex, type Request, TOKEN } from "./fixtures/lightning.ts";
import { pbtRuns, pbtTimeout } from "./pbt.ts";

const nwc = () => nwcOf(TOKEN) as Nwc;
const balance: Does = () => ({ result: { balance: 21_000 } });
/** The frames of `type` the daemon sent the relay, over every socket. */
const sent = (fake: FakeRelay, type: string) =>
	fake.sockets.flatMap(({ frames }) => frames).filter(([each]) => each === type).length;
const lineOf = (fake: FakeRelay) => linesOf(fake.relays).get(nwc().client);

/**
 * A fake clock, Date included, so a quiet socket can be minutes old in no time. It starts on a whole second, so a
 * call's whole seconds before its request expires are known: a call of 2 s leaves the wallet 2 s, less what it waited.
 */
function clock() {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
	vi.setSystemTime(Math.ceil(Date.now() / 1_000) * 1_000);
	return {
		/** `promise`'s end, with the clock run `ms` on. */
		async settle<T>(promise: Promise<T>, ms = 2_500) {
			const done = promise.then(
				(value) => ({ value }) as { value: T; error?: undefined },
				(error: unknown) => ({ error }) as { error: unknown; value?: undefined },
			);
			await vi.advanceTimersByTimeAsync(ms);
			return done;
		},
	};
}

afterEach(() => {
	vi.useRealTimers();
});

describe("a wallet's line", () => {
	it("sends nothing until it is ready, and a call it never got ready for is Unreached with no EVENT sent", async () => {
		const { settle } = clock();
		// the relay takes longer to give what it stored than the call has
		const fake = fakeRelay(balance, [], { lag: 5_000 });
		const told = await settle(askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 2_000 }));
		expect(told.error).toBeInstanceOf(Unreached);
		expect(sent(fake, "REQ")).toBe(1);
		expect(sent(fake, "EVENT")).toBe(0);
		expect(lineOf(fake)?.state).toBe("connecting");
		// once it is, the next call goes out at once
		await vi.advanceTimersByTimeAsync(5_000);
		expect(lineOf(fake)?.state).toBe("ready");
		expect((await settle(askWallet(nwc(), "get_balance", {}, { relays: fake.relays, ms: 2_000 }))).value).toEqual({
			balance: 21_000,
		});
		expect(sent(fake, "REQ")).toBe(1);
		fake.relays.close();
	});

	it("never sends a request with less than a whole second left before it expires: the call is Unreached", async () => {
		const { settle } = clock();
		// ready after 1.1 s of a 2 s call: 0.9 s left before the second its request would expire in
		const late = fakeRelay(balance, [], { lag: 1_100 });
		const told = await settle(askWallet(nwc(), "pay_invoice", {}, { relays: late.relays, ms: 2_000 }));
		expect(told.error).toBeInstanceOf(Unreached);
		expect(lineOf(late)?.state).toBe("ready");
		expect(sent(late, "EVENT")).toBe(0);
		late.relays.close();
		// ready, and the check of a quiet socket is answered, but late: past the last whole second, so nothing is sent
		const slow = fakeRelay(balance, [], {});
		await settle(askWallet(nwc(), "get_balance", {}, { relays: slow.relays, ms: 2_000 }));
		await vi.advanceTimersByTimeAsync(QUIET_MS + 1_000);
		slow.onFrame = ([type, id]) => {
			if (type !== "REQ") return;
			slow.mute = true;
			setTimeout(() => {
				slow.mute = false;
				slow.sockets.at(-1)?.say(["EOSE", id]);
			}, 1_200);
		};
		const probed = await settle(askWallet(nwc(), "pay_invoice", {}, { relays: slow.relays, ms: 2_000 }));
		expect(probed.error).toBeInstanceOf(Unreached);
		expect(sent(slow, "REQ")).toBe(2);
		expect(sent(slow, "EVENT")).toBe(1);
		expect(lineOf(slow)?.state).toBe("ready");
		slow.relays.close();
	});

	it("is Unreached when the relay dropped before the request went out", async () => {
		const { settle } = clock();
		const asked: Request[] = [];
		const fake = fakeRelay(balance, asked);
		await settle(askWallet(nwc(), "get_balance", {}, { relays: fake.relays, ms: 2_000 }));
		fake.down = true;
		fake.drop();
		const told = await settle(askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 2_000 }));
		expect(told.error).toBeInstanceOf(Unreached);
		expect(asked.map(({ method }) => method)).toEqual(["get_balance"]);
		expect(sent(fake, "EVENT")).toBe(1);
		fake.relays.close();
	});

	it("is Unanswered when the relay dropped between sending and the answer, and nothing came back", async () => {
		const { settle } = clock();
		const fake = fakeRelay(() => "silent");
		fake.onFrame = ([type]) => {
			if (type !== "EVENT") return;
			fake.down = true;
			queueMicrotask(() => fake.drop());
		};
		const told = await settle(askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 2_000 }), 3_000);
		expect(told.error).toBeInstanceOf(Unanswered);
		expect(sent(fake, "EVENT")).toBe(1);
		fake.relays.close();
	});

	it("subscribes again after a drop, and hears the answer that came while nobody listened, by its id", async () => {
		const { settle } = clock();
		const fake = fakeRelay(() => "silent");
		fake.onFrame = (frame) => {
			if (frame[0] !== "EVENT") return;
			const request = frame[1] as NostrEvent;
			fake.onFrame = undefined;
			queueMicrotask(() => {
				fake.drop();
				// the wallet answers while the daemon's socket is down: only the relay keeps it
				fake.answer(request, { result: { preimage: "ab", fees_paid: 0 } });
			});
		};
		const told = await settle(askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 10_000 }), 5_000);
		expect(told.value).toEqual({ preimage: "ab", fees_paid: 0 });
		const reqs = fake.sockets.flatMap(({ frames }) => frames).filter(([type]) => type === "REQ");
		expect(reqs).toHaveLength(2);
		const request = fake.requests[0] as NostrEvent;
		expect(reqs[1]?.slice(2)).toContainEqual(expect.objectContaining({ "#e": [request.id] }));
		expect(fake.sockets).toHaveLength(2);
		fake.relays.close();
	});

	it("shares one subscription between calls at once, and gives each its own answer", async () => {
		const { settle } = clock();
		const fake = fakeRelay(({ method }) => ({ result: { method } }));
		const both = Promise.all(
			["get_balance", "get_info", "list_transactions"].map((method) =>
				askWallet(nwc(), method, {}, { relays: fake.relays, ms: 2_000 }),
			),
		);
		expect((await settle(both)).value).toEqual([
			{ method: "get_balance" },
			{ method: "get_info" },
			{ method: "list_transactions" },
		]);
		expect(sent(fake, "REQ")).toBe(1);
		expect(sent(fake, "EVENT")).toBe(3);
		fake.relays.close();
	});

	it("asks the wallet how it reads and opens its subscription once: a second call sends its EVENT and nothing else", async () => {
		const { settle } = clock();
		const fake = fakeRelay(balance);
		await settle(askWallet(nwc(), "get_balance", {}, { relays: fake.relays, ms: 2_000 }));
		const frames = fake.sockets.flatMap(({ frames }) => frames).length;
		await settle(askWallet(nwc(), "get_balance", {}, { relays: fake.relays, ms: 2_000 }));
		const after = fake.sockets.flatMap(({ frames }) => frames).slice(frames);
		expect(after.map(([type]) => type)).toEqual(["EVENT"]);
		fake.relays.close();
	});

	it("takes a wallet's new info for the next request, and reads the answer to one under way as it was asked", async () => {
		const { settle } = clock();
		const fake = fakeRelay(() => "silent");
		const scheme = (n: number) => fake.requests[n]?.tags.find(([name]) => name === "encryption")?.[1];
		const first = askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 5_000 });
		await vi.advanceTimersByTimeAsync(10);
		expect(scheme(0)).toBe("nip44_v2");
		fake.inform("nip04");
		await vi.advanceTimersByTimeAsync(10);
		const second = askWallet(nwc(), "lookup_invoice", {}, { relays: fake.relays, ms: 5_000 });
		await vi.advanceTimersByTimeAsync(10);
		expect(scheme(1)).toBe("nip04");
		fake.answer(fake.requests[0] as NostrEvent, { result: { preimage: "ab" } });
		fake.answer(fake.requests[1] as NostrEvent, { result: { state: "settled" } });
		expect((await settle(first)).value).toEqual({ preimage: "ab" });
		expect((await settle(second)).value).toEqual({ state: "settled" });
		fake.relays.close();
	});

	it("tells a wallet's no apart, and ignores another's answer, one under its name it never signed, and a repeat", async () => {
		const { settle } = clock();
		let n = 0;
		const fake = fakeRelay(() => {
			n += 1;
			if (n === 1) return { error: { code: "INSUFFICIENT_BALANCE", message: "not enough" } };
			return n === 2 ? "forged" : "posed";
		});
		const no = await settle(askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 2_000 }));
		expect(no.error).toBeInstanceOf(WalletError);
		for (let k = 0; k < 2; k++)
			expect(
				(await settle(askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 2_000 }))).error,
			).toBeInstanceOf(Unanswered);
		// the first answer, given again, settles nothing that is under way
		const again = askWallet(nwc(), "get_balance", {}, { relays: fake.relays, ms: 2_000 });
		fake.answer(fake.requests[0] as NostrEvent, { result: { balance: 1 } });
		expect((await settle(again)).error).toBeInstanceOf(Unanswered);
		fake.relays.close();
	});

	it("checks a socket quiet for a while before it sends, and one that does not answer is Unreached, with nothing sent", async () => {
		const { settle } = clock();
		const asked: Request[] = [];
		const fake = fakeRelay(balance, asked);
		await settle(askWallet(nwc(), "get_balance", {}, { relays: fake.relays, ms: 2_000 }));
		// quiet, and alive: one cheap REQ, then the request
		await vi.advanceTimersByTimeAsync(QUIET_MS + 1_000);
		const reqs = sent(fake, "REQ");
		expect((await settle(askWallet(nwc(), "get_balance", {}, { relays: fake.relays, ms: 5_000 }))).value).toBeDefined();
		expect(sent(fake, "REQ")).toBe(reqs + 1);
		// quiet, and mute: the socket only looks open
		await vi.advanceTimersByTimeAsync(QUIET_MS + 1_000);
		fake.mute = true;
		const told = await settle(askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 5_000 }), 6_000);
		expect(told.error).toBeInstanceOf(Unreached);
		expect(asked).toHaveLength(2);
		expect(sent(fake, "EVENT")).toBe(2);
		// the pool let that socket go, and the next one the line opened while the relay was still mute; once the relay
		// speaks again, a new socket is ready
		fake.mute = false;
		await vi.advanceTimersByTimeAsync(CONNECT_MS + 2_000);
		expect(fake.sockets.map(({ open }) => open)).toEqual([false, false, true]);
		expect(lineOf(fake)?.state).toBe("ready");
		fake.relays.close();
	});

	it("passes over what a relay sends malformed, on the same socket, and the call under way still hears its answer", async () => {
		const { settle } = clock();
		const fake = fakeRelay(() => "silent");
		const asking = askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 8_000 });
		await vi.advanceTimersByTimeAsync(10);
		const states: string[] = [];
		const watch = setInterval(() => states.push(...(lineOf(fake)?.states ?? [])), 1);
		for (const frame of [
			(id: string) => ["EVENT", id, null],
			(id: string) => ["EVENT", id, "text"],
			(id: string) => ["EVENT", id, [1, 2]],
			(id: string) => ["EVENT", id, { kind: 23195, pubkey: 7 }],
			(id: string) => ["EVENT", id],
			(id: string) => [7, id],
			() => "not json",
			() => "{}",
		])
			fake.junk(frame);
		await vi.advanceTimersByTimeAsync(10);
		fake.answer(fake.requests[0] as NostrEvent, { result: { preimage: "ab" } });
		expect((await settle(asking, 5_000)).value).toEqual({ preimage: "ab" });
		clearInterval(watch);
		expect(sent(fake, "EVENT")).toBe(1);
		// the pool's sockets drop what is malformed before applesauce reads it: the line never left ready, nor its socket
		expect(new Set(states)).toEqual(new Set(["ready"]));
		expect(sent(fake, "REQ")).toBe(1);
		expect(fake.sockets).toHaveLength(1);
		expect(lineOf(fake)?.state).toBe("ready");
		fake.relays.close();
	});

	it("is left as it was by a call that was stopped", async () => {
		const { settle } = clock();
		const fake = fakeRelay(() => "silent");
		const stop = new AbortController();
		const asking = askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 5_000, signal: stop.signal });
		await vi.advanceTimersByTimeAsync(10);
		stop.abort();
		expect((await settle(asking)).error).toBeInstanceOf(Unanswered);
		expect(lineOf(fake)?.state).toBe("ready");
		const before = new AbortController();
		before.abort();
		const never = await settle(
			askWallet(nwc(), "pay_invoice", {}, { relays: fake.relays, ms: 5_000, signal: before.signal }),
		);
		expect(never.error).toBeInstanceOf(Unreached);
		expect(sent(fake, "EVENT")).toBe(1);
		expect(sent(fake, "REQ")).toBe(1);
		expect(lineOf(fake)?.state).toBe("ready");
		fake.relays.close();
	});

	it("closes after a while with nothing asked, and zeroes the key's bytes it held", async () => {
		const { settle } = clock();
		const fake = fakeRelay(balance, [], { idle: 1_000 });
		await settle(askWallet(nwc(), "get_balance", {}, { relays: fake.relays, ms: 2_000 }), 50);
		const line = lineOf(fake);
		expect(line?.holdsKey).toBe(true);
		await vi.advanceTimersByTimeAsync(1_500);
		expect(line?.state).toBe("closed");
		expect(line?.holdsKey).toBe(false);
		expect(lineOf(fake)).toBeUndefined();
		expect(sent(fake, "CLOSE")).toBe(1);
		// the next call opens another
		expect((await settle(askWallet(nwc(), "get_balance", {}, { relays: fake.relays, ms: 2_000 }))).value).toBeDefined();
		expect(lineOf(fake)).not.toBe(line);
		fake.relays.close();
	});

	it("closes when the owner removes the wallet or gives it another connection string, and when the daemon stops", async () => {
		const { settle } = clock();
		const home = await mkdtemp(join(tmpdir(), "banda-line-"));
		try {
			const fake = fakeRelay(balance);
			const ask = () => settle(askWallet(nwc(), "get_balance", {}, { relays: fake.relays, ms: 2_000 }));
			await ask();
			const first = lineOf(fake);
			await keepCredentials(home, "lightning", "wallet", { url: "https://nwc.dev/", key: TOKEN });
			expect(first?.state).toBe("ready");
			await forgetCredentials(home, "lightning");
			expect(first?.state).toBe("closed");
			expect(first?.holdsKey).toBe(false);
			await ask();
			const second = lineOf(fake);
			await keepCredentials(home, "lightning", "wallet", { url: "https://nwc.dev/", key: TOKEN });
			await keepCredentials(home, "lightning", "wallet", {
				url: "https://nwc.dev/",
				key: `${TOKEN}&relay=wss://b.example`,
			});
			expect(second?.state).toBe("closed");
			await ask();
			const third = lineOf(fake);
			fake.relays.close();
			expect(third?.state).toBe("closed");
			expect(third?.holdsKey).toBe(false);
			endWallet("not a connection string");
		} finally {
			await rm(home, { recursive: true, force: true });
		}
	});

	it("holds sixteen wallets at most, letting the least used one nothing is asking go for a new one", () => {
		const fake = fakeRelay(balance);
		const lines = linesOf(fake.relays);
		const token = (n: number) => TOKEN.replace(/secret=[0-9a-f]+/, `secret=${hex(new Uint8Array(32).fill(n + 1))}`);
		const held = Array.from({ length: MAX_LINES }, (_, n) => lines.line(nwcOf(token(n)) as Nwc));
		expect(held.every(Boolean)).toBe(true);
		const next = lines.line(nwcOf(token(MAX_LINES)) as Nwc);
		expect(next).toBeDefined();
		expect(held[0]?.state).toBe("closed");
		expect(held[0]?.holdsKey).toBe(false);
		expect(lines.all).toHaveLength(MAX_LINES);
		fake.relays.close();
		expect(lines.all).toHaveLength(0);
	});
});

describe("a line under any sequence of calls, drops, stops and time", () => {
	type Step =
		| { kind: "call"; does: "answer" | "silent" | "refused" | "no"; ms: number }
		| { kind: "drop"; down: boolean }
		| { kind: "up" }
		| { kind: "mute"; on: boolean }
		| { kind: "abort" }
		| { kind: "wait"; ms: number }
		| { kind: "remove" };
	const step = fc.oneof(
		fc.record({
			kind: fc.constant("call" as const),
			does: fc.constantFrom("answer" as const, "silent" as const, "refused" as const, "no" as const),
			ms: fc.integer({ min: 50, max: 8_000 }),
		}),
		fc.record({ kind: fc.constant("drop" as const), down: fc.boolean() }),
		fc.record({ kind: fc.constant("up" as const) }),
		fc.record({ kind: fc.constant("mute" as const), on: fc.boolean() }),
		fc.record({ kind: fc.constant("abort" as const) }),
		fc.record({ kind: fc.constant("wait" as const), ms: fc.integer({ min: 0, max: 20_000 }) }),
		fc.record({ kind: fc.constant("remove" as const) }),
	);

	it(
		"sends only when ready, settles each call once, sends nothing for an Unreached one, and leaves no key behind",
		async () => {
			await fc.assert(
				fc.asyncProperty(fc.array(step, { maxLength: 25 }), async (steps) => {
					clock();
					const plans = new Map<number, Step & { kind: "call" }>();
					const asked: Request[] = [];
					const fake = fakeRelay(({ params }) => {
						const plan = plans.get(Number(params.n));
						if (plan?.does === "silent" || plan?.does === "refused") return plan.does;
						if (plan?.does === "no") return { error: { code: "OTHER", message: "no" } };
						return { result: { n: params.n } };
					}, asked);
					const lines = linesOf(fake.relays);
					const wrong: string[] = [];
					// every EVENT goes out by a route that is ready, at that moment
					lines.onSend = (_line, _url, state: LineState) => {
						if (state !== "ready") wrong.push(`sent while ${state}`);
					};
					fake.onFrame = ([type]) => {
						const states = lines.all.flatMap((line) => line.states);
						if (type === "EVENT" && !states.includes("ready")) wrong.push(`EVENT with ${states.join()}`);
					};
					const seen: { n: number; settled: number; outcome?: unknown; stop: AbortController }[] = [];
					const keys: { holdsKey: boolean; state: LineState }[] = [];
					for (const each of steps) {
						if (each.kind === "call") {
							const n = seen.length;
							plans.set(n, each);
							const call = { n, settled: 0, stop: new AbortController() } as (typeof seen)[number];
							seen.push(call);
							askWallet(
								nwc(),
								"get_balance",
								{ n },
								{ relays: fake.relays, ms: each.ms, signal: call.stop.signal },
							).then(
								(value) => {
									call.settled += 1;
									call.outcome = value;
								},
								(error: unknown) => {
									call.settled += 1;
									call.outcome = error;
								},
							);
							const line = lineOf(fake);
							if (line !== undefined) keys.push(line);
						}
						if (each.kind === "drop") {
							fake.down = each.down;
							fake.drop();
						}
						if (each.kind === "up") fake.down = false;
						if (each.kind === "mute") fake.mute = each.on;
						if (each.kind === "abort") seen.at(-1)?.stop.abort();
						if (each.kind === "remove") endWallet(TOKEN);
						await vi.advanceTimersByTimeAsync(each.kind === "wait" ? each.ms : 1);
					}
					// every call's clock runs out
					await vi.advanceTimersByTimeAsync(10_000);
					fake.relays.close();
					await vi.advanceTimersByTimeAsync(1);
					vi.useRealTimers();
					expect(wrong).toEqual([]);
					for (const call of seen) {
						expect(call.settled, `call ${call.n}`).toBe(1);
						const plan = plans.get(call.n);
						const outcome = call.outcome;
						const reached = asked.filter(({ params }) => params.n === call.n).length;
						// Unreached if and only if no EVENT went out
						expect(reached, `call ${call.n}: ${String(outcome)}`).toBe(outcome instanceof Unreached ? 0 : 1);
						if (outcome instanceof WalletError) expect(plan?.does).toBe("no");
						if (!(outcome instanceof Error)) expect(outcome).toEqual({ n: call.n });
					}
					for (const line of keys) {
						expect(line.state).toBe("closed");
						expect(line.holdsKey).toBe(false);
					}
				}),
				{ numRuns: pbtRuns(60) },
			);
		},
		pbtTimeout(60_000),
	);
});
