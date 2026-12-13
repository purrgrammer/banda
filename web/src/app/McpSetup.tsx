/**
 * Owner-driven MCP setup. Also embeddable in a future owner-reviewed proposal card. `McpSetup` holds the state and
 * talks to the daemon; `McpSetupView` draws it from that state alone, so the specimen shows every phase over a fixture.
 */
import { ArrowLeftIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { ACCOUNT_LABEL_MAX } from "../../../src/core/choices.ts";
import type { EarlierServer } from "../../../src/core/connections.ts";
import type { LocalMcpInput, RemoteMcpConfig } from "../../../src/core/mcp-config.ts";
import type { Setting } from "../../../src/core/tool-kinds.ts";
import type { AccountView, CapabilitiesView, ConnectionView } from "../../../src/server/api.ts";
import { problemWords } from "../chat/Act.tsx";
import { Confirm } from "../chat/Confirm.tsx";
import { ConnectionDetailsView, SignOutConfirm } from "../chat/ConnectionDetails.tsx";
import { chosenAtFirst, earlierChoice, metUntouched } from "../chat/EarlierServers.tsx";
import { McpServerForm, type McpServerKind } from "../chat/McpConnection.tsx";
import {
	actOnCapability,
	addAgain,
	addMcp,
	labelAccount,
	refreshConnection,
	setConnectionTools,
	signIn,
	signOutAccount,
	switchAccount,
	switchPublicConnection,
} from "../lib/api.ts";
import { failureWords } from "../lib/attempt.ts";
import { freshAccounts } from "../lib/connect.ts";
import { type ChatAgent, chatAgents } from "../lib/navigation.ts";
import { Unsent } from "../lib/refusals.ts";
import { showCapabilities, useShell } from "../lib/shell.ts";

export type McpPhase = "setup" | "auth" | "waiting" | "review" | "done";

/** What the setup shows, as its container holds it: the daemon's view of the connection and the owner's choices so far. */
export type McpSetupState = {
	readonly phase: McpPhase;
	readonly view?: ConnectionView | undefined;
	readonly agents: readonly ChatAgent[];
	readonly busy: boolean;
	readonly error: string;
	readonly credential: string;
	readonly account: string;
	/** The name typed for an account whose server did not say whom it is for. */
	readonly label: string;
	readonly selected: readonly string[];
	/** The settings chosen in the review, by tool: what Save sends. */
	readonly chosen: { readonly [tool: string]: Setting };
	/** The sign-in page this visit opened, while waiting. */
	readonly link?: string | undefined;
	/** The phase Back returns to, when there is one to return to. */
	readonly back?: McpPhase | undefined;
	/** Which way the form opens, by address or by command: the address unless said. */
	readonly kind?: McpServerKind | undefined;
	/** A server an earlier version had, added again: the form opens filled in with its address and name. */
	readonly again?: EarlierServer | undefined;
};

export type McpSetupActions = {
	readonly close: () => void;
	readonly back: () => void;
	readonly addServer: (config: RemoteMcpConfig | LocalMcpInput) => void;
	readonly setCredential: (credential: string) => void;
	readonly connectWithKey: () => void;
	readonly connectAnonymous: () => void;
	readonly startSignIn: () => void;
	readonly cancelSignIn: () => void;
	readonly useConnected: () => void;
	readonly retry: () => void;
	readonly setAccount: (account: string) => void;
	readonly setLabel: (label: string) => void;
	readonly setChosen: (chosen: { readonly [tool: string]: Setting }) => void;
	/** Set tools at once, once it is connected and past the review. */
	readonly setTools: (settings: { readonly [tool: string]: Setting }, group?: boolean) => void;
	readonly switchAgent: (agent: string, on: boolean) => void;
	readonly save: () => void;
	readonly review: () => void;
	readonly signInAnother: () => void;
	/** Sign out of an account, already confirmed; with none, remove a server that has no sign-in. */
	readonly signOut: (account?: string) => void;
};

/**
 * The sign-in made before can't be used now: its account no longer fits the connection's definition, or the last sign-in
 * did not finish (the daemon says so as its problem). Said plainly before asking to sign in again.
 */
export const signInExpired = (view: ConnectionView): boolean =>
	view.accepted?.connection !== undefined &&
	view.accepted.connection.auth !== "none" &&
	freshAccounts(view).length === 0 &&
	((view.accounts?.length ?? 0) > 0 || view.state === "problem");

/**
 * Whether Back can return to `phase` for `view` now: to sign in (never for a server without one: there is nothing to
 * do there but connect) or to review, which needs a connected server and the account being reviewed. Never to the
 * form (the server was added) or to done (a confirmation, not a place).
 */
const reachable = (phase: McpPhase, view: ConnectionView | undefined, account: string): boolean => {
	const anonymous = view?.accepted?.connection?.auth === "none";
	if (phase === "auth") return view !== undefined && !anonymous;
	if (phase !== "review" || view?.state !== "connected") return false;
	return anonymous || freshAccounts(view).some((each) => each.account === account);
};

export function McpSetup({
	connection,
	again,
	earlierAgents,
	onCreated,
	agent,
	onClose,
}: {
	connection?: string;
	/** A server an earlier version had, to add again: nothing is sent until the owner confirms the form. */
	again?: EarlierServer;
	/** The agents the earlier sign-in of a server added again was on for, from the route once it is added. */
	earlierAgents?: readonly string[];
	agent?: { readonly id: string; readonly name: string };
	/** Added, under `name`; `earlierAgents`, the agents to choose for its sign-in, when it was added again. */
	onCreated?: (name: string, earlierAgents?: readonly string[]) => void;
	onClose: () => void;
}) {
	const shell = useShell();
	// what was added again, as the form opened: its row goes once it is added, and the review still starts from it
	const [earlier] = useState(again);
	const [name, setName] = useState(connection);
	const [phase, setPhase] = useState<McpPhase>(connection ? "review" : "setup");
	// the phases this visit went through, so Back goes to the one before when it still applies
	const [trail, setTrail] = useState<readonly McpPhase[]>([]);
	const [busy, setBusy] = useState(false);
	const working = useRef(false);
	const alive = useRef(true);
	const [error, setError] = useState("");
	const [credential, setCredential] = useState("");
	const [account, setAccount] = useState("");
	const [label, setLabel] = useState("");
	const [selected, setSelected] = useState<string[]>([]);
	const [chosen, setChosen] = useState<{ readonly [tool: string]: Setting }>({});
	const [link, setLink] = useState<string>();
	const [before, setBefore] = useState<number>();
	const view = shell.capabilities?.connections.find((each) => each.name === name);
	const summary = view?.accepted?.connection;
	const anonymous = summary?.auth === "none";
	const accounts = freshAccounts(view);
	const held = accounts.find((each) => each.account === account);
	const active = anonymous ? (view?.agents ?? []) : (held?.agents ?? []);
	const agents = shell.companion === undefined ? [] : chatAgents(shell.agents, shell.companion);
	// whether this setup met its connection with no account and on for no agent, as one just added is: only then do
	// the agents of an earlier sign-in count, so a link naming agents chooses nothing on a connection in use
	const [untouched, setUntouched] = useState<boolean>();
	if (metUntouched(untouched, view) !== untouched) setUntouched(metUntouched(untouched, view));
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);
	/** Move to `next`, remembering where from, so Back can return there. */
	const go = (next: McpPhase) => {
		if (phase === next) return;
		setTrail((old) => [...old, phase]);
		setPhase(next);
	};
	/** Return to `to` from `phase`: the step forward is forgotten, and a typed credential never travels along. */
	const comeBack = (to: McpPhase) => {
		setCredential("");
		setLink(undefined);
		setTrail((old) => (old.at(-1) === to ? old.slice(0, -1) : old));
		setPhase(to);
	};
	const previous = trail.at(-1);
	const back = previous !== undefined && reachable(previous, view, account) ? previous : undefined;
	// Server state, not the OAuth popup, confirms success. Returning after a reload resumes from the same connection.
	useEffect(() => {
		if (!view) return;
		if (view.state === "connected") {
			// a finished sign-in starts a new chapter: there is nothing before review to go back to
			const finishedNow = phase === "waiting" && view.finished?.at !== before;
			if (finishedNow) {
				setPhase("review");
				setTrail([]);
				setLink(undefined);
			}
			// the review after a sign-in is of the account it signed in, whichever was selected before
			if (finishedNow || !account || !freshAccounts(view).some((each) => each.account === account))
				setAccount(view.finished?.account ?? freshAccounts(view)[0]?.account ?? "");
		} else if (
			phase === "review" &&
			(view.state === "sign-in" ||
				view.state === "key" ||
				(view.state === "problem" && freshAccounts(view).length === 0))
		)
			setPhase("auth");
	}, [view, phase, before, account]);
	const initialized = useRef("");
	useEffect(() => {
		// once the agents the page shows are known: an earlier sign-in's are chosen among them only
		if (shell.companion === undefined) return;
		const key = `${name}/${account}/${view?.accepted?.version}`;
		if (initialized.current === key) return;
		initialized.current = key;
		const shown = agents.map((each) => each.id);
		setSelected(
			chosenAtFirst(active, agent?.id, earlierChoice(untouched === true, shown, earlier?.agents, earlierAgents)),
		);
		setChosen({});
		setLabel("");
	}, [name, account, view, active, agent, earlier, earlierAgents, untouched, agents, shell.companion]);
	const update = (next: CapabilitiesView) => {
		showCapabilities(next);
		return next.connections.find((each) => each.name === name);
	};
	const run = async (work: () => Promise<void>) => {
		if (working.current) return;
		working.current = true;
		setBusy(true);
		setError("");
		try {
			await work();
		} catch (failed) {
			if (alive.current) setError(failureWords(failed));
		} finally {
			working.current = false;
			if (alive.current) setBusy(false);
		}
	};
	const start = () =>
		void run(async () => {
			if (!name) return;
			const popup = window.open("about:blank", "_blank");
			if (popup) popup.opener = null;
			try {
				setBefore(view?.finished?.at);
				const result = await signIn(name);
				if ("connected" in result) {
					popup?.close();
					update(await refreshConnection(name));
					go("review");
					return;
				}
				const url = "url" in result ? result.url : result.page;
				setLink(url);
				go("waiting");
				if (popup) popup.location.replace(url);
			} catch (failed) {
				popup?.close();
				throw failed;
			}
		});
	const save = () =>
		void run(async () => {
			if (!view?.accepted || !name) return;
			if (view.state !== "connected") throw new Unsent("Finish connecting before giving access.");
			if (!anonymous && !held) throw new Unsent("Choose a signed-in account first.");
			let current: ConnectionView = view;
			// left empty, the account keeps the name it has
			if (held?.numbered && label.trim() && label.trim() !== held.label) {
				const next = update(await labelAccount(name, account, label));
				if (!next) throw new Unsent("This connection was removed. Return to Connections.");
				current = next;
			}
			if (Object.keys(chosen).length > 0) {
				const next = update(await setConnectionTools(name, chosen, view.accepted.version));
				if (!next) throw new Unsent("This connection was removed. Return to Connections.");
				current = next;
				setChosen({});
			}
			const allowed = anonymous
				? (current.agents ?? [])
				: (current.accounts?.find((each) => each.account === account)?.agents ?? []);
			for (const agent of agents)
				if (selected.includes(agent.id) !== allowed.includes(agent.id))
					update(
						await (anonymous
							? switchPublicConnection(name, agent.id, selected.includes(agent.id), current.accepted?.version)
							: switchAccount(name, account, agent.id, selected.includes(agent.id), current.accepted?.version)),
					);
			go("done");
		});
	const actions: McpSetupActions = {
		close: onClose,
		back: () => {
			if (back !== undefined) comeBack(back);
		},
		addServer: (config) =>
			void run(async () => {
				// added again under the name it had, by the address the owner confirmed
				const result =
					earlier === undefined
						? await addMcp(config)
						: "url" in config
							? await addAgain(earlier.name, config).catch((failed: unknown) => {
									throw new Unsent(problemWords(`add ${earlier.service ?? earlier.name} again`, failed));
								})
							: undefined;
				if (result === undefined) return;
				showCapabilities(result.capabilities);
				if (!alive.current) return;
				setName(result.name);
				onCreated?.(result.name, earlier?.agents);
				const added = result.capabilities.connections.find((each) => each.name === result.name);
				go(added?.state === "connected" ? "review" : "auth");
			}),
		setCredential,
		connectWithKey: () => {
			if (!view) return;
			const key = credential;
			setCredential("");
			void run(async () => {
				update(await actOnCapability({ action: "key", name: view.name, key }));
				go("review");
			});
		},
		connectAnonymous: () => {
			if (!view) return;
			void run(async () => {
				update(await refreshConnection(view.name));
				go("review");
			});
		},
		startSignIn: start,
		// banda stops waiting; a sign-in page open at the service stays open, and the copy says so
		cancelSignIn: () => comeBack("auth"),
		useConnected: () => go("review"),
		retry: () => {
			if (!view) return;
			void run(async () => {
				update(await refreshConnection(view.name));
			});
		},
		setAccount,
		setLabel,
		setChosen,
		setTools: (settings, group) =>
			void run(async () => {
				if (!view?.accepted || !name) return;
				update(await setConnectionTools(name, settings, view.accepted.version, group));
			}),
		switchAgent: (agent, on) =>
			phase === "done"
				? void run(async () => {
						if (!view) return;
						update(
							await (anonymous
								? switchPublicConnection(view.name, agent, on, view.accepted?.version)
								: switchAccount(view.name, account, agent, on, view.accepted?.version)),
						);
					})
				: setSelected((old) => (on ? [...new Set([...old, agent])] : old.filter((each) => each !== agent))),
		save,
		review: () => {
			if (!view) return;
			setSelected([...active]);
			setChosen({});
			go("review");
		},
		signInAnother: () => go("auth"),
		signOut: (leaving) => {
			if (!view) return;
			void run(async () => {
				// a server with no sign-in has only Remove, the same one its details offer: the page goes with it
				if (anonymous) {
					const next = await actOnCapability({ action: "remove", name: view.name });
					onClose();
					update(next);
					return;
				}
				if (leaving === undefined) return;
				const left = freshAccounts(update(await signOutAccount(view.name, leaving)));
				setTrail([]);
				// with accounts left it stays on them, on another if the one at hand went; with none, back to sign in
				if (left.length > 0) {
					if (leaving === account) setAccount(left[0]?.account ?? "");
					setPhase("done");
					return;
				}
				setAccount("");
				setSelected([]);
				setPhase("auth");
			});
		},
	};
	return (
		<McpSetupView
			state={{
				phase,
				view,
				agents,
				busy,
				error,
				credential,
				account,
				label,
				selected,
				chosen,
				link,
				back,
				again: earlier,
			}}
			actions={actions}
		/>
	);
}

