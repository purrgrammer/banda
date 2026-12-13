/**
 * A connection's details: its tools in their groups, each saying what it does, who said so and what it is set to; each
 * account with the access it was given; the agents that use it; and the kinds it draws with what following each does. The
 * same component is the review when a connection is added, where nothing changes until Save, and the place to check and
 * change it afterwards, where each change is at once.
 */
import { ChevronDownIcon, ChevronRightIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/cn";
import { FLOOR_WORDS } from "../../../src/core/floor.ts";
import { staleFix, staleWords } from "../../../src/core/stale.ts";
import {
	type Classed,
	type From,
	groupAt,
	groupOffers,
	groupValue,
	type Kind,
	SETTING_WORDS,
	type Setting,
} from "../../../src/core/tool-kinds.ts";
import type {
	AccountView,
	ConnectionSummary,
	ConnectionToolView,
	ConnectionView,
	KindView,
} from "../../../src/server/api.ts";
import type { ScopeChoices } from "../lib/connect.ts";
import { ActProblem, answering, useAct } from "./Act.tsx";
import { accountRow, accountsOffer } from "./account-actions.ts";
import { Confirm } from "./Confirm.tsx";
import { LocalCommandNote, McpAgents } from "./McpConnection.tsx";
import type { Who } from "./Row.tsx";

/** A tool the list can set. */
type Settable = ConnectionToolView & {
	readonly classed: Classed;
	readonly options: readonly Setting[];
	readonly setting: Setting;
};

const settable = (tools: readonly ConnectionToolView[]): Settable[] =>
	tools.filter(
		(tool): tool is Settable => tool.classed !== undefined && tool.options !== undefined && tool.setting !== undefined,
	);

/** What a tool does, in words: "reads", "changes something", why it asks every time, or that nobody said. */
export function kindWords(kind: Kind, floor: Classed["floor"]): string {
	if (kind === "read") return "reads";
	if (kind === "unknown") return "asks until you say";
	if (kind === "write" || floor === undefined) return "changes something";
	return FLOOR_WORDS[floor].replace(/^it /, "");
}

/** Who said what a tool does, in words. */
export function fromWords(from: From): string {
	if (from === "definition") return "banda says";
	if (from === "you") return "You said";
	if (from === "server") return "The server says";
	return "Not known";
}

function PermissionSelect({
	label,
	options,
	value,
	onChange,
	disabled,
	waiting,
}: {
	label: string;
	options: readonly Setting[];
	value: Setting | undefined;
	onChange: (setting: Setting) => void;
	disabled?: boolean | undefined;
	waiting?: boolean | undefined;
}) {
	// A newly listed tool is provisionally Off. Picking Off still needs to record the owner's choice.
	const pendingOff = waiting === true && value === "off";
	return (
		<Select
			value={pendingOff ? "" : (value ?? "")}
			disabled={disabled}
			onValueChange={(next) => {
				const setting = options.find((option) => option === next);
				if (setting !== undefined) onChange(setting);
			}}
		>
			<SelectTrigger size="sm" aria-label={label} className="w-28 shrink-0 max-sm:min-h-12">
				<SelectValue placeholder={pendingOff ? SETTING_WORDS.off : "Mixed"} />
			</SelectTrigger>
			<SelectContent position="popper" align="end">
				<SelectGroup>
					{options.map((setting) => (
						<SelectItem key={setting} value={setting} className="max-sm:min-h-12">
							{SETTING_WORDS[setting]}
						</SelectItem>
					))}
				</SelectGroup>
			</SelectContent>
		</Select>
	);
}

/**
 * Each of `tools` set to `setting` as a group sets it: the setting, or the nearest it has; the rest as they were. A group
 * never says a tool reads when nobody has: Allow leaves such a tool alone, and takes a read its server proposes.
 */
const groupSet = (tools: readonly Settable[], setting: Setting): { [tool: string]: Setting } =>
	Object.fromEntries(
		tools.flatMap((tool) => {
			const near = groupValue(setting, tool.classed, tool.options);
			return near === undefined ? [] : [[tool.title, near]];
		}),
	);

/** A list this long gets a filter above it. */
const FILTER_FROM = 9;

/** The tools `query` finds: every word of it in the tool's words, its name or what it says it does. */
export function filterTools<T extends Pick<ConnectionToolView, "words" | "title" | "description">>(
	tools: readonly T[],
	query: string,
): T[] {
	const words = query
		.toLowerCase()
		.split(/\s+/)
		.filter((word) => word !== "");
	return tools.filter((tool) => {
		const text = `${tool.words} ${tool.title} ${tool.description}`.toLowerCase();
		return words.every((word) => text.includes(word));
	});
}

/** A connection's tools in their groups, each set as `settingOf` says; a tool with no settings is shown as it is. */
export function ToolList({
	tools,
	groups,
	settingOf,
	onTools,
	disabled,
	expanded = false,
}: {
	tools: readonly ConnectionToolView[];
	groups: readonly string[];
	settingOf: (tool: Settable) => Setting;
	onTools: (settings: { readonly [tool: string]: Setting }, group?: boolean) => void;
	disabled?: boolean | undefined;
	expanded?: boolean | undefined;
}) {
	const [query, setQuery] = useState("");
	const filtering = tools.length >= FILTER_FROM && query.trim() !== "";
	const shown = filtering ? filterTools(tools, query) : tools;
	const all = settable(shown);
	const without = shown.filter((tool) => !all.includes(tool as Settable));
	if (tools.length === 0) return <p className="text-ui text-ink-2">Its tools aren't listed yet.</p>;
	return (
		<div className="flex min-w-0 flex-col gap-2">
			{tools.length >= FILTER_FROM ? (
				<Input
					type="search"
					aria-label="Filter tools"
					placeholder="Filter tools"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
				/>
			) : null}
			{shown.length === 0 ? (
				<p className="text-ui text-ink-2">No tool matches “{query.trim()}”.</p>
			) : (
				<div
					className="flex flex-col divide-y divide-line-soft rounded-field border border-line-soft"
					data-tool-list=""
				>
					{groups.map((group) => {
						const inside = all.filter((tool) => tool.group === group);
						return inside.length === 0 ? null : (
							<ToolGroup
								key={group}
								group={group}
								tools={inside}
								of={filtering ? settable(tools).filter((tool) => tool.group === group).length : undefined}
								settingOf={settingOf}
								onTools={onTools}
								disabled={disabled}
								expanded={expanded}
							/>
						);
					})}
					{without.length === 0 ? null : (
						<div className="flex flex-col divide-y divide-line-soft">
							{without.map((tool) => (
								<ToolRow key={tool.name} tool={tool} />
							))}
						</div>
					)}
				</div>
			)}
		</div>
	);
}

/** A tool's own line: what it does, in words, and who said so; its setting beside it when it has one. */
function ToolRow({ tool, children }: { tool: ConnectionToolView; children?: ReactNode }) {
	const classed = tool.classed;
	return (
		<div
			data-tool={tool.title}
			className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 py-2.5 pr-3.5 pl-9"
		>
			<details className="group/tool min-w-0 flex-1 basis-32">
				<summary className="flex cursor-pointer list-none flex-col gap-0.5 rounded-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink max-sm:min-h-10 [&::-webkit-details-marker]:hidden">
					<span className="flex flex-wrap items-center gap-1.5 break-words text-ui text-ink">
						{tool.words}
						<ChevronRightIcon
							aria-hidden="true"
							className="size-3.5 shrink-0 text-ink-2 transition-transform group-open/tool:rotate-90"
						/>
						{tool.waiting ? <Badge variant="secondary">Off until you choose</Badge> : null}
					</span>
					<span className="text-meta text-ink-2">
						{classed === undefined
							? tool.on
								? "On"
								: "Off"
							: `${fromWords(classed.from)} · ${kindWords(classed.kind, classed.floor)}`}
						{tool.needs ? " · needs more access" : ""}
					</span>
				</summary>
				<div className="text-meta text-ink-2">
					<p className="mt-1 break-all font-mono">{tool.title}</p>
					<p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-words">{tool.description}</p>
					{tool.readsWhen ? <p className="mt-1">Reads when {tool.readsWhen.join(" or ")}</p> : null}
				</div>
			</details>
			{children}
		</div>
	);
}

function ToolGroup({
	group,
	tools,
	settingOf,
	onTools,
	disabled,
	expanded,
	of,
}: {
	group: string;
	tools: readonly Settable[];
	settingOf: (tool: Settable) => Setting;
	onTools: (settings: { readonly [tool: string]: Setting }, group?: boolean) => void;
	disabled?: boolean | undefined;
	expanded: boolean;
	/** The list is filtered: how many tools the group has in all. Its rows are open, and only they are set. */
	of?: number | undefined;
}) {
	const waiting = tools.filter((tool) => tool.waiting === true).length;
	const [opened, setOpen] = useState(expanded || waiting > 0);
	const open = opened || of !== undefined;
	const id = useId();
	const now = tools.map((tool) => ({ classed: tool.classed, options: tool.options, setting: settingOf(tool) }));
	const common = groupAt(now);
	return (
		<Collapsible open={open} onOpenChange={setOpen} data-group={group}>
			<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3.5 py-2.5">
				<CollapsibleTrigger asChild>
					<Button variant="ghost" size="sm" className="-ml-2 min-w-0 gap-1.5 px-2" aria-controls={id}>
						<ChevronDownIcon
							className={cn("transition-transform", open ? "rotate-180" : "")}
							data-icon="inline-start"
						/>
						<span className="truncate font-medium text-ink">{group}</span>
						<span className="text-ink-2">{of === undefined ? tools.length : `${tools.length} of ${of}`}</span>
						{waiting > 0 ? (
							<Badge variant="secondary">{waiting === 1 ? "1 waiting" : `${waiting} waiting`}</Badge>
						) : null}
					</Button>
				</CollapsibleTrigger>
				{/* filtered, the group's control would set tools that are not on screen: each row has its own */}
				{of !== undefined ? null : (
					<PermissionSelect
						label={`Every tool in ${group}`}
						options={groupOffers(now)}
						value={common}
						disabled={disabled}
						waiting={waiting > 0}
						onChange={(setting) => onTools(groupSet(tools, setting), true)}
					/>
				)}
			</div>
			<CollapsibleContent id={id} className="flex flex-col divide-y divide-line-soft border-t border-line-soft">
				{tools.map((tool) => (
					<ToolRow key={tool.name} tool={tool}>
						<PermissionSelect
							label={tool.words}
							options={tool.options}
							value={settingOf(tool)}
							disabled={disabled}
							waiting={tool.waiting}
							onChange={(setting) => onTools({ [tool.title]: setting })}
						/>
						{tool.cards === true && settingOf(tool) === "off" ? (
							<p className="basis-full text-meta text-ink-2">Off also stops the cards and watches that use it.</p>
						) : null}
					</ToolRow>
				))}
			</CollapsibleContent>
		</Collapsible>
	);
}

/** A section of the details: its title, a note, its body. */
function Part({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
	return (
		<section className="flex min-w-0 flex-col gap-2">
			<h2 className="text-ui font-semibold text-ink">{title}</h2>
			{note === undefined ? null : <p className="text-meta text-ink-2">{note}</p>}
			{children}
		</section>
	);
}

/** The access an account was given, in the definition's words where they name it; else the scopes as they are. */
export function accessWords(
	account: Pick<AccountView, "scopes" | "stale">,
	access: ScopeChoices | undefined,
	/** Its connection's service and how its accounts are given: what a stale account's sentence names. */
	connection: Pick<ConnectionSummary, "service" | "auth"> | undefined,
): string {
	// the one sentence a watch, a card and the chat say of it too, whichever way it went stale
	if (account.stale === true) return staleWords(connection?.service ?? "It", connection?.auth ?? "oauth");
	const scopes = account.scopes ?? [];
	const labels =
		access?.choices
			.filter((choice) => choice.scopes.every((scope) => scopes.includes(scope)))
			.map((choice) => choice.label) ?? [];
	return labels.length > 0 ? labels.join(" · ") : "Signed in";
}

/** One kind it draws, and what following one does, in words. */
export function KindLine({ kind }: { kind: KindView }) {
	const follow = kind.follow;
	return (
		<li className="flex flex-col gap-0.5 px-3.5 py-2.5" data-kind={kind.kind}>
			<span className="text-ui text-ink">{kind.label}</span>
			{follow === undefined ? (
				<span className="text-meta text-ink-2">Shown as a card. It cannot be followed.</span>
			) : follow.wakes.length === 0 && follow.tells.length === 0 ? (
				<span className="text-meta text-ink-2">Followed, it wakes for nothing.</span>
			) : (
				<>
					{follow.wakes.length === 0 ? null : (
						<span className="text-meta text-ink-2">Wakes the agent for: {follow.wakes.join("; ")}.</span>
					)}
					{follow.tells.length === 0 ? null : (
						<span className="text-meta text-ink-2">Only tells the chat: {follow.tells.join("; ")}.</span>
					)}
				</>
			)}
		</li>
	);
}

/** The agents of one account (or of an account-less connection), switched there. */
export type AgentsFor = {
	readonly key: string;
	readonly label?: string | undefined;
	readonly selected: readonly string[];
	readonly onSwitch: (agent: string, on: boolean) => void;
};

/**
 * The details as the owner reads them, from its data alone. `mode` is `details` (each change is at once, through
 * `onSetTools`), or `review` (nothing changes until the caller saves `chosen`, as `onChoose` keeps it).
 */
export function ConnectionDetailsView({
	view,
	service,
	about,
	mode,
	chosen = {},
	onChoose,
	onSetTools,
	agents,
	agentsFor,
	access,
	onChangeAccess,
	onSignOut,
	onAddAccount,
	onRemove,
	busy = false,
	accountsBusy = busy,
	error = "",
}: {
	view: ConnectionView;
	service: string;
	about?: string | undefined;
	mode: "details" | "review";
	chosen?: { readonly [tool: string]: Setting } | undefined;
	onChoose?: ((chosen: { readonly [tool: string]: Setting }) => void) | undefined;
	onSetTools?: ((settings: { readonly [tool: string]: Setting }, group?: boolean) => void) | undefined;
	agents: readonly (Who & { id: string })[];
	agentsFor: readonly AgentsFor[];
	access?: ScopeChoices | undefined;
	onChangeAccess?: ((account: AccountView) => void) | undefined;
	/**
	 * Sign out of an account, once the owner said so: the details ask first, saying who loses it. A refusal rejects with
	 * why, said under the accounts.
	 */
	onSignOut?: ((account: AccountView) => Promise<unknown>) | undefined;
	/** Sign in to one more account: offered under the list of them. */
	onAddAccount?: (() => void) | undefined;
	/** Remove the connection whole; absent in the review on adding, where there is nothing yet to remove. */
	onRemove?: (() => void) | undefined;
	busy?: boolean | undefined;
	/** Whether the accounts wait too: `busy`, unless said. Signing out needs no server, so it stays in reach when one fails. */
	accountsBusy?: boolean | undefined;
	error?: string | undefined;
}) {
	const [leaving, setLeaving] = useState<AccountView>();
	const out = useAct();
	const signingOut = (account: AccountView) => `sign out of ${account.label}`;
	// the account signed out of takes its row, and the menu button the focus was on, with it: the focus goes to the
	// list of those left, so a keyboard or a screen reader stays where the owner was
	const left = useRef<string>(undefined);
	const list = useRef<HTMLUListElement>(null);
	const here = view.accounts?.some((each) => each.account === left.current) ?? false;
	useEffect(() => {
		if (left.current === undefined || here) return;
		left.current = undefined;
		if (document.activeElement === null || document.activeElement === document.body) list.current?.focus();
	}, [here]);
	const review = mode === "review";
	const offers = {
		review,
		canChangeAccess: onChangeAccess !== undefined,
		canSignOut: onSignOut !== undefined,
		canAdd: onAddAccount !== undefined,
	};
	const offer = accountsOffer(view.accounts?.length ?? 0, offers);
	/** How its accounts are given: a stale one's act is worded by it ("Sign in again", "Give a new key"). */
	const auth = view.accepted?.connection?.auth ?? "oauth";
	const settingOf = (tool: Settable): Setting => (review ? (chosen[tool.title] ?? tool.setting) : tool.setting);
	const onTools = (settings: { readonly [tool: string]: Setting }, group?: boolean) =>
		review ? onChoose?.({ ...chosen, ...settings }) : onSetTools?.(settings, group);
	const hasTools = view.tools.length > 0;
	return (
		<div className="flex min-w-0 flex-col gap-6" data-connection-details={view.name} data-mode={mode}>
			{about === undefined || about === "" ? null : <p className="text-ui text-ink-2">{about}</p>}
			{view.accepted?.connection?.local === undefined ? null : (
				<LocalCommandNote local={view.accepted.connection.local} />
			)}
			{/* a change in details is told at the control, or by a toast from the page; the review's Save is beside this */}
			{error && review ? (
				<p role="alert" className="break-words text-ui text-danger">
					{error}
				</p>
			) : null}
			{view.notes === undefined ? null : (
				<details className="rounded-field border border-line-soft p-3 text-ui">
					<summary className="cursor-pointer font-medium">Introduction from the server</summary>
					<p className="mt-3 text-meta text-ink-2">
						Shown to agents that have access. The server's instructions grant no permissions.
					</p>
					<p className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap break-words">{view.notes}</p>
				</details>
			)}
			<Part
				title="Tools"
				note={
					hasTools ? (
						<>
							Allow runs reads without approval. Ask requires approval unless you’ve already granted permission for the
							change. Always ask requires approval every time. Off disables the tool.
							{view.tools.some((tool) => tool.classed?.kind === "unknown")
								? " Choosing Allow on a tool marked Not known says it only reads."
								: null}
						</>
					) : undefined
				}
			>
				<ToolList
					tools={view.tools}
					groups={view.groups}
					settingOf={settingOf}
					onTools={onTools}
					disabled={busy}
					expanded={review}
				/>
			</Part>
			{view.accounts === undefined || !offer.list ? null : (
				<Part title="Accounts" note="Each account you signed in to, with the access it was given.">
					<ul
						ref={list}
						tabIndex={-1}
						aria-label="Accounts"
						className="flex flex-col divide-y divide-line-soft rounded-field border border-line-soft outline-none"
					>
						{view.accounts.map((account) => (
							<li
								key={account.account}
								className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
								data-account={account.account}
							>
								<span className="flex min-w-0 flex-col">
									<span className="flex items-center gap-1.5 text-ui text-ink">
										{account.label}
										{account.stale ? <Badge variant="secondary">{staleFix(auth)}</Badge> : null}
									</span>
									<span className="text-meta text-ink-2">
										{accessWords(account, access, view.accepted?.connection)}
										{account.agents.length === 0 ? null : ` · Used by ${namesOf(account.agents, agents)}`}
									</span>
									{account.missing ? (
										<span className="text-meta text-ink-2">Needs more access for some tools</span>
									) : null}
								</span>
								<span className="flex items-center gap-1.5">
									{/* a sign-in that lapsed is the row's one visible action; the rest is its menu */}
									{onChangeAccess === undefined || !accountRow(account.stale === true, offers).signInAgain ? null : (
										<Button variant="outline" size="xs" disabled={accountsBusy} onClick={() => onChangeAccess(account)}>
											{staleFix(auth)}
										</Button>
									)}
									{!accountRow(account.stale === true, offers).menu ? null : (
										<DropdownMenu>
											<DropdownMenuTrigger asChild>
												<Button
													variant="ghost"
													size="icon-xs"
													disabled={accountsBusy}
													{...answering(out, signingOut(account))}
													className={cn("pointer-coarse:size-11", answering(out, signingOut(account)).className)}
													aria-label={`More for ${account.label}`}
												>
													<EllipsisIcon />
												</Button>
											</DropdownMenuTrigger>
											<DropdownMenuContent align="end">
												{onChangeAccess === undefined ||
												!accountRow(account.stale === true, offers).changeAccess ? null : (
													<DropdownMenuItem onSelect={() => onChangeAccess(account)}>Change access</DropdownMenuItem>
												)}
												{onSignOut === undefined ? null : (
													<DropdownMenuItem variant="destructive" onSelect={() => setLeaving(account)}>
														Sign out
													</DropdownMenuItem>
												)}
											</DropdownMenuContent>
										</DropdownMenu>
									)}
								</span>
							</li>
						))}
					</ul>
					<ActProblem act={out} />
					{/* what adds an account is under the list of them; what acts on one is in its row's menu */}
					{onAddAccount === undefined || !offer.add ? null : (
						<Button
							variant="ghost"
							size="sm"
							className="self-start pointer-coarse:min-h-11"
							disabled={accountsBusy}
							onClick={onAddAccount}
						>
							<PlusIcon data-icon="inline-start" />
							Add account
						</Button>
					)}
				</Part>
			)}
			{leaving === undefined || onSignOut === undefined ? null : (
				<SignOutConfirm
					service={service}
					account={leaving}
					agents={agents}
					onConfirm={() =>
						// refused, the account keeps its row and its menu button the focus; should its row go all the same (the
						// sign-out another tab was making lands), the focus goes to the list as it would have
						out.run(signingOut(leaving), () => {
							left.current = leaving.account;
							return onSignOut(leaving);
						})
					}
					onClose={() => setLeaving(undefined)}
				/>
			)}
			{agentsFor.length === 0 ? null : (
				<Part title="Who can use it?" note="Only the agents you pick can use it.">
					<div className="flex flex-col divide-y divide-line-soft rounded-field border border-line-soft">
						{agentsFor.map((each) => (
							<div key={each.key} className="flex flex-col gap-2 px-3.5 py-3">
								{each.label === undefined ? null : <p className="text-meta font-medium text-ink-2">{each.label}</p>}
								<McpAgents agents={agents} selected={each.selected} onSwitch={each.onSwitch} disabled={busy} plain />
							</div>
						))}
					</div>
				</Part>
			)}
			{view.draws.length === 0 ? null : (
				<Part title="What it draws" note="Cards banda shows for it, and what following one does.">
					<ul className="flex flex-col divide-y divide-line-soft rounded-field border border-line-soft">
						{view.draws.map((kind) => (
							<KindLine key={kind.kind} kind={kind} />
						))}
					</ul>
				</Part>
			)}
			{onRemove === undefined || review ? null : (
				<div className="border-t border-line-soft pt-4">
					<Confirm
						title={`Remove ${service}?`}
						body={removeWords(view.accounts ?? [])}
						action="Remove"
						keep={`Keep ${service}`}
						onConfirm={onRemove}
					>
						<Button variant="destructive" size="sm" disabled={busy}>
							Remove {service}
						</Button>
					</Confirm>
				</div>
			)}
			<p role="status" className="sr-only">
				{busy ? "Saving" : ""}
			</p>
		</div>
	);
}

/** Agents by name, as a sentence lists them: "Mara", "Mara and Sancho". */
const namesOf = (ids: readonly string[], agents: readonly (Who & { id: string })[]): string =>
	new Intl.ListFormat("en", { type: "conjunction" }).format(
		ids.map((id) => agents.find((each) => each.id === id)?.name ?? id),
	);

/** What signing out of an account takes away, in plain words: which agents lose it. */
export function signOutWords(
	account: Pick<AccountView, "label" | "agents">,
	agents: readonly (Who & { id: string })[],
): string {
	if (account.agents.length === 0) return `No agent uses ${account.label}. You can sign in again.`;
	return `${namesOf(account.agents, agents)} ${account.agents.length === 1 ? "loses" : "lose"} access to ${account.label}. You can sign in again.`;
}

/**
 * Signing out of an account asks first, wherever it is offered: it says who loses the account, its one red button
 * carries the verb, and the way out keeps the account.
 */
export function SignOutConfirm({
	service,
	account,
	agents,
	onConfirm,
	onClose,
}: {
	service: string;
	account: Pick<AccountView, "label" | "agents">;
	agents: readonly (Who & { id: string })[];
	onConfirm: () => void;
	onClose: () => void;
}) {
	return (
		<Confirm
			open
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
			title={`Sign out of ${service} as ${account.label}?`}
			body={signOutWords(account, agents)}
			action="Sign out"
			keep="Stay connected"
			onConfirm={onConfirm}
		/>
	);
}

/** What removing a connection takes with it, in plain words: what `POST …/remove` does. */
function removeWords(accounts: readonly AccountView[]): string {
	const signIns =
		accounts.length === 0
			? ""
			: `${accounts.length === 1 ? "The sign-in" : "The sign-ins"} for ${accounts.map((each) => each.label).join(", ")} ${accounts.length === 1 ? "is" : "are"} forgotten. `;
	return `${signIns}Its tool settings and which agents use it go too, the watches on it end, and drafts waiting on it are dropped. You can add it again.`;
}
