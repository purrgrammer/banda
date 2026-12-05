/** A wallet's cards in the chat: what its tools answered, and what a payment's draft asks for. */
import { invoiceOf } from "../../../src/core/bolt11.ts";
import type { Payment } from "../../../src/core/lightning.ts";
import type { CapabilitiesView } from "../../../src/server/api.ts";
import { Details } from "../chat/Approval.tsx";
import { BalanceCard, InvoiceFacts, PaymentReceipt } from "../chat/LightningCards.tsx";
import { type WalletSegment, walletTool } from "../lib/segments/wallet.ts";

const NO_NOTE = "No note";

export const when = (at: number) =>
	new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** A wallet's payments as its card shows them. */
export const shownPayments = (payments: readonly Payment[]) =>
	payments.map((each, n) => ({
		...each,
		id: `${n}`,
		note: each.note ?? NO_NOTE,
		when: each.at === undefined ? "" : when(each.at),
	}));

export function WalletPart({ segment }: { segment: WalletSegment }) {
	const { paid } = segment;
	if (paid !== undefined)
		return (
			<PaymentReceipt
				state={paid.state}
				amount={paid.amount}
				fee={paid.fee}
				note={paid.note ?? NO_NOTE}
				detail={
					paid.state === "unknown"
						? "The wallet didn't say. Check its payments before paying again."
						: paid.state === "not_paid"
							? paid.why
							: undefined
				}
			/>
		);
	return (
		<BalanceCard
			wallet={segment.wallet}
			balance={segment.balance}
			read={segment.at === undefined ? "" : when(segment.at)}
			movements={shownPayments(segment.payments ?? [])}
		/>
	);
}

/** A payment's draft as its invoice says it; nothing for any other tool, or an invoice that does not read. */
export function walletDraft(
	tool: string,
	args: { readonly [arg: string]: unknown },
	capabilities: CapabilitiesView | undefined,
) {
	if (walletTool({ name: tool, args }, capabilities)?.tool !== "pay_invoice") return undefined;
	const invoice = invoiceOf(args.invoice);
	const amount = invoice?.amount ?? (typeof args.amount_in_sats === "number" ? args.amount_in_sats : undefined);
	if (invoice === undefined || amount === undefined) return undefined;
	return (
		<>
			<InvoiceFacts
				amount={amount}
				note={invoice.note}
				after={typeof args._balance === "number" ? Math.max(0, args._balance - amount) : undefined}
				expires={invoice.expires < Date.now() ? `Expired ${when(invoice.expires)}` : when(invoice.expires)}
			/>
			<Details rows={[["Invoice", String(args.invoice)]]} />
		</>
	);
}