/** The setup as the owner sees it, from its state alone: no daemon, no network, nothing kept. */
export function McpSetupView({ state, actions }: { state: McpSetupState; actions: McpSetupActions }) {
	const { phase, view, agents, busy, error, credential, account, label, selected, chosen, link, back, kind, again } =
		state;
	const id = useId();
	const heading = useRef<HTMLHeadingElement>(null);
	const summary = view?.accepted?.connection;
	const service = summary?.service ?? "MCP server";
	const anonymous = summary?.auth === "none";
	const accounts = freshAccounts(view);
	const held = accounts.find((each) => each.account === account);
	const active = anonymous ? (view?.agents ?? []) : (held?.agents ?? []);
	const expired = view !== undefined && phase === "auth" && signInExpired(view);
	const [leaving, setLeaving] = useState<AccountView>();
	const previous = useRef(phase);
	useEffect(() => {
		if (previous.current !== phase) heading.current?.focus();
		previous.current = phase;
	}, [phase]);
	return (
		<div className="flex min-w-0 flex-col gap-6" data-mcp-phase={phase}>
			<div className="flex flex-wrap gap-2">
				<Button variant="ghost" size="sm" onClick={actions.close} disabled={busy}>
					Connections
				</Button>
				{back !== undefined && (phase === "auth" || phase === "review") ? (
					<Button variant="ghost" size="sm" onClick={actions.back} disabled={busy}>
						<ArrowLeftIcon data-icon="inline-start" />
						{back === "review" ? "Back to review" : "Back to sign-in"}
					</Button>
				) : null}
			</div>
			<header className="flex flex-col gap-2">
				<h1 ref={heading} tabIndex={-1} className="break-words text-heading font-semibold outline-none">
					{phase === "setup"
						? again !== undefined
							? `Add ${again.service ?? again.name} again`
							: "Add an MCP server"
						: phase === "auth"
							? expired
								? `Sign in to ${service} again`
								: `Connect ${service}`
							: phase === "waiting"
								? "Finish signing in"
								: phase === "done"
									? `${service} is connected`
									: `Review ${service}`}
				</h1>
				{summary?.url ? (
					<p className="break-all text-meta text-ink-2">{summary.url}</p>
				) : summary?.local ? (
					<p className="text-meta text-ink-2">Runs on this computer</p>
				) : null}
			</header>
			{error ? (
				<p role="alert" className="whitespace-pre-wrap break-words text-ui text-destructive">
					{error}
				</p>
			) : null}
			{phase === "setup" ? (
				<McpServerForm
					busy={busy}
					onSubmit={actions.addServer}
					{...(kind === undefined ? {} : { kind })}
					{...(again?.url === undefined
						? {}
						: {
								again: {
									url: again.url,
									service: again.service ?? again.name,
									signedIn: again.signedIn === true,
									own: again.behind !== undefined,
								},
							})}
				/>
			) : !view ? (
				<p role="status" className="text-ui text-ink-2">
					Loading connection…
				</p>
			) : null}
			{view && phase === "auth" ? (
				<>
					{expired ? (
						<p role="alert" className="text-ui">
							Your sign-in expired or wasn’t completed. No new access has been given. Sign in again to continue.
						</p>
					) : null}
					<p className="text-ui text-ink-2">
						Sign in, then review the server’s introduction and tools before giving an agent access.
					</p>
					{view.problem ? <p className="break-words text-ui text-ink-2">{view.problem}</p> : null}
					{summary?.auth === "key" ? (
						<form
							className="flex flex-col gap-4"
							onSubmit={(event) => {
								event.preventDefault();
								actions.connectWithKey();
							}}
						>
							<FieldGroup>
								<Field>
									<FieldLabel htmlFor={`${id}-credential`}>Bearer credential</FieldLabel>
									<Input
										id={`${id}-credential`}
										type="password"
										autoComplete="off"
										value={credential}
										onChange={(event) => actions.setCredential(event.target.value)}
										disabled={busy}
										required
									/>
								</Field>
							</FieldGroup>
							<Button type="submit" className="self-start" disabled={busy || !credential.trim()}>
								Connect
							</Button>
						</form>
					) : anonymous ? (
						<Button className="self-start" disabled={busy} onClick={actions.connectAnonymous}>
							Connect
						</Button>
					) : (
						<Button className="self-start" disabled={busy} onClick={actions.startSignIn}>
							{busy ? <Spinner data-icon="inline-start" /> : null}Continue to sign in
						</Button>
					)}
					{accounts.length > 0 && back !== "review" ? (
						<Button variant="outline" className="self-start" onClick={actions.useConnected}>
							Use a connected account
						</Button>
					) : null}
				</>
			) : null}
			{view && phase === "waiting" ? (
				<>
					<p role="status" className="text-ui text-ink-2">
						Waiting for the service to confirm your sign-in. Return here when you’re done.
					</p>
					{view.code ? <p className="font-mono text-body">{view.code.code}</p> : null}
					{link ? (
						<Button asChild className="self-start">
							<a href={link} target="_blank" rel="noopener noreferrer">
								Open sign-in page
							</a>
						</Button>
					) : null}
					{view.problem ? (
						<p role="alert" className="break-words text-ui text-destructive">
							{view.problem}
						</p>
					) : null}
					<div className="flex flex-wrap gap-2">
						<Button variant="outline" disabled={busy} onClick={actions.startSignIn}>
							Start sign-in again
						</Button>
						<Button variant="ghost" disabled={busy} onClick={actions.cancelSignIn}>
							Cancel sign-in
						</Button>
					</div>
					<p className="text-meta text-ink-2">
						No agent gets access from signing in alone. Closing this page or cancelling here doesn’t cancel a sign-in
						already open at the service.
					</p>
				</>
			) : null}
			{view && (phase === "review" || phase === "done") ? (
				<>
					{view.state !== "connected" ? (
						<>
							<p role="alert" className="text-ui text-ink-2">
								{view.problem ?? "The server’s tools haven’t been loaded yet."}
							</p>
							<Button variant="outline" className="self-start" disabled={busy} onClick={actions.retry}>
								Try again
							</Button>
						</>
					) : null}
					{anonymous ? (
						<p className="text-ui text-ink-2">No sign-in needed.</p>
					) : (
						<Field>
							<FieldLabel htmlFor={`${id}-account`}>Account</FieldLabel>
							<div className="flex items-center gap-1.5">
								<Select value={account} onValueChange={actions.setAccount} disabled={busy}>
									<SelectTrigger id={`${id}-account`} className="min-w-0 flex-1">
										<SelectValue placeholder="Choose an account" />
									</SelectTrigger>
									<SelectContent>
										<SelectGroup>
											{accounts.map((each) => (
												<SelectItem key={each.account} value={each.account}>
													{each.label}
												</SelectItem>
											))}
										</SelectGroup>
									</SelectContent>
								</Select>
								{/* the review hides the list of accounts: the one under review carries its menu here */}
								{phase === "review" && held !== undefined ? (
									<DropdownMenu>
										<DropdownMenuTrigger asChild>
											<Button
												variant="ghost"
												size="icon-sm"
												className="pointer-coarse:size-11"
												disabled={busy}
												aria-label={`More for ${held.label}`}
											>
												<EllipsisIcon />
											</Button>
										</DropdownMenuTrigger>
										<DropdownMenuContent align="end">
											<DropdownMenuItem variant="destructive" onSelect={() => setLeaving(held)}>
												Sign out
											</DropdownMenuItem>
										</DropdownMenuContent>
									</DropdownMenu>
								) : null}
							</div>
							{phase === "review" ? (
								<div>
									<Button
										variant="ghost"
										size="sm"
										className="pointer-coarse:min-h-11"
										disabled={busy}
										onClick={actions.signInAnother}
									>
										<PlusIcon data-icon="inline-start" />
										Add account
									</Button>
								</div>
							) : null}
						</Field>
					)}
					{phase === "review" && held?.numbered ? (
						<Field>
							<FieldLabel htmlFor={`${id}-label`}>Name this account</FieldLabel>
							<Input
								id={`${id}-label`}
								value={label}
								placeholder={held.label}
								maxLength={ACCOUNT_LABEL_MAX}
								onChange={(event) => actions.setLabel(event.target.value)}
								disabled={busy}
							/>
							<p className="text-meta text-ink-2">
								The server doesn’t say which account this is. Leave this empty to keep {held.label}.
							</p>
						</Field>
					) : null}
					<Separator />
					<ConnectionDetailsView
						view={view}
						service={service}
						mode={phase === "review" ? "review" : "details"}
						chosen={chosen}
						onChoose={actions.setChosen}
						onSetTools={actions.setTools}
						agents={agents}
						busy={busy || view.state !== "connected"}
						accountsBusy={busy}
						// the setup says its own refusals (its `run`), above the details
						onSignOut={phase === "done" && !anonymous ? async (each) => actions.signOut(each.account) : undefined}
						onAddAccount={phase === "done" && !anonymous ? actions.signInAnother : undefined}
						agentsFor={
							anonymous || (accounts.length > 0 && account !== "")
								? [
										{
											key: anonymous ? "public" : account,
											selected: phase === "done" ? active : selected,
											onSwitch: actions.switchAgent,
										},
									]
								: []
						}
					/>
					{phase === "review" ? (
						<>
							<p className="text-meta text-ink-2">
								{selected.length
									? "Only the agents you pick can use it."
									: "No agent can use it until you pick one. You can do this later."}
							</p>
							<Button
								className="self-start"
								disabled={busy || view.state !== "connected" || (!anonymous && account === "")}
								onClick={actions.save}
							>
								{busy ? "Saving…" : "Save access"}
							</Button>
						</>
					) : (
						<Button variant="outline" className="self-start" onClick={actions.review}>
							Review tool permissions
						</Button>
					)}
					{/* a server with no sign-in has no account to sign out of: it is removed whole */}
					{anonymous ? (
						<Confirm
							title={`Remove ${service}?`}
							body="Agents lose access to it. You can add it again later."
							action="Remove"
							keep="Keep it"
							onConfirm={() => actions.signOut()}
						>
							<Button variant="destructive" size="sm" className="self-start" disabled={busy}>
								Remove
							</Button>
						</Confirm>
					) : null}
					{leaving === undefined ? null : (
						<SignOutConfirm
							service={service}
							account={leaving}
							agents={agents}
							onConfirm={() => actions.signOut(leaving.account)}
							onClose={() => setLeaving(undefined)}
						/>
					)}
				</>
			) : null}
		</div>
	);
}
