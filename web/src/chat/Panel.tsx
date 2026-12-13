/**
 * The panel: the chat's right-hand column on the desktop, a sheet from the header on the phone. An agent's is the
 * agent's whole home: who it is over four tabs (work, access, memory, about); a file or artifact the owner
 * opens replaces it until Back. The browser is not here: the chat already shows it. A group's panel lists its members.
 */
import {
	ArchiveIcon,
	ChevronLeftIcon,
	FileTextIcon,
	MoreHorizontalIcon,
	PauseIcon,
	PencilIcon,
	PlayIcon,
	PlusIcon,
	XIcon,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/cn";
import type { SignInWait } from "../../../src/server/api.ts";
import { AvatarChoices } from "../avatar/Choices.tsx";
import { failureWords } from "../lib/attempt.ts";
import type { LibraryRow } from "../lib/library.ts";
import type { WatchRowView } from "../lib/watches.ts";
import { type Acted, ActProblem, answering, Going, useAct, useActOn } from "./Act.tsx";
import { Confirm } from "./Confirm.tsx";
import { Face, FaceStack, type FaceState } from "./Face.tsx";
import type { Who } from "./Row.tsx";
import { pauseAllWords } from "./Settings.tsx";

/** The column itself: on the desktop beside the chat; on the phone, full width under a bar that closes it. */
export function Panel({
	name,
	phone = false,
	onClose,
	children,
	className,
}: {
	name: string;
	phone?: boolean;
	onClose?: () => void;
	children: ReactNode;
	className?: string;
}) {
	return (
		<aside
			aria-label={`${name}'s panel`}
			className={cn(
				"flex h-full min-h-0 shrink-0 flex-col bg-paper",
				phone ? "w-full" : "w-[var(--panel-width)] border-l border-line-soft",
				className,
			)}
		>
			{phone ? (
				<div className="relative flex h-12 shrink-0 items-center justify-between border-b border-line-soft px-2.5">
					<span aria-hidden="true" className="mx-auto h-1 w-9 rounded-full bg-line" />
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label="Close the panel"
						className="absolute right-2.5"
						onClick={onClose}
					>
						<XIcon />
					</Button>
				</div>
			) : null}
			<div className="flex min-h-0 flex-1 flex-col divide-y divide-line-soft overflow-y-auto">{children}</div>
		</aside>
	);
}

/** A section's title, with at most one quiet action beside it. */
export function PanelSection({
	title,
	action,
	children,
	className,
}: {
	title?: string | undefined;
	action?: ReactNode;
	children: ReactNode;
	className?: string;
}) {
	return (
		<section className={cn("flex flex-col gap-2 px-4 py-4", className)}>
			{title === undefined ? null : (
				<header className="flex h-6 items-center justify-between">
					<h3 className="text-meta font-semibold text-ink-2">{title}</h3>
					{action}
				</header>
			)}
			{children}
		</section>
	);
}

export type PanelTab = "work" | "access" | "memory" | "about";

/** What the Work tab shows: each section only when it holds something; one quiet line when neither does. */
export type WorkSections = { readonly library: boolean; readonly activity: boolean };

/** The Work tab's sections, from what the agent made (its Library) and what wakes it on its own (routines, watches). */
export function workSections({
	library,
	routines,
	watches,
}: {
	library: number;
	routines: number;
	watches: number;
}): WorkSections {
	return { library: library > 0, activity: routines + watches > 0 };
}

/**
 * The tab a panel opens on: Work when either of its sections holds something; else Access when it can reach nothing
 * yet; else About, where the agent becomes the owner's own.
 */
export function firstTab({ work, connected }: { work: WorkSections; connected: boolean }): PanelTab {
	if (work.library || work.activity) return "work";
	return connected ? "about" : "access";
}

/** A tab scrolls by itself, so its height never moves the face, the name or the tabs above it. */
const TAB_SCROLLS = "min-h-0 flex-1 overflow-y-auto";

/**
 * An agent's panel: its face and its name over four tabs, opening on the one `firstTab` picks. Everything about the
 * agent lives here, so it has no settings page of its own.
 */
export function AgentPanel({
	who,
	state = "idle",
	paused = false,
	tab,
	work,
	access,
	memory,
	about,
	onIdentity,
}: {
	who: Who;
	/** The owner changed its face or its name, in place at the top: both, as they stand. */
	onIdentity?: ((who: Who) => void) | undefined;
	state?: FaceState;
	paused?: boolean;
	/** The tab open; `firstTab` picks it. */
	tab: PanelTab;
	/** The Work tab: what the agent made, then what it does on its own (`Work`). */
	work: ReactNode;
	access: ReactNode;
	memory: ReactNode;
	about: ReactNode;
}) {
	// the suggested tab until the owner picks one: it changes as what the agent has loads or arrives (a routine waiting);
	// another agent's panel is another panel (keyed by the agent), so a rename keeps the tab
	const [picked, setPicked] = useState<string>();
	const open = picked ?? tab;
	return (
		<Tabs value={open} onValueChange={setPicked} className="min-h-0 flex-1">
			<div className="flex shrink-0 flex-col items-center gap-1.5 px-4 pt-6 pb-4 text-center">
				<Identity who={who} state={state} paused={paused} onChange={onIdentity} />
			</div>
			<TabsList aria-label={`About ${who.name}`}>
				<TabsTrigger value="work">Work</TabsTrigger>
				<TabsTrigger value="access">Access</TabsTrigger>
				<TabsTrigger value="memory">Memory</TabsTrigger>
				<TabsTrigger value="about">About</TabsTrigger>
			</TabsList>
			<TabsContent value="work" className={TAB_SCROLLS}>
				{work}
			</TabsContent>
			<TabsContent value="access" className={cn(TAB_SCROLLS, "flex flex-col gap-8 px-4 py-5 *:shrink-0")}>
				{access}
			</TabsContent>
			<TabsContent value="memory" className={cn(TAB_SCROLLS, "flex flex-col gap-8 px-4 py-5 *:shrink-0")}>
				{memory}
			</TabsContent>
			<TabsContent value="about" className={cn(TAB_SCROLLS, "flex flex-col gap-8 px-4 py-5 *:shrink-0")}>
				{about}
			</TabsContent>
		</Tabs>
	);
}

/**
 * The agent's face and name at the top of its panel, edited where they show: a tap on the face picks another, a tap
 * on the name edits it in place (Enter or leaving keeps it, Escape puts it back; an empty name is not kept).
 */
function Identity({
	who,
	state,
	paused,
	onChange,
}: {
	who: Who;
	state: FaceState;
	paused: boolean;
	onChange?: ((who: Who) => void) | undefined;
}) {
	const [naming, setNaming] = useState<string | undefined>(undefined);
	const [picking, setPicking] = useState(false);
	const face = <Face face={who.face} name={who.name} size="panel" state={state} paused={paused} />;
	const keep = () => {
		const name = naming?.trim();
		setNaming(undefined);
		if (name !== undefined && name !== "" && name !== who.name) onChange?.({ face: who.face, name });
	};
	return (
		<>
			{onChange === undefined ? (
				face
			) : (
				<Popover open={picking} onOpenChange={setPicking}>
					<PopoverTrigger asChild>
						<button
							type="button"
							aria-label={`${who.name}'s face. Change it`}
							className="group/face relative rounded-full"
						>
							{face}
							<span className="absolute -right-0.5 -bottom-0.5 flex size-6 items-center justify-center rounded-full bg-paper text-ink-2 opacity-0 shadow-[0_0_0_1px_var(--line)] transition-opacity group-hover/face:opacity-100 group-focus-visible/face:opacity-100">
								<PencilIcon className="size-3" />
							</span>
						</button>
					</PopoverTrigger>
					<PopoverContent
						className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-0"
						align="center"
						aria-label="Choose a face"
					>
						<AvatarChoices initial={who.face} name={who.name} onPick={(face) => onChange({ face, name: who.name })} />
					</PopoverContent>
				</Popover>
			)}
			{onChange !== undefined && naming !== undefined ? (
				<Input
					value={naming}
					aria-label="Its name"
					autoFocus
					onFocus={(event) => event.currentTarget.select()}
					onChange={(event) => setNaming(event.target.value)}
					onBlur={keep}
					onKeyDown={(event) => {
						if (event.key === "Enter") keep();
						if (event.key === "Escape") {
							event.preventDefault();
							setNaming(undefined);
						}
					}}
					className="mt-1 h-8 max-w-56 text-center text-heading font-semibold"
				/>
			) : onChange === undefined ? (
				<h2 className="mt-1.5 text-heading font-semibold text-ink">{who.name}</h2>
			) : (
				<h2 className="mt-1.5">
					<button
						type="button"
						aria-label={`${who.name}: rename`}
						className="rounded-field px-1.5 text-heading font-semibold text-ink hover:bg-paper-3"
						onClick={() => setNaming(who.name)}
					>
						{who.name}
					</button>
				</h2>
			)}
		</>
	);
}

export type RoutineRowView = {
	readonly id: string;
	readonly name: string;
	/** When, in words: "Every weekday at 8:00". */
	readonly when: string;
	readonly next?: string | undefined;
	/** The last run and what came of it, in words: "Last ran today 08:00", "Last run failed today 08:00". */
	readonly last?: string | undefined;
	readonly paused?: boolean | undefined;
	/** A run of it ended it (it is paused): why, in the run's words. Resume brings it back. */
	readonly ended?: string | undefined;
	/** Its due run waits for this provider, whose sign-in fails to renew, as the daemon says it. */
	readonly waits?: SignInWait | undefined;
	/** A change the agent asked for, waiting for the owner: what allowing it does. */
	readonly waiting?: "set up" | "change" | "stop" | "move" | undefined;
	readonly onAllow?: (() => void) | undefined;
	readonly onDecline?: (() => void) | undefined;
};

/**
 * What waits for a provider whose sign-in fails to renew says (DESIGN.md "The app"), after `what` waits ("Waits",
 * "Still looking · waking Mara waits"). Until the daemon calls the sign-in expired, banda is still checking and the
 * owner has nothing to do: "Waits for Anthropic · checking again soon". Once it does, it is theirs: "Waits for your
 * Anthropic sign-in".
 */
export const signInWaits = (what: string, waits: SignInWait) =>
	waits.expired === true
		? `${what} for your ${waits.provider} sign-in`
		: `${what} for ${waits.provider} · checking again soon`;

/**
 * What a chat says while the provider its agent thinks with has a sign-in the daemon calls expired, at its foot and on a
 * reply that failed at it (DESIGN.md "The app"): "Mara can't answer: your Anthropic sign-in expired", then Sign in again.
 */
export const cantAnswer = (agent: string, provider: string) =>
	`${agent} can't answer: your ${provider} sign-in expired`;

/**
 * A line that says what waits for a provider, with the fix beside it once the daemon calls its sign-in expired
 * (DESIGN.md "Copy"): "Waits for your Anthropic sign-in · Sign in again". Beneath a row's button, never in it.
 */
function SignInWaitLine({
	what,
	waits,
	onSignIn,
}: {
	what: string;
	waits: SignInWait;
	onSignIn?: (() => void) | undefined;
}) {
	const words = signInWaits(what, waits);
	if (waits.expired !== true || onSignIn === undefined)
		return <p className="break-words text-meta text-ink-2">{words}</p>;
	// the fix keeps its dot and the word before it: a line breaks before them, never between or in "sign-in"
	const cut = words.lastIndexOf(" ") + 1;
	return (
		<p className="break-words text-meta text-ink-2">
			{words.slice(0, cut)}
			<span className="whitespace-nowrap">
				{words.slice(cut)}
				<span aria-hidden="true" className="text-ink-3">
					{" · "}
				</span>
				<button
					type="button"
					onClick={onSignIn}
					className="font-medium text-ink underline decoration-line underline-offset-[3px] hover:decoration-ink"
				>
					Sign in again
				</button>
			</span>
		</p>
	);
}

const WAITING_ALLOW = { "set up": "Set it up", change: "Change it", stop: "Stop it", move: "Move it" } as const;

/** How many Library rows show before "Show all". */
const LIBRARY_FIRST = 5;

/**
 * The Work tab: what the agent made (its Library), then what it does on its own (Activity: its routines and watches).
 * `sections` says which show (`workSections`); with neither, one quiet line says what will, and keeps the two ways
 * to start: a routine (Add a routine) and a watch (`follow`, the Watching section's link).
 */
export function Work({
	agent,
	sections,
	library,
	activity,
	follow,
	onAddRoutine,
}: {
	agent: string;
	sections: WorkSections;
	library: ReactNode;
	activity: ReactNode;
	/** With nothing in Work, how the owner follows a link: the Watching section, empty. */
	follow?: ReactNode;
	onAddRoutine?: (() => void) | undefined;
}) {
	if (!sections.library && !sections.activity)
		return (
			<>
				<PanelSection>
					<div className="flex flex-col items-start gap-2 rounded-field bg-paper-2 p-3">
						<p className="text-ui text-ink-2">
							Nothing here yet. What {agent} makes for you, a document, a table, a page, lands here, with the routines
							and watches that wake it on its own.
						</p>
						{onAddRoutine === undefined ? null : (
							<Button variant="outline" size="sm" onClick={onAddRoutine}>
								<PlusIcon />
								Add a routine
							</Button>
						)}
					</div>
				</PanelSection>
				{follow}
			</>
		);
	return (
		<>
			{sections.library ? library : null}
			{sections.activity ? (
				<div className="flex flex-col">
					<h3 className="px-4 pt-4 text-meta font-semibold text-ink-2">Activity</h3>
					{activity}
				</div>
			) : null}
		</>
	);
}

/**
 * The Work tab's Library: what the agent published, one row per artifact at its current version (`libraryOf`), the
 * newest first; a tap opens the artifact's page. Five show, and "Show all" lists the rest in place.
 */
export function Library({
	rows,
	hrefOf,
	kindWords,
}: {
	rows: readonly LibraryRow[];
	hrefOf: (id: string) => string;
	/** An artifact's kind in words ("Document"). */
	kindWords: (kind: string) => string;
}) {
	const [all, setAll] = useState(false);
	const shown = all ? rows : rows.slice(0, LIBRARY_FIRST);
	return (
		<PanelSection title="Library">
			<ul className="-mx-2 flex flex-col">
				{shown.map((row) => (
					<li key={row.id}>
						<a
							href={hrefOf(row.id)}
							className="flex items-start gap-2.5 rounded-field px-2 py-2 hover:bg-paper-3 focus-visible:outline-2"
						>
							<FileTextIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-2" />
							<span className="flex min-w-0 flex-col">
								<span className="truncate text-ui font-medium text-ink">{row.title}</span>
								<span className="truncate text-meta text-ink-2">
									{kindWords(row.kind)}
									{row.version > 1 ? ` · Version ${row.version}` : null}
								</span>
							</span>
						</a>
					</li>
				))}
			</ul>
			{rows.length > LIBRARY_FIRST ? (
				<Button variant="ghost" size="xs" className="self-start" onClick={() => setAll(!all)}>
					{all ? "Show fewer" : `Show all ${rows.length}`}
				</Button>
			) : null}
		</PanelSection>
	);
}

/** The agent's routines, the one section always present: rows, or one example of what a routine can be. */
export function Routines({
	routines,
	agent,
	allPaused = false,
	watching = false,
	onRunNow,
	onPause,
	onAllPaused,
	onAdd,
	onOpen,
	onEdit,
	onSignIn,
}: {
	routines: readonly RoutineRowView[];
	agent: string;
	/** All of the agent's routines are paused: each row says so, and the face dims. */
	allPaused?: boolean;
	/** The agent watches something: the switch shows even with no routine, since it holds watches too. */
	watching?: boolean;
	onRunNow?: (id: string) => void;
	/** Pause one routine, or resume it. */
	onPause?: (id: string, paused: boolean) => void;
	/** Routines on (false) or all paused (true); a refusal rejects with why. */
	onAllPaused?: (paused: boolean) => Promise<unknown>;
	/** Make one: the editor, empty. */
	onAdd?: () => void;
	/** Open a routine: its detail and runs (its editor, when no `onEdit`). */
	onOpen?: (id: string) => void;
	/** Open a routine's editor. */
	onEdit?: (id: string) => void;
	/** Sign in again to a provider a routine waits for, in Settings: offered by a row whose provider's sign-in expired. */
	onSignIn?: (() => void) | undefined;
}) {
	const act = useAct();
	const turning = pauseAllWords(!allPaused);
	return (
		<PanelSection>
			<div className="flex items-center gap-2">
				{routines.length === 0 && !watching ? null : (
					// biome-ignore lint/a11y/noLabelWithoutControl: the switch inside is the control
					<label className="flex flex-1 items-center gap-2.5 text-ui text-ink">
						<Switch
							checked={!allPaused}
							{...answering(act, turning)}
							onCheckedChange={(on) => act.run(turning, onAllPaused === undefined ? undefined : () => onAllPaused(!on))}
						/>
						{routines.length === 0 ? "Watching on" : "Routines on"}
						<Going act={act} what={turning} />
					</label>
				)}
				{routines.length === 0 || onAdd === undefined ? null : (
					<Button variant="outline" size="xs" className="ml-auto" onClick={onAdd}>
						<PlusIcon />
						Add
					</Button>
				)}
			</div>
			<ActProblem act={act} />
			{routines.length === 0 ? (
				<div className="flex flex-col items-start gap-2 rounded-field bg-paper-2 p-3">
					<p className="text-ui text-ink">
						{agent} has no routines. A routine wakes {agent} on a timer, and what it finds lands in this chat.
					</p>
					<p className="text-meta text-ink-2">"Every weekday at 8:00, tell me what is on my plate today."</p>
					<Button variant="outline" size="sm" className="mt-1" disabled={onAdd === undefined} onClick={onAdd}>
						<PlusIcon />
						Add a routine
					</Button>
				</div>
			) : (
				<ul className="-mx-2 flex flex-col">
					{routines.map((routine) => (
						<RoutineRow
							key={routine.id}
							routine={routine}
							paused={allPaused || routine.paused === true}
							{...(onRunNow === undefined ? {} : { onRunNow: () => onRunNow(routine.id) })}
							{...(onOpen === undefined ? {} : { onOpen: () => onOpen(routine.id) })}
							{...(onEdit === undefined ? {} : { onEdit: () => onEdit(routine.id) })}
							{...(onPause === undefined || allPaused
								? {}
								: { onPause: () => onPause(routine.id, routine.paused !== true) })}
							onSignIn={onSignIn}
						/>
					))}
				</ul>
			)}
		</PanelSection>
	);
}

function RoutineRow({
	routine,
	paused,
	onRunNow,
	onPause,
	onOpen,
	onEdit = onOpen,
	onSignIn,
}: {
	routine: RoutineRowView;
	paused: boolean;
	onRunNow?: () => void;
	onPause?: () => void;
	onOpen?: () => void;
	onEdit?: (() => void) | undefined;
	onSignIn?: (() => void) | undefined;
}) {
	const waits = routine.waits !== undefined && routine.ended === undefined && !paused ? routine.waits : undefined;
	if (routine.waiting !== undefined)
		return (
			<li className="flex flex-col gap-2 rounded-field px-2 py-2">
				<span className="flex min-w-0 flex-col">
					<span className="truncate text-ui font-medium text-ink">{routine.name}</span>
					<span className="truncate text-meta text-ink-2">
						{routine.when} · Waiting for you to {routine.waiting === "set up" ? "set it up" : `${routine.waiting} it`}
					</span>
				</span>
				<span className="flex gap-1.5">
					<Button variant={routine.waiting === "stop" ? "destructive" : "default"} size="xs" onClick={routine.onAllow}>
						{WAITING_ALLOW[routine.waiting]}
					</Button>
					<Button variant="ghost" size="xs" onClick={routine.onDecline}>
						Don't
					</Button>
				</span>
			</li>
		);
	return (
		<li className="group/routine relative flex items-start gap-2 rounded-field px-2 py-2 hover:bg-paper-3">
			<div className="flex min-w-0 flex-1 flex-col">
				<button
					type="button"
					onClick={onOpen}
					disabled={onOpen === undefined}
					aria-label={onEdit === onOpen ? `${routine.name}: edit` : routine.name}
					className="flex min-w-0 flex-col text-left"
				>
					<span className={cn("truncate text-ui font-medium", paused ? "text-ink-2" : "text-ink")}>{routine.name}</span>
					<span className="truncate text-meta text-ink-2">
						{routine.when}
						{routine.ended !== undefined
							? " · Ended"
							: paused
								? " · Paused"
								: routine.waits !== undefined || routine.next === undefined
									? null
									: ` · Next ${routine.next}`}
					</span>
					{routine.ended !== undefined ? (
						<span className="line-clamp-2 text-meta text-ink-2">{routine.ended}</span>
					) : routine.last === undefined ? null : (
						<span className="truncate text-meta text-ink-2">{routine.last}</span>
					)}
				</button>
				{waits === undefined ? null : <SignInWaitLine what="Waits" waits={waits} onSignIn={onSignIn} />}
			</div>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button variant="ghost" size="icon-xs" className="text-ink-2" aria-label={`${routine.name}: more`}>
						<MoreHorizontalIcon />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					<DropdownMenuItem onSelect={onEdit} disabled={onEdit === undefined}>
						<PencilIcon />
						Edit
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={onRunNow}>
						<PlayIcon />
						Run now
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={onPause} disabled={onPause === undefined}>
						{paused ? <PlayIcon /> : <PauseIcon />}
						{paused ? "Resume" : "Pause"}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
		</li>
	);
}

export type { WatchRowView };

const WATCH_ALLOW = { "set up": "Follow it", change: "Change it", stop: "Stop it" } as const;

/**
 * Add's form beneath Watching's header: closed, a link being written, its first look running, or refused in the
 * daemon's words. The link stays as written through each.
 */
export type FollowForm =
	| { readonly step: "closed" }
	| { readonly step: "editing" | "looking"; readonly link: string }
	| { readonly step: "refused"; readonly link: string; readonly why: string };

/**
 * What the agent is watching (DESIGN.md "Watches"), beneath its routines: rows, each with what it follows and what
 * it last saw; Check now, Pause and Remove on the row; tapping opens the watch. Add takes a link: the first look runs
 * before the row appears, and a link nothing can follow is refused under the field.
 */
export function Watching({
	watches,
	agent,
	allPaused = false,
	inline,
	form: opened = { step: "closed" },
	onFollow,
	onCheck,
	onPause,
	onRemove,
	onOpen,
	acted,
	onSignIn,
}: {
	watches: readonly WatchRowView[];
	agent: string;
	/** Everything of the agent's is paused: each row says so. */
	allPaused?: boolean;
	/** The object drawn inline, as the owner's references are (its mark, state and title), by its reference; else its name. */
	inline?: ((ref: string, name: string) => ReactNode) | undefined;
	/** Add's form as it opens; closed unless the specimen shows it open. */
	form?: FollowForm;
	/** Follow a link for the agent; rejects with why the daemon refused, which the form says. */
	onFollow?: (link: string) => Promise<unknown>;
	/**
	 * Look now; this, Pause and Remove reject with the daemon's refusal, which the row says beneath it (`useActOn`),
	 * focus back on its menu's button.
	 */
	onCheck?: (id: string) => Promise<unknown>;
	/** Pause one watch, or resume it. */
	onPause?: (id: string, paused: boolean) => Promise<unknown>;
	/** Stop it: asked first, as every destructive action is. */
	onRemove?: (id: string) => Promise<unknown>;
	/** Open a watch. */
	onOpen?: (id: string) => void;
	/** A row's answer as the specimen draws it, by the watch's id: under way, or refused. */
	acted?: Readonly<Record<string, Acted>> | undefined;
	/** Sign in again to a provider a watch's wake waits for, in Settings: offered by a row whose provider's sign-in expired. */
	onSignIn?: (() => void) | undefined;
}) {
	const [form, setForm] = useState<FollowForm>(opened);
	const follow = (link: string) => {
		if (onFollow === undefined || link.trim() === "") return;
		setForm({ step: "looking", link });
		onFollow(link.trim()).then(
			() => setForm({ step: "closed" }),
			(refused: unknown) => setForm({ step: "refused", link, why: failureWords(refused) }),
		);
	};
	return (
		<PanelSection
			title="Watching"
			action={
				onFollow === undefined || form.step !== "closed" ? undefined : (
					<Button variant="outline" size="xs" onClick={() => setForm({ step: "editing", link: "" })}>
						<PlusIcon />
						Add
					</Button>
				)
			}
		>
			{form.step === "closed" ? null : (
				<form
					className="flex flex-col gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						follow(form.link);
					}}
				>
					<Input
						autoFocus
						aria-label="Link to follow"
						aria-invalid={form.step === "refused"}
						placeholder="https://github.com/owner/repo/pull/1"
						value={form.link}
						disabled={form.step === "looking"}
						onChange={(event) => setForm({ step: "editing", link: event.target.value })}
					/>
					{form.step === "refused" ? (
						<p role="alert" className="text-meta text-danger">
							{form.why}
						</p>
					) : null}
					<span className="flex gap-1.5">
						<Button type="submit" size="xs" disabled={form.step === "looking" || form.link.trim() === ""}>
							{form.step === "looking" ? <Spinner data-icon="inline-start" /> : null}
							{form.step === "looking" ? "Looking…" : "Follow"}
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="xs"
							disabled={form.step === "looking"}
							onClick={() => setForm({ step: "closed" })}
						>
							Cancel
						</Button>
					</span>
				</form>
			)}
			{watches.length === 0 ? (
				form.step === "closed" ? (
					<p className="text-meta text-ink-2">Paste a link and {agent} wakes when it changes.</p>
				) : null
			) : (
				<ul className="-mx-2 flex flex-col">
					{watches.map((watch) => (
						<WatchRow
							key={watch.id}
							watch={watch}
							agent={agent}
							{...(inline === undefined ? {} : { inline })}
							paused={allPaused || watch.paused === true}
							acted={acted?.[watch.id]}
							{...(onCheck === undefined ? {} : { onCheck: () => onCheck(watch.id) })}
							{...(onOpen === undefined ? {} : { onOpen: () => onOpen(watch.id) })}
							{...(onRemove === undefined ? {} : { onRemove: () => onRemove(watch.id) })}
							{...(onPause === undefined || allPaused
								? {}
								: { onPause: () => onPause(watch.id, watch.paused !== true) })}
							onSignIn={onSignIn}
						/>
					))}
				</ul>
			)}
		</PanelSection>
	);
}

