/**
 * A Lightning wallet in the chat: what a payment's approval shows, its receipt, and the
 * wallet's balance with its latest payments. The approval itself is the daemon's one card (`ApprovalCard`), with the
 * payment as its object. An invoice names no one: its note is whoever wrote it speaking, so it is quoted, never a name.
 */
import { ArrowDownLeftIcon, ArrowUpRightIcon, TriangleAlertIcon, ZapIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { Facts } from "./Approval.tsx";
import { Tile } from "./Cards.tsx";

const sats = (amount: number) => `${amount.toLocaleString("en-US")} sats`;

/** An amount as a card's one figure, with the owner's currency beneath: an estimate. */
function Amount({ amount, fiat }: { amount: number; fiat?: string | undefined }) {
	return (
		<span className="flex flex-col tabular-nums">
			<span className="text-display font-semibold text-ink">
				{amount.toLocaleString("en-US")} <span className="text-heading font-medium text-ink-2">sats</span>
			</span>
			{fiat === undefined ? null : <span className="text-ui text-ink-2">about {fiat}</span>}
		</span>
	);
}

function Mark({ children = <ZapIcon /> }: { children?: ReactNode }) {
	return (
		<span
			aria-hidden="true"
			className="flex size-8 shrink-0 items-center justify-center rounded-field bg-paper-3 text-ink-2 [&>svg]:size-4"
		>
			{children}
		</span>
	);
}

/** What an invoice asks for, read from the invoice itself: an approval's object. */
export function InvoiceFacts({
	amount,
	fiat,
	note,
	to,
	after,
	expires,
}: {
	amount: number;
	fiat?: string | undefined;
	note?: string | undefined;
	/** The node it pays, shortened: an invoice's only identity. */
	to?: string | undefined;
	/** What the wallet holds once it is paid, before the network's fee; absent when the balance is unknown. */
	after?: number | undefined;
	expires: string;
}) {
	return (
		<div className="flex flex-col gap-3">
			<Amount amount={amount} fiat={fiat} />
			<Facts
				rows={[
					...(note === undefined ? [] : [["Invoice note", `“${note}”`] as const]),
					...(to === undefined ? [] : [["To", `Node ${to}`] as const]),
					["Network fee", "Added on top, known once paid"],
					...(after === undefined ? [] : [["Left after", `About ${sats(after)}`] as const]),
					["Expires", expires],
					["Way back", "None: a payment can't be undone"],
				]}
			/>
		</div>
	);
}

export type ReceiptState = "paying" | "paid" | "not_paid" | "unknown";

const RECEIPT: Record<ReceiptState, string> = {
	paying: "Paying…",
	paid: "Paid",
	not_paid: "Not paid",
	unknown: "May have been paid",
};

/** A payment after its answer: one compact row, and what to know when it did not simply go through. */
export function PaymentReceipt({
	state,
	amount,
	fee,
	fiat,
	note,
	detail,
}: {
	state: ReceiptState;
	amount: number;
	fee?: number | undefined;
	fiat?: string | undefined;
	note: string;
	detail?: string | undefined;
}) {
	return (
		<Tile className="flex flex-col gap-2 p-3.5">
			<span className="flex items-center gap-3">
				<Mark>
					{state === "paying" ? (
						<Spinner />
					) : state === "paid" ? (
						<ArrowUpRightIcon />
					) : (
						<TriangleAlertIcon className={state === "not_paid" ? "text-danger" : undefined} />
					)}
				</Mark>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="truncate text-ui font-medium text-ink">{note}</span>
					<span className="text-meta text-ink-2">
						{RECEIPT[state]}
						{fee === undefined ? null : ` · ${sats(fee)} fee`}
					</span>
				</span>
				<span className="flex shrink-0 flex-col items-end tabular-nums">
					<span className={cn("text-ui font-medium", state === "not_paid" ? "text-ink-2 line-through" : "text-ink")}>
						{sats(amount)}
					</span>
					{fiat === undefined ? null : <span className="text-meta text-ink-2">{fiat}</span>}
				</span>
			</span>
			{detail === undefined ? null : <p className="text-ui text-ink-2">{detail}</p>}
		</Tile>
	);
}

export type Movement = {
	readonly id: string;
	readonly direction: "in" | "out";
	readonly note: string;
	readonly amount: number;
	readonly when: string;
};

/** The wallet's balance, and its latest payments when the agent read them. */
export function BalanceCard({
	wallet,
	balance,
	fiat,
	read,
	movements = [],
}: {
	wallet: string;
	/** Null when the wallet did not answer, never shown as zero; absent when only its payments were read. */
	balance?: number | null | undefined;
	fiat?: string | undefined;
	read: string;
	movements?: readonly Movement[];
}) {
	return (
		<Tile className="overflow-hidden">
			<div className="flex flex-col gap-3 p-4">
				<span className="flex items-center gap-2.5">
					<Mark />
					<span className="flex min-w-0 flex-1 flex-col">
						<span className="truncate text-ui font-medium text-ink">{wallet}</span>
						<span className="text-meta text-ink-2">{read}</span>
					</span>
				</span>
				{balance === undefined ? null : balance === null ? (
					<span className="text-heading font-semibold text-ink-2">Balance unknown</span>
				) : (
					<Amount amount={balance} fiat={fiat} />
				)}
			</div>
			{movements.length === 0 ? null : (
				<ul className="divide-y divide-line-soft border-t border-line-soft">
					{movements.map((each) => (
						<li key={each.id} className="flex items-center gap-3 px-4 py-2.5">
							{each.direction === "in" ? (
								<ArrowDownLeftIcon aria-label="Received" className="size-4 shrink-0 text-alive" />
							) : (
								<ArrowUpRightIcon aria-label="Paid" className="size-4 shrink-0 text-ink-2" />
							)}
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="truncate text-ui text-ink">{each.note}</span>
								<span className="text-meta text-ink-2">{each.when}</span>
							</span>
							<span
								className={cn("shrink-0 text-ui tabular-nums", each.direction === "in" ? "text-alive" : "text-ink")}
							>
								{each.direction === "in" ? "+" : "−"}
								{sats(each.amount)}
							</span>
						</li>
					))}
				</ul>
			)}
		</Tile>
	);
}
