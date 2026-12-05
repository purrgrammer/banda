/**
 * Lightning wallets: what an agent may do with one the owner connected by its Nostr Wallet Connect string (`nwc.ts`).
 * Everything it reads is in sats. A payment always asks the owner, shows what the invoice itself says, and says one of
 * three things after: paid, not paid, or that nobody knows, which is never taken for either.
 */
import { invoiceOf, noteOf } from "./bolt11.ts";
import type { McpResult, McpTool } from "./mcp.ts";
import { Unauthorized } from "./mcp.ts";
import { type Asking, askWallet, type Nwc, nwcOf, Unreached, WalletError } from "./nwc.ts";

const INVOICE = { type: "string", minLength: 20, maxLength: 4000, description: "The Lightning invoice, lnbc…" };
const AMOUNT = { type: "integer", minimum: 1, maximum: 2_100_000_000_000_000 };

const tool = (
	name: string,
	description: string,
	properties: Record<string, unknown> = {},
	required: string[] = [],
): McpTool => ({
	name,
	description,
	inputSchema: { type: "object", properties, ...(required.length ? { required } : {}) },
	readOnlyHint: name !== "pay_invoice",
});

const SHOWN = "The owner sees it as a card, so do not repeat the figures in your answer.";

export const LIGHTNING_TOOLS: McpTool[] = [
	tool("get_balance", `Read what the wallet holds, in sats. ${SHOWN}`),
	tool("list_payments", `Read the wallet's latest payments, in and out, newest first. ${SHOWN}`, {
		limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 10" },
	}),
	tool("lookup_invoice", "Read whether an invoice was paid.", { invoice: INVOICE }, ["invoice"]),
	tool(
		"make_invoice",
		"Make an invoice that pays this wallet, to give to whoever pays it. It spends nothing.",
		{
			amount_in_sats: AMOUNT,
			note: { type: "string", maxLength: 200, description: "What it is for: whoever pays it reads this" },
		},
		["amount_in_sats"],
	),
	tool(
		"pay_invoice",
		"Pay a Lightning invoice. Always asks the owner, who sees the amount and the note the invoice holds. If it answers that nobody knows whether it was paid, use lookup_invoice; never pay again.",
		{
			invoice: INVOICE,
			amount_in_sats: { ...AMOUNT, description: "Only for an invoice that says no amount" },
		},
		["invoice"],
	),
];

export type Payment = {
	readonly direction: "in" | "out";
	readonly amount: number;
	readonly note?: string;
	/** When it settled, or was made (ms). */
	readonly at?: number;
};

/** A payment's end: paid, not paid, or nobody knows. */
export type Outcome = {
	readonly state: "paid" | "not_paid" | "unknown";
	readonly amount: number;
	readonly fee?: number;
	readonly why?: string;
};

type Json = { readonly [key: string]: unknown };
const record = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});
const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
/** Millisats as sats: what is held rounds down, what is spent rounds up. */
const held = (msats: number) => Math.floor(msats / 1000);
const spent = (msats: number) => Math.ceil(msats / 1000);

const answer = (value: object, isError = false): McpResult => ({ text: JSON.stringify(value), isError });

function wallet(token: string): Nwc {
	const found = nwcOf(token);
	if (found === undefined) throw new Error("that is not a whole Nostr Wallet Connect string");
	return found;
}

/** What went wrong with a read, for the agent; a connection the wallet no longer knows signs in again. */
function refused(error: unknown): McpResult {
	if (error instanceof WalletError) {
		if (error.code === "UNAUTHORIZED") throw new Unauthorized("the wallet no longer takes this connection");
		return answer({ error: error.message, code: error.code }, true);
	}
	throw error;
}

function paymentOf(value: unknown): Payment[] {
	const { type, state, amount, description, settled_at, created_at } = record(value);
	const msats = number(amount);
	// one that never went through moved nothing
	if (msats === undefined || state === "failed" || state === "expired" || state === "pending") return [];
	const out = type === "outgoing";
	const at = number(settled_at) ?? number(created_at);
	const note = typeof description === "string" ? noteOf(description) : "";
	return [
		{
			direction: out ? "out" : "in",
			amount: out ? spent(msats) : held(msats),
			...(note === "" ? {} : { note }),
			...(at === undefined ? {} : { at: at * 1000 }),
		},
	];
}