function WatchRow({
	watch,
	agent,
	paused,
	inline,
	onCheck,
	onPause,
	onRemove,
	onOpen,
	acted,
	onSignIn,
}: {
	watch: WatchRowView;
	agent: string;
	paused: boolean;
	inline?: ((ref: string, name: string) => ReactNode) | undefined;
	onCheck?: () => Promise<unknown>;
	onPause?: () => Promise<unknown>;
	onRemove?: () => Promise<unknown>;
	onOpen?: () => void;
	/** The specimen's answer, standing in for one the owner gave. */
	acted?: Acted | undefined;
	onSignIn?: (() => void) | undefined;
}) {
	// stopping is asked first: the menu item opens the confirm, which the closing menu cannot hold
	const [stopping, setStopping] = useState(false);
	// a refusal is of how the watch stood: the change it answered, its pause, its last look
	const answers = useActOn(watch.stands ?? "");
	const act = acted === undefined ? answers : { ...answers, ...acted };
	// the reason no one can allow a change is its one answer's description, for a screen reader on Don't
	const why = useId();
	const title = watch.object === undefined || inline === undefined ? watch.name : inline(watch.object.ref, watch.name);
	if (watch.waiting !== undefined) {
		// the confirm is of the watch as it stood: a change waiting ends it, and it does not come back unasked
		if (stopping) setStopping(false);
		const did = WATCH_ALLOW[watch.waiting].toLowerCase();
		const no = watch.waiting === "stop" ? "keep it" : "decline it";
		return (
			<li className="flex flex-col gap-2 rounded-field px-2 py-2">
				<span className="flex min-w-0 flex-col">
					<span className="truncate text-ui font-medium text-ink">{watch.name}</span>
					{watch.unreadable === undefined ? (
						<span className="truncate text-meta text-ink-2">
							{watch.until === undefined ? "" : `${watch.until} · `}Waiting for you to{" "}
							{watch.waiting === "set up" ? "set it up" : `${watch.waiting} it`}
						</span>
					) : null}
					{watch.retarget === undefined ? null : (
						<span className="text-meta text-ink [overflow-wrap:anywhere]" data-watch-retarget>
							Would follow {watch.retarget.to} instead of {watch.retarget.from}
						</span>
					)}
					{watch.unasked === true ? (
						<span className="text-meta text-danger">
							{agent} didn't ask for this: it was written{" "}
							{watch.shared === true ? "in the shared watches" : "in its folder"} some other way.
							{watch.waiting === "stop" || watch.unreadable !== undefined ? "" : ` Allowed, it wakes ${agent}.`}
						</span>
					) : null}
					{watch.unreadable === undefined ? null : (
						// no one can allow it: said before any answer, in place of what it waits for
						<span id={why} className="text-meta text-danger [overflow-wrap:anywhere]" role="note" data-watch-unreadable>
							{watch.unreadable}
						</span>
					)}
				</span>
				{/* an allow pressed before the row knew is refused in the same words: said once */}
				{act.problem === watch.unreadable ? null : <ActProblem act={act} />}
				<span className="flex gap-1.5">
					{watch.unreadable !== undefined ? null : (
						<Button
							variant={watch.waiting === "stop" ? "destructive" : "default"}
							size="xs"
							{...answering(act, did)}
							onClick={() => act.run(did, watch.onAllow)}
						>
							<Going act={act} what={did} />
							{WATCH_ALLOW[watch.waiting]}
						</Button>
					)}
					<Button
						variant={watch.unreadable === undefined ? "ghost" : "default"}
						size="xs"
						{...answering(act, no)}
						{...(watch.unreadable === undefined
							? {}
							: {
									"aria-describedby":
										act.problem === undefined || act.problem === watch.unreadable ? why : `${why} ${act.id}`,
								})}
						onClick={() => act.run(no, watch.onDecline)}
					>
						<Going act={act} what={no} />
						Don't
					</Button>
				</span>
			</li>
		);
	}
	const quiet = paused || watch.done === true;
	// one line for the object, one beneath for what ends it and what holds it; the rest is in the menu
	const state =
		watch.done === true
			? watch.ended === true
				? "Ended"
				: "Done"
			: paused
				? "Paused"
				: watch.behind === true
					? "Behind"
					: watch.twins !== undefined
						? "Followed twice"
						: null;
	// a look that could not read says why once on the row: in the line beneath it while that shows, else in its subline
	const broken = watch.failing === true && watch.done !== true;
	const failing = broken && act.problem === undefined;
	// it goes on looking; what waits is waking its agent, said whole, beneath the row's button with its fix
	const waits = broken || quiet ? undefined : watch.waits;
	const subline = failing
		? watch.saw
		: waits !== undefined
			? undefined
			: [watch.until, state].filter((part) => part !== undefined && part !== null).join(" · ");
	// what the menu's answers do, in the words a refusal names them by
	const check = "check it";
	const pause = paused ? "resume it" : "pause it";
	const remove = watch.done === true ? "remove it" : "stop following it";
	return (
		<li className="group/watch relative flex flex-col gap-1 rounded-field px-2 py-2 hover:bg-paper-3">
			<span className="flex min-w-0 items-center gap-2">
				<div className="flex min-w-0 flex-1 flex-col">
					<button
						type="button"
						onClick={onOpen}
						disabled={onOpen === undefined}
						aria-label={`${watch.name}: open`}
						className="flex min-w-0 flex-col text-left"
					>
						<span
							className={cn("flex min-w-0 items-baseline gap-1 text-ui font-medium", quiet ? "text-ink-2" : "text-ink")}
						>
							<span className="min-w-0 truncate">{title}</span>
							{watch.service === undefined || watch.object !== undefined ? null : (
								<span className="shrink-0 font-normal text-ink-2"> · {watch.service}</span>
							)}
						</span>
						{subline === undefined || subline === "" ? null : (
							<span
								className={cn(
									"text-meta",
									watch.stopped === true
										? "break-words text-ink-2"
										: watch.unreadable !== undefined
											? // who, what and the fix, whole: cut off, the row would name no fix
												"break-words text-danger"
											: failing
												? "truncate text-danger"
												: "truncate text-ink-2",
								)}
							>
								{subline}
							</span>
						)}
					</button>
					{waits === undefined ? null : (
						<SignInWaitLine what={`Still looking · waking ${agent} waits`} waits={waits} onSignIn={onSignIn} />
					)}
				</div>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						{/* the menu's button stands for its answers: busy while one goes, described by its refusal */}
						<Button
							variant="ghost"
							size="icon-xs"
							{...answering(act, act.busy ?? "")}
							className="text-ink-2 aria-disabled:opacity-40"
							aria-label={`${watch.name}: more`}
						>
							{act.busy === undefined ? <MoreHorizontalIcon /> : <Going act={act} what={act.busy} />}
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="min-w-60 max-w-72">
						{watch.saw === undefined && (watch.next === undefined || quiet) ? null : (
							<>
								<DropdownMenuLabel className="flex flex-col gap-0.5 font-normal text-meta text-ink-2">
									{watch.saw === undefined ? null : (
										<span
											className={cn("line-clamp-3", watch.failing === true && watch.stopped !== true && "text-danger")}
										>
											{watch.saw}
										</span>
									)}
									{watch.next === undefined || quiet ? null : <span>Next look {watch.next}</span>}
								</DropdownMenuLabel>
								<DropdownMenuSeparator />
							</>
						)}
						{watch.done === true ? null : (
							<DropdownMenuItem onSelect={() => act.run(check, onCheck)} disabled={onCheck === undefined}>
								<PlayIcon />
								Check now
							</DropdownMenuItem>
						)}
						{watch.done === true ? null : (
							<DropdownMenuItem onSelect={() => act.run(pause, onPause)} disabled={onPause === undefined}>
								{paused ? <PlayIcon /> : <PauseIcon />}
								{paused ? "Resume" : "Pause"}
							</DropdownMenuItem>
						)}
						<DropdownMenuItem
							variant="destructive"
							onSelect={() => (watch.done === true ? act.run(remove, onRemove) : setStopping(true))}
							disabled={onRemove === undefined}
						>
							<XIcon />
							{watch.done === true ? "Remove" : "Stop"}
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
				<Confirm
					open={stopping}
					onOpenChange={setStopping}
					title={`Stop following ${watch.name}?`}
					body={`${agent} stops looking at it, and no longer wakes for what changes there. What it saw stays in the chat.`}
					action="Stop"
					keep="Keep following"
					onConfirm={() => act.run(remove, onRemove)}
				/>
			</span>
			<ActProblem act={act} />
		</li>
	);
}

