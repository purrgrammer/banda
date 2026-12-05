/**
 * Settings → Wallets: every wallet with its balance, adding one by its connection string, and a wallet opened: its
 * balance, its payments and the agents that may use it. A wallet is an account of a connection banda ships, so it is
 * kept, switched on and signed out as any account is.
 */
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import type { AccountView, CapabilitiesView, WalletView } from "../../../src/server/api.ts";
import { Face } from "../chat/Face.tsx";
import { BalanceCard } from "../chat/LightningCards.tsx";
import { Block, RowOf, Rows } from "../chat/Settings.tsx";
import { WalletMark } from "../chat/Wallets.tsx";
import { actOnCapability, readWallet, switchAccount } from "../lib/api.ts";
import { attempt } from "../lib/attempt.ts";
import { chatAgents } from "../lib/navigation.ts";
import { showCapabilities, useShell } from "../lib/shell.ts";
import { shownPayments, when } from "./WalletPart.tsx";
import { hrefOf } from "./where.ts";

/** The connection whose accounts are wallets. */
const LIGHTNING = "lightning";

const walletsOf = (capabilities: CapabilitiesView | undefined): readonly AccountView[] =>
	capabilities?.connections.find((each) => each.name === LIGHTNING)?.accounts ?? [];

/** A wallet as it answers now; undefined while it is read. */
function useReading(account: string) {
	const [reading, setReading] = useState<WalletView>();
	const read = useCallback(() => {
		let gone = false;
		setReading(undefined);
		readWallet(LIGHTNING, account)
			.catch((): WalletView => ({ balance: null, payments: null, at: Date.now() }))
			.then((found) => {
				if (!gone) setReading(found);
			});
		return () => {
			gone = true;
		};
	}, [account]);
	useEffect(read, [read]);
	return { reading, read };
}

function Balance({ account }: { account: string }) {
	const { reading } = useReading(account);
	if (reading === undefined) return <Spinner className="size-3.5 text-ink-2" />;
	return (
		<span className="text-ui text-ink tabular-nums">
			{reading.balance === null ? "Balance unknown" : `${reading.balance.toLocaleString("en-US")} sats`}
		</span>
	);
}

/** Add a wallet by its connection string: checked with the wallet, then kept, and on for `agent` when it is for one. */
function AddWallet({
	agent,
	onClose,
	onAdded,
}: {
	agent?: { readonly id: string; readonly name: string } | undefined;
	onClose: () => void;
	onAdded: () => void;
}) {
	const { capabilities } = useShell();
	const [name, setName] = useState("");
	const [secret, setSecret] = useState("");
	const [busy, setBusy] = useState(false);
	const ready = capabilities !== undefined && name.trim() !== "" && /^nostr\+?walletconnect:/i.test(secret.trim());
	return (
		<form
			className="flex flex-col gap-4"
			onSubmit={async (event) => {
				event.preventDefault();
				if (!ready || busy || capabilities === undefined) return;
				setBusy(true);
				await attempt("add the wallet", async () => {
					if (capabilities.connections.every((each) => each.name !== LIGHTNING))
						await actOnCapability({ action: "add", name: LIGHTNING });
					showCapabilities(
						await actOnCapability({
							action: "key",
							name: LIGHTNING,
							key: secret.trim(),
							label: name.trim(),
							...(agent === undefined ? {} : { agent: agent.id }),
						}),
					);
					onAdded();
				});
				setBusy(false);
			}}
		>
			<Block
				title="Add a Lightning wallet"
				note="Any wallet that gives a Nostr Wallet Connect (NWC) string, such as Alby Hub."
			>
				{/* biome-ignore lint/a11y/noLabelWithoutControl: the input inside is the control */}
				<label className="flex flex-col gap-1.5">
					<span className="text-ui font-medium text-ink">Name</span>
					<Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Savings, Travel…" />
				</label>
				{/* biome-ignore lint/a11y/noLabelWithoutControl: the input inside is the control */}
				<label className="flex flex-col gap-1.5">
					<span className="text-ui font-medium text-ink">Connection string</span>
					<Input
						type="password"
						autoComplete="off"
						value={secret}
						onChange={(event) => setSecret(event.target.value)}
						placeholder="nostr+walletconnect://…"
						className="font-code"
					/>
					<span className="text-meta text-ink-2">
						Whoever holds it can spend from the wallet. Set a budget for it in your wallet's app.
					</span>
				</label>
			</Block>
			<span className="flex gap-2">
				<Button type="submit" disabled={!ready || busy}>
					{busy ? <Spinner className="size-3.5" /> : null}
					Add wallet
				</Button>
				<Button type="button" variant="ghost" onClick={onClose}>
					Cancel
				</Button>
			</span>
		</form>
	);
}