export async function lightningRead(
	token: string,
	name: string,
	args: Record<string, unknown>,
	signal?: AbortSignal,
	asking: Omit<Asking, "signal"> = {},
): Promise<McpResult> {
	const nwc = wallet(token);
	const ask = async (method: string, params: object) =>
		record(await askWallet(nwc, method, params, { ...asking, signal }));
	try {
		switch (name) {
			// whose connection it is: proven by any answer of the wallet's, and one for each connection string
			case "identify":
				await ask("get_info", {}).catch((error: unknown) => {
					if (!(error instanceof WalletError) || error.code === "UNAUTHORIZED") throw error;
				});
				return answer({ id: nwc.client.slice(0, 32) });
			case "get_balance": {
				const balance = number((await ask("get_balance", {})).balance);
				if (balance === undefined) return answer({ error: "the wallet did not say its balance" }, true);
				return answer({ balance: held(balance) });
			}
			case "list_payments": {
				const { transactions } = await ask("list_transactions", { limit: number(args.limit) ?? 10 });
				return answer({ payments: (Array.isArray(transactions) ? transactions : []).flatMap(paymentOf) });
			}
			case "lookup_invoice": {
				const found = await ask("lookup_invoice", { invoice: args.invoice });
				return answer({
					state: stateOf(found),
					...(number(found.amount) === undefined ? {} : { amount: held(number(found.amount) ?? 0) }),
				});
			}
			case "make_invoice": {
				const amount = number(args.amount_in_sats);
				if (amount === undefined) return answer({ error: "give amount_in_sats" }, true);
				const made = await ask("make_invoice", {
					amount: amount * 1000,
					...(typeof args.note === "string" ? { description: args.note } : {}),
				});
				return answer({ invoice: made.invoice });
			}
			default:
				return answer({ error: `there is no tool named ${name}` }, true);
		}
	} catch (error) {
		return refused(error);
	}
}

const stateOf = (found: Json): string =>
	typeof found.state === "string" ? found.state : (number(found.settled_at) ?? 0) > 0 ? "settled" : "pending";

/** What an invoice asks for, and why it cannot be paid, when it cannot. */
function payable(
	args: Record<string, unknown>,
	now = Date.now(),
): { readonly amount: number; readonly open: boolean; readonly refused?: string } {
	const invoice = invoiceOf(args.invoice);
	const given = number(args.amount_in_sats);
	const amount = invoice?.amount ?? given ?? 0;
	const open = invoice?.amount === undefined;
	const refused = (why: string) => ({ amount, open, refused: why });
	if (invoice === undefined) return refused("That is not a whole Lightning invoice.");
	if (invoice.expires <= now) return refused("That invoice expired: ask for a new one.");
	if (!open && given !== undefined && given !== amount)
		return refused(`The invoice asks for ${amount} sats: leave amount_in_sats out.`);
	return amount === 0 ? refused("The invoice says no amount: give amount_in_sats.") : { amount, open };
}

/** How long a wallet has to find a route and pay. */
const PAY_MS = 90_000;
/** The looks at a payment nobody answered for, and the time between them. */
const LOOKS = 3;
const LOOK_MS = 2_000;

/** The wallet's refusals that come before it tries: nothing was sent, whatever its record can say. */
const UNTRIED = new Set([
	"INSUFFICIENT_BALANCE",
	"QUOTA_EXCEEDED",
	"RESTRICTED",
	"UNAUTHORIZED",
	"RATE_LIMITED",
	"NOT_IMPLEMENTED",
	"UNSUPPORTED_ENCRYPTION",
]);

/**
 * Pay an invoice, once. `again`, an earlier run of this payment may have sent it: the wallet is asked what became of it
 * before anything is sent. Only the wallet's own word makes it paid or not paid; anything else is unknown.
 */
