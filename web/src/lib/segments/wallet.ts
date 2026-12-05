/**
 * Wallets in the chat: a balance, the latest payments and a payment's receipt, as cards, read from what the daemon's own
 * wallet tools answered (`src/core/lightning.ts`), never from an agent's words. Which tools are a wallet's is the
 * daemon's word (`ConnectionSummary.wallet`). Pure, like `../chat.ts`.
 */
import { invoiceOf } from "../../../../src/core/bolt11.ts";
import type { Outcome, Payment } from "../../../../src/core/lightning.ts";
import type { CapabilitiesView } from "../../../../src/server/api.ts";
import type { Segmenter } from "./types.ts";

export type WalletSegment = {
	readonly kind: "wallet";
	readonly key: string;
	/** The wallet's name, as the owner gave it. */
	readonly wallet: string;
	readonly at?: number;
	readonly balance?: number;
	readonly payments?: readonly Payment[];
	/** How a payment the owner approved ended. */
	readonly paid?: Outcome & { readonly note?: string };
};

declare module "./types.ts" {
	interface AreaSegments {
		wallet: WalletSegment;
	}
	interface ViewContext {
		/** The connections, as the daemon last said: which of them are wallets. */
		readonly capabilities?: CapabilitiesView;
	}
}

/** The wallet a tool call acts on, and the tool's own name; undefined for any other connection's. */
export function walletTool(
	call: { readonly name: string; readonly args: { readonly [arg: string]: unknown } },
	capabilities: CapabilitiesView | undefined,
): { readonly wallet: string; readonly tool: string } | undefined {
	for (const view of capabilities?.connections ?? []) {
		const summary = view.accepted?.connection;
		const tool = summary?.wallet === true ? view.tools.find((each) => each.name === call.name) : undefined;
		if (summary === undefined || tool === undefined) continue;
		// an agent with one wallet need not name it
		const only = view.accounts?.length === 1 ? view.accounts[0]?.label : undefined;
		const named = typeof call.args.account === "string" ? call.args.account : undefined;
		return { wallet: named ?? only ?? summary.service, tool: tool.title };
	}
	return undefined;
}

/** The JSON a wallet's tool answered, inside the daemon's words around it. */
function answerOf(text: string): { readonly [key: string]: unknown } {
	try {
		const value: unknown = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
		return typeof value === "object" && value !== null ? (value as { [key: string]: unknown }) : {};
	} catch {
		return {};
	}
}

/** How many payments a card in the chat shows. */
const SHOWN = 5;

export const wallet: Segmenter = {
	call: (call, key, { result, asks, context }) => {
		const found = walletTool(call, context.capabilities);
		if (found === undefined || result === undefined) return undefined;
		const answer = answerOf(result.text);
		const base = {
			kind: "wallet",
			key: `${key}:wallet`,
			wallet: found.wallet,
			...(result.at === undefined ? {} : { at: result.at }),
		} as const;
		switch (found.tool) {
			case "pay_invoice": {
				const asked = asks();
				// a payment declined, or refused before it was asked for, has no receipt
				if (!asked.some((ask) => ask.kind === "approval" && ask.ended?.answer === "approve")) return asked;
				const invoice = invoiceOf(call.args.invoice);
				const given = typeof call.args.amount_in_sats === "number" ? call.args.amount_in_sats : 0;
				// a run cut short leaves no outcome: nobody knows
				const outcome = (
					typeof answer.state === "string" ? answer : { state: "unknown", amount: invoice?.amount ?? given }
				) as Outcome;
				return [
					...asked,
					{ ...base, paid: { ...outcome, ...(invoice?.note === undefined ? {} : { note: invoice.note }) } },
				];
			}
			case "get_balance":
				return typeof answer.balance === "number" ? [...asks(), { ...base, balance: answer.balance }] : undefined;
			case "list_payments":
				return Array.isArray(answer.payments)
					? [...asks(), { ...base, payments: (answer.payments as Payment[]).slice(0, SHOWN) }]
					: undefined;
			default:
				return undefined;
		}
	},
	// a wallet's balance and the payments read right beside it are one card
	after: (segments) =>
		segments.reduce<typeof segments>((out, segment) => {
			const last = out.at(-1);
			if (
				segment.kind === "wallet" &&
				last?.kind === "wallet" &&
				segment.wallet === last.wallet &&
				segment.paid === undefined &&
				last.paid === undefined &&
				(segment.balance === undefined) !== (last.balance === undefined) &&
				(segment.payments === undefined) !== (last.payments === undefined)
			)
				out[out.length - 1] = { ...last, ...segment, key: last.key };
			else out.push(segment);
			return out;
		}, []),
	shown: (segment) =>
		segment.kind === "wallet"
			? [
					segment.wallet,
					segment.paid?.note ?? "",
					segment.paid?.why ?? "",
					...(segment.payments ?? []).map((each) => each.note ?? ""),
				]
			: undefined,
};
