/** A Lightning wallet in the chat : a payment asked, its receipts, and the balance. Invented data. */
import { useState } from "react";
import { ApprovalCard } from "../../chat/Approval.tsx";
import { Bubble, Run } from "../../chat/Feed.tsx";
import {
	BalanceCard,
	InvoiceFacts,
	type Movement,
	PaymentReceipt,
	type ReceiptState,
} from "../../chat/LightningCards.tsx";
import { MARA } from "../fixtures.ts";
import { Labelled, Section } from "../stage.tsx";

const WALLET = "Travel";
const INVOICE = {
	amount: 12_400,
	fiat: "€9.80",
	note: "2 tickets, Saturday matinee",
	to: "02c8…91fe",
	after: 171_950,
	expires: "In 14 minutes",
};
const MOVEMENTS: readonly Movement[] = [
	{ id: "1", direction: "out", note: "2 tickets, Saturday matinee", amount: 12_400, when: "Today, 10:42" },
	{ id: "2", direction: "in", note: "Dinner, your half", amount: 31_000, when: "Yesterday, 21:15" },
	{ id: "3", direction: "out", note: "No note", amount: 850, when: "Mon, 08:03" },
];

/** The whole exchange: Pay and Don't pay work, and the receipt follows. */
function Conversation() {
	const [state, setState] = useState<"open" | "declined" | ReceiptState>("open");
	const pay = () => {
		setState("paying");
		setTimeout(() => setState("paid"), 1400);
	};
	return (
		<div className="flex flex-col gap-4">
			<Run>
				<Bubble>Get us two tickets for Saturday</Bubble>
			</Run>
			<Run who={MARA}>
				<Bubble>Found two seats together in row F. This is the cinema's invoice.</Bubble>
				{state === "open" || state === "declined" ? (
					<ApprovalCard
						agent="Mara"
						what="Pay 12,400 sats"
						as={`${WALLET} on Lightning`}
						verb="Pay"
						object={<InvoiceFacts {...INVOICE} />}
						state={{ kind: state }}
						onApprove={pay}
						onDecline={() => setState("declined")}
					/>
				) : (
					<PaymentReceipt
						state={state}
						amount={INVOICE.amount}
						fiat={INVOICE.fiat}
						note={INVOICE.note}
						fee={state === "paid" ? 12 : undefined}
					/>
				)}
			</Run>
		</div>
	);
}

function PaymentsSection() {
	return (
		<Section
			id="lightning-payments"
			note="A payment always asks. The amount and the note are read from the invoice, never from the agent. Press Pay to see the receipt."
		>
			<Conversation />
			<Labelled label="Paid">
				<PaymentReceipt state="paid" amount={12_400} fee={12} fiat="€9.80" note={INVOICE.note} />
			</Labelled>
			<Labelled label="Failed">
				<PaymentReceipt
					state="not_paid"
					amount={12_400}
					note={INVOICE.note}
					detail="No route to the recipient. Nothing left your wallet."
				/>
			</Labelled>
			<Labelled label="The wallet never answered">
				<PaymentReceipt
					state="unknown"
					amount={12_400}
					note={INVOICE.note}
					detail="The wallet stopped answering. Mara won't pay again until it says what happened."
				/>
			</Labelled>
		</Section>
	);
}

function BalanceSection() {
	return (
		<Section id="lightning-balance" note="What the wallet holds, and its latest payments when the agent read them.">
			<Labelled label="Balance">
				<BalanceCard wallet={WALLET} balance={184_350} fiat="€145.70" read="Just now" />
			</Labelled>
			<Labelled label="With activity">
				<BalanceCard wallet={WALLET} balance={171_938} fiat="€135.90" read="Just now" movements={MOVEMENTS} />
			</Labelled>
			<Labelled label="The wallet didn't answer">
				<BalanceCard wallet={WALLET} balance={null} read="Last read yesterday, 21:15" />
			</Labelled>
		</Section>
	);
}

export function LightningSections() {
	return (
		<>
			<PaymentsSection />
			<BalanceSection />
		</>
	);
}