/** Adding a wallet from a chat or an agent's page, for that agent. */
export function AddWalletDialog({
	agent,
	onClose,
}: {
	agent?: { readonly id: string; readonly name: string } | undefined;
	onClose: () => void;
}) {
	return (
		<Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
			<DialogContent aria-describedby={undefined}>
				<DialogTitle className="sr-only">Add a Lightning wallet</DialogTitle>
				<AddWallet agent={agent} onClose={onClose} onAdded={onClose} />
			</DialogContent>
		</Dialog>
	);
}

function OpenWallet({ wallet, onClose }: { wallet: AccountView; onClose: () => void }) {
	const shell = useShell();
	const { reading, read } = useReading(wallet.account);
	const agents = shell.companion === undefined ? [] : chatAgents(shell.agents, shell.companion);
	const version = shell.capabilities?.connections.find((each) => each.name === LIGHTNING)?.accepted?.version;
	return (
		<div className="flex flex-col gap-8">
			<span className="flex items-center justify-between">
				<Button variant="ghost" size="sm" className="-ml-2 text-ink-2" onClick={onClose}>
					<ChevronLeftIcon />
					Wallets
				</Button>
				<Button variant="outline" size="sm" disabled={reading === undefined} onClick={read}>
					Refresh
				</Button>
			</span>
			{reading === undefined ? (
				<span className="flex items-center gap-2 text-ui text-ink-2">
					<Spinner className="size-3.5" />
					Reading {wallet.label}…
				</span>
			) : (
				<BalanceCard
					wallet={wallet.label}
					balance={reading.balance}
					read={when(reading.at)}
					movements={shownPayments(reading.payments ?? [])}
				/>
			)}
			<Block title="Agents" note="Who may use this wallet. Every payment still asks you first.">
				<Rows>
					{agents.map((agent) => (
						<RowOf
							key={agent.id}
							lead={<Face face={agent.face} name={agent.name} size="message" />}
							title={agent.name}
							end={
								<Switch
									aria-label={`${agent.name} may use ${wallet.label}`}
									checked={wallet.agents.includes(agent.id)}
									onCheckedChange={(on) =>
										void attempt("change who may use it", async () =>
											showCapabilities(await switchAccount(LIGHTNING, wallet.account, agent.id, on, version)),
										)
									}
								/>
							}
						/>
					))}
				</Rows>
			</Block>
			<a
				href={hrefOf({ name: "connections", connection: LIGHTNING })}
				className="text-ui text-ink-2 hover:text-ink hover:underline"
			>
				Rename or remove it, and its tools
			</a>
		</div>
	);
}

export function SettingsWallets() {
	const { capabilities } = useShell();
	const [at, setAt] = useState<{ readonly open: string } | "add">();
	const wallets = walletsOf(capabilities);
	if (at === "add") return <AddWallet onClose={() => setAt(undefined)} onAdded={() => setAt(undefined)} />;
	const open = wallets.find((wallet) => wallet.account === at?.open);
	if (open !== undefined) return <OpenWallet key={open.account} wallet={open} onClose={() => setAt(undefined)} />;
	return (
		<Block title="Wallets" note="Money your agents can ask to spend. Every payment asks you first.">
			<Rows>
				{wallets.length === 0 ? (
					<RowOf title="No wallet yet" detail="Add one, then choose which agents may use it." />
				) : (
					wallets.map((wallet) => (
						<button
							key={wallet.account}
							type="button"
							onClick={() => setAt({ open: wallet.account })}
							className="w-full text-left hover:bg-paper-2"
						>
							<RowOf
								lead={<WalletMark />}
								title={wallet.label}
								detail={`Lightning · ${wallet.agents.length === 1 ? "1 agent" : `${wallet.agents.length} agents`}`}
								end={
									<span className="flex items-center gap-2">
										<Balance account={wallet.account} />
										<ChevronRightIcon className="size-4 text-ink-2" />
									</span>
								}
							/>
						</button>
					))
				)}
			</Rows>
			<Button variant="outline" size="sm" className="self-start" onClick={() => setAt("add")}>
				<PlusIcon />
				Add wallet
			</Button>
		</Block>
	);
}