export async function lightningPay(
	token: string,
	args: Record<string, unknown>,
	signal?: AbortSignal,
	asking: Omit<Asking, "signal"> & { readonly wait?: number; readonly again?: boolean } = {},
): Promise<McpResult> {
	const { amount, open, refused: unpayable } = payable(args);
	const nwc = wallet(token);
	const { wait = LOOK_MS, again = false, ...rest } = asking;
	const done = (outcome: Omit<Outcome, "amount">) =>
		answer({ ...outcome, amount } satisfies Outcome, outcome.state !== "paid");
	const paid = (result: Json) => {
		const fee = number(result.fees_paid);
		return done({ state: "paid", ...(fee === undefined ? {} : { fee: spent(fee) }) });
	};
	const unknown = () =>
		done({ state: "unknown", why: "The wallet did not say whether it paid. Look the invoice up; do not pay again." });

	/** What the wallet's record says became of it: its payment, failed, missing, still going, or no answer. */
	const look = async (): Promise<Json | "failed" | "missing" | "going" | "silent"> => {
		try {
			const found = record(await askWallet(nwc, "lookup_invoice", { invoice: args.invoice }, { ...rest, signal }));
			const state = stateOf(found);
			return state === "settled" ? found : state === "failed" ? "failed" : "going";
		} catch (error) {
			return error instanceof WalletError && error.code === "NOT_FOUND" ? "missing" : "silent";
		}
	};
	/** Looks until one of `enough` or a payment is found, a few times; the last look's word. */
	const looks = async (...enough: readonly unknown[]) => {
		let found = await look();
		for (let n = 1; n < LOOKS && typeof found === "string" && !enough.includes(found) && !signal?.aborted; n++) {
			await new Promise((next) => setTimeout(next, wait));
			found = await look();
		}
		return found;
	};

	if (again) {
		const found = await looks("failed", "missing");
		if (typeof found !== "string") return paid(found);
		if (found === "going" || found === "silent") return unknown();
	}
	if (unpayable !== undefined) return done({ state: "not_paid", why: unpayable });
	let no: WalletError | undefined;
	try {
		const result = record(
			await askWallet(
				nwc,
				"pay_invoice",
				{ invoice: args.invoice, ...(open ? { amount: amount * 1000 } : {}) },
				{ ms: PAY_MS, ...rest, signal },
			),
		);
		// the preimage is what proves it; without one the wallet's record says
		if (typeof result.preimage === "string" && result.preimage !== "") return paid(result);
	} catch (error) {
		if (error instanceof Unreached) return done({ state: "not_paid", why: "The wallet could not be reached." });
		if (error instanceof WalletError) no = error;
	}
	// no answer, or a no that a payment still going would also get
	const refused = no !== undefined && (no.code === "PAYMENT_FAILED" || UNTRIED.has(no.code));
	const found = await looks("failed", ...(refused ? ["missing"] : []));
	if (typeof found !== "string") return paid(found);
	const why = no?.message ?? "The payment failed.";
	if (found === "failed" || (refused && found === "missing")) return done({ state: "not_paid", why });
	if (found === "silent" && no !== undefined && UNTRIED.has(no.code) && !again) return done({ state: "not_paid", why });
	return unknown();
}

/** A tool the owner approved: a payment, or a read they set to ask first. */
export const lightningWrite = (
	token: string,
	name: string,
	args: Record<string, unknown>,
	signal?: AbortSignal,
	asking: Parameters<typeof lightningPay>[3] = {},
): Promise<McpResult> =>
	name === "pay_invoice" ? lightningPay(token, args, signal, asking) : lightningRead(token, name, args, signal, asking);

/** A payment's draft, in the owner's words. */
export function lightningDraft(name: string, args: Record<string, unknown>) {
	if (name !== "pay_invoice") return undefined;
	const asked = payable(args, 0);
	return {
		what: asked.refused === undefined ? `Pay ${asked.amount.toLocaleString("en-US")} sats` : "Pay a Lightning invoice",
		verb: "Pay",
	};
}

/** How long a draft waits for the balance it shows: it is drawn without one after. */
const DRAFT_MS = 8_000;

/** What a payment's draft shows besides its invoice: what the wallet holds. An invoice that cannot be paid drafts nothing. */
export async function lightningResolve(
	token: string,
	name: string,
	args: Record<string, unknown>,
	signal?: AbortSignal,
	asking: Omit<Asking, "signal"> = {},
): Promise<Record<string, unknown>> {
	if (name !== "pay_invoice") return {};
	const asked = payable(args);
	if (asked.refused !== undefined) throw new Error(asked.refused);
	try {
		const { text, isError } = await lightningRead(token, "get_balance", {}, signal, { ms: DRAFT_MS, ...asking });
		const balance = isError ? undefined : number((JSON.parse(text) as Json).balance);
		return { _balance: balance ?? null };
	} catch {
		// said even when unknown, so nothing the agent gave under this name shows
		return { _balance: null };
	}
}