/** The top of a section that replaced the panel's content: back, a title, and its own actions. */
export function PanelBar({
	title,
	detail,
	actions,
	onBack,
}: {
	title: string;
	detail?: string | undefined;
	actions?: ReactNode;
	onBack?: (() => void) | undefined;
}) {
	return (
		<div className="flex h-12 shrink-0 items-center gap-1 border-b border-line-soft px-2">
			<Button variant="ghost" size="icon-sm" aria-label="Back" className="text-ink-2" onClick={onBack}>
				<ChevronLeftIcon className="size-5" />
			</Button>
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate text-ui font-semibold text-ink">{title}</span>
				{detail === undefined ? null : <span className="truncate text-meta text-ink-2">{detail}</span>}
			</span>
			{actions}
		</div>
	);
}

/** What archiving group `name` does, as its confirm says it. */
export function archiveGroupWords(name: string) {
	return {
		title: `Archive ${name}?`,
		body: `${name} leaves the band and what its members are doing there stops. Its messages stay; restore it from Settings.`,
	};
}

/**
 * A group's panel: its faces and name, its members, who may join (none once it holds `most`), and Archive. No tabs: a
 * group keeps nothing else. A group may have nobody in it yet.
 */
export function GroupPanel({
	name,
	members,
	others,
	most,
	onRename,
	onAdd,
	onRemove,
	onArchive,
}: {
	name: string;
	members: readonly (Who & {
		readonly id: string;
		readonly state?: FaceState | undefined;
		readonly paused?: boolean;
	})[];
	/** Agents of the band not in it, who may be added. */
	others: readonly (Who & { readonly id: string })[];
	/** Each change to the group rejects with why the daemon refused it, said where it was asked for. */
	onRename?: (name: string) => Promise<unknown>;
	onAdd?: (who: Who & { readonly id: string }) => Promise<unknown>;
	onRemove?: (who: Who & { readonly id: string }) => Promise<unknown>;
	/** The agents a group holds at most, from Settings. */
	most?: number | undefined;
	onArchive?: () => Promise<unknown>;
}) {
	const [editing, setEditing] = useState(false);
	const naming = useAct();
	const removing = useAct();
	const adding = useAct();
	const archiving = useAct();
	const full = most !== undefined && members.length >= most;
	// what renaming and archiving do, as the panel says while they go and when they are refused, by the group's name
	const rename = `rename ${name}`;
	const archive = `archive ${name}`;
	return (
		<>
			<PanelSection className="relative">
				<div className="flex flex-col items-center gap-2 pt-2 pb-1 text-center">
					<FaceStack faces={members} name={name} size="panel" />
					{editing ? (
						<form
							className="mt-1 flex w-full gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								const next = new FormData(event.currentTarget).get("name");
								if (typeof next !== "string" || next.trim() === "" || next.trim() === name || onRename === undefined)
									return setEditing(false);
								// the form stays until the new name holds: refused, it says why under it, the name as typed
								naming.run(rename, () => onRename(next.trim()).then(() => setEditing(false)));
							}}
						>
							<Input name="name" defaultValue={name} aria-label="The group's name" className="h-8 flex-1" autoFocus />
							<Button type="submit" size="sm" {...answering(naming, rename)}>
								<Going act={naming} what={rename} />
								Save
							</Button>
						</form>
					) : (
						<button
							type="button"
							onClick={() => setEditing(onRename !== undefined)}
							className="group/name mt-1 flex items-center gap-1.5 rounded-field px-1.5 text-heading font-semibold text-ink hover:bg-paper-3"
							aria-label={`${name}: rename`}
						>
							{name}
							{onRename === undefined ? null : (
								<PencilIcon aria-hidden="true" className="size-3.5 text-ink-3 group-hover/name:text-ink-2" />
							)}
						</button>
					)}
					{editing ? <ActProblem act={naming} /> : null}
					<p className="text-meta text-ink-2">
						{members.length === 0
							? "Nobody is in it yet"
							: `${members.length === 1 ? "1 agent" : `${members.length} agents`} · a message asks everyone unless it mentions one`}
					</p>
				</div>
			</PanelSection>
			<PanelSection title="Members">
				{members.length === 0 ? <p className="text-ui text-ink-2">Add agents below to start asking them.</p> : null}
				<ul className="-mx-2 flex flex-col">
					{members.map((member) => (
						<li
							key={member.name}
							className="group/member flex h-10 items-center gap-2.5 rounded-field px-2 hover:bg-paper-3"
						>
							<Face
								face={member.face}
								name={member.name}
								size="message"
								state={member.state ?? "idle"}
								paused={member.paused ?? false}
							/>
							<span className="flex-1 text-ui text-ink">{member.name}</span>
							{onRemove === undefined ? null : (
								<Confirm
									title={`Remove ${member.name}?`}
									body={`${member.name} leaves this group: it no longer sees what is said here. Its own chat is kept.`}
									action="Remove"
									keep={`Keep ${member.name}`}
									onConfirm={() => removing.run(`remove ${member.name}`, () => onRemove(member))}
								>
									<Button
										variant="destructive"
										size="xs"
										{...answering(removing, `remove ${member.name}`)}
										className={cn(
											"opacity-0 group-hover/member:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
											"aria-disabled:opacity-40",
											removing.busy === `remove ${member.name}` && "opacity-100",
										)}
									>
										<Going act={removing} what={`remove ${member.name}`} />
										Remove
									</Button>
								</Confirm>
							)}
						</li>
					))}
				</ul>
				<ActProblem act={removing} />
			</PanelSection>
			{others.length === 0 ? null : full ? (
				<PanelSection title="Add to the group">
					<p className="text-ui text-ink-2">It holds {most} agents, the most a group may. Settings can allow more.</p>
				</PanelSection>
			) : (
				<PanelSection title="Add to the group">
					<ul className="-mx-2 flex flex-col">
						{others.map((other) => (
							<li key={other.name}>
								<button
									type="button"
									{...answering(adding, `add ${other.name}`)}
									onClick={() => adding.run(`add ${other.name}`, onAdd === undefined ? undefined : () => onAdd(other))}
									className="flex h-10 w-full items-center gap-2.5 rounded-field px-2 text-left hover:bg-paper-3 aria-disabled:opacity-40"
								>
									<Face face={other.face} name={other.name} size="message" />
									<span className="flex-1 text-ui text-ink-2">{other.name}</span>
									{adding.busy === `add ${other.name}` ? (
										<Going act={adding} what={`add ${other.name}`} />
									) : (
										<PlusIcon aria-hidden="true" className="size-4 text-ink-3" />
									)}
								</button>
							</li>
						))}
					</ul>
					<ActProblem act={adding} />
				</PanelSection>
			)}
			{onArchive === undefined ? null : (
				<PanelSection title="Archive">
					<Confirm
						{...archiveGroupWords(name)}
						action="Archive"
						keep={`Keep ${name}`}
						onConfirm={() => archiving.run(archive, onArchive)}
					>
						<Button
							variant="destructive"
							size="sm"
							{...answering(archiving, archive)}
							className={cn("mt-2 self-start", answering(archiving, archive).className)}
						>
							{archiving.busy === archive ? <Going act={archiving} what={archive} /> : <ArchiveIcon />}
							Archive the group
						</Button>
					</Confirm>
					<ActProblem act={archiving} />
				</PanelSection>
			)}
		</>
	);
}
