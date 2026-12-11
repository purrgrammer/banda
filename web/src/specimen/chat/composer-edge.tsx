/**
 * Proposal: the composer's edge. What the owner answers sits in the composer (the message replied to, else an open
 * ask); where they can go sits in a pill of its own above it (back, the asks, mentions, reactions, the latest). The
 * feed ends above both, so neither ever covers a message. The chat's row in the list draws the same `Attention`.
 */
import {
	ArrowDownIcon,
	ArrowUpIcon,
	AtSignIcon,
	CornerUpLeftIcon,
	HandIcon,
	HeartIcon,
	MicIcon,
	PaperclipIcon,
	Undo2Icon,
	XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Face, FaceStack } from "../../chat/Face.tsx";
import type { Who } from "../../chat/types.ts";
import { MARA, OCTO, SANCHO } from "../fixtures.ts";
import { Section } from "../stage.tsx";

type Jump = { readonly kind: "ask" | "mention" | "reaction" | "latest"; readonly count: number };

const JUMP: Record<Jump["kind"], { icon: ReactNode; label: string }> = {
	mention: { icon: <AtSignIcon className="size-4" />, label: "Jump to a mention" },
	reaction: { icon: <HeartIcon className="size-4" />, label: "Jump to a reaction" },
	ask: { icon: <HandIcon className="size-4" />, label: "Jump to what waits on you" },
	latest: { icon: <ArrowDownIcon className="size-4" />, label: "Jump to the latest" },
};

function Line({ mine = false, children }: { mine?: boolean; children: ReactNode }) {
	return (
		<div className={cn("flex", mine && "justify-end")}>
			<p className={cn("max-w-[75%] rounded-card px-3 py-2 text-ui text-ink", mine ? "bg-paper-3" : "bg-paper-2")}>
				{children}
			</p>
		</div>
	);
}

/** A message that answers another: the quoted one above its words, a tap on it goes there. */
function Quoted({ who, quote, children }: { who: string; quote: string; children: ReactNode }) {
	return (
		<div className="flex justify-end">
			<div className="flex max-w-[75%] flex-col gap-1 rounded-card bg-paper-3 p-1.5 pb-2">
				<button
					type="button"
					className="flex min-w-0 flex-col rounded-field border-ink-2 border-l-2 bg-paper/60 px-2 py-1 text-left hover:bg-paper"
				>
					<span className="text-meta font-semibold text-ink">{who}</span>
					<span className="truncate text-meta text-ink-2">{quote}</span>
				</button>
				<span className="px-1.5 text-ui text-ink">{children}</span>
			</div>
		</div>
	);
}

/** The message being answered, on the composer: who and their first line, and a way out. */
function ReplyBar({ who, quote, trailing }: { who: string; quote: string; trailing?: ReactNode }) {
	return (
		<div className="flex h-11 items-center gap-2 border-line-soft border-b pr-1.5 pl-3">
			<CornerUpLeftIcon className="size-4 shrink-0 text-ink-2" />
			<span className="flex min-w-0 flex-1 flex-col border-ink-2 border-l-2 pl-2 leading-tight">
				<span className="text-meta font-semibold text-ink">{who}</span>
				<span className="truncate text-meta text-ink-2">{quote}</span>
			</span>
			{trailing}
			<button
				type="button"
				aria-label="Don't reply"
				className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-paper-3 hover:text-ink"
			>
				<XIcon className="size-4" />
			</button>
		</div>
	);
}

/** The dock's jumps alone, small: for a row that something else leads. */
function JumpButtons({ jumps }: { jumps: readonly Jump[] }) {
	return (
		<span className="flex shrink-0 items-center">
			{jumps.map((jump) => (
				<button
					key={jump.kind}
					type="button"
					aria-label={`${JUMP[jump.kind].label}, ${jump.count}`}
					className="inline-flex h-7 items-center gap-1 rounded-full px-1.5 text-meta font-semibold text-ink-2 hover:bg-paper-3 hover:text-ink"
				>
					{JUMP[jump.kind].icon}
					{jump.count}
				</button>
			))}
		</span>
	);
}

function Lit({ children }: { children: ReactNode }) {
	return <div className="rounded-card bg-ink/5 py-1 ring-1 ring-ink/15">{children}</div>;
}

/** What a chat holds for the owner, as the daemon would count it: the one source for its row and its edge. */
type Attention = {
	/** Open asks, oldest first, in a few words each. */
	readonly asks: readonly string[];
	readonly mentions: number;
	readonly reactions: number;
	/** Messages not seen yet; a reaction is never one. */
	readonly unread: number;
};

/** What only the open chat knows: what the owner answers, whether they can go back, whether unread lies below. */
type Local = {
	readonly reply?: { readonly who: string; readonly quote: string; readonly ask?: boolean };
	readonly back?: boolean;
	readonly scrolled?: boolean;
};

/** What the composer's edge has to say, whatever draws it. */
type Edge = {
	readonly reply?: { readonly who: string; readonly quote: string };
	readonly back?: boolean;
	/** Asks still open that this reply does not answer; the first one's words. */
	readonly ask?: { readonly words: string; readonly count: number };
	readonly mention: number;
	readonly reaction: number;
	readonly latest: number;
};

function edgeOf(attention: Attention, local: Local): Edge {
	// the ask being answered leaves the edge: it is the reply now
	const asks = local.reply?.ask ? attention.asks.slice(1) : attention.asks;
	const [first] = asks;
	return {
		...(local.reply === undefined ? {} : { reply: { who: local.reply.who, quote: local.reply.quote } }),
		...(local.back ? { back: true } : {}),
		...(first === undefined ? {} : { ask: { words: first, count: asks.length } }),
		mention: attention.mentions,
		reaction: attention.reactions,
		// at the bottom, what came is on screen: only scrolled up is there a latest to go to
		latest: local.scrolled ? attention.unread : 0,
	};
}

type Chat = {
	readonly name: string;
	readonly faces: readonly Who[];
	readonly excerpt: string;
	readonly by?: string;
	readonly time: string;
};

type Scenario = {
	readonly id: string;
	readonly label: string;
	readonly chat: Chat;
	readonly attention: Attention;
	readonly local?: Local;
	readonly feed: ReactNode;
};

const none: Attention = { asks: [], mentions: 0, reactions: 0, unread: 0 };

const TRIP: Chat = { name: "Trip", faces: [SANCHO, MARA], excerpt: "Saturday it is.", by: "You", time: "10:42" };

const SCENARIOS: readonly Scenario[] = [
	{
		id: "quiet",
		label: "Nothing for you",
		chat: TRIP,
		attention: none,
		feed: (
			<>
				<Line>Mara: Flights are cheapest Saturday morning.</Line>
				<Line mine>Saturday it is.</Line>
			</>
		),
	},
	{
		id: "reaction",
		label: "Mara reacted to you",
		chat: TRIP,
		attention: { ...none, reactions: 1 },
		feed: (
			<>
				<Line>Mara: Flights are cheapest Saturday morning.</Line>
				<Line mine>Saturday it is.</Line>
			</>
		),
	},
	{
		id: "ask",
		label: "An agent asks",
		chat: { name: "Mara", faces: [MARA], excerpt: "Book the 9:15?", time: "10:44" },
		attention: { ...none, asks: ["book the 9:15?"], unread: 1 },
		feed: (
			<>
				<Line mine>Saturday it is.</Line>
				<Line>Book the 9:15?</Line>
			</>
		),
	},
	{
		id: "busy",
		label: "Busy group, scrolled up",
		chat: { ...TRIP, excerpt: "I'll hold the hotel too.", by: "Sancho", time: "10:51" },
		attention: { asks: ["Mara: book the 9:15?", "Sancho: hold the hotel?"], mentions: 1, reactions: 2, unread: 3 },
		local: { scrolled: true },
		feed: (
			<>
				<Line mine>Can you two find a weekend for Lisbon?</Line>
				<Line>Sancho: Saturday the 14th is free.</Line>
			</>
		),
	},
	{
		id: "replying",
		label: "Replying to the ask, more waiting",
		chat: { ...TRIP, excerpt: "I'll hold the hotel too.", by: "Sancho", time: "10:51" },
		attention: { asks: ["Mara: book the 9:15?", "Sancho: hold the hotel?"], mentions: 1, reactions: 2, unread: 0 },
		local: { reply: { who: "Mara", quote: "Book the 9:15?", ask: true } },
		feed: (
			<>
				<Line mine>Saturday it is.</Line>
				<Lit>
					<Line>Mara: Book the 9:15?</Line>
				</Lit>
			</>
		),
	},
	{
		id: "back",
		label: "Replying, after following a quote up",
		chat: { ...TRIP, excerpt: "Checked in for Saturday.", by: "Mara", time: "11:02" },
		attention: { ...none, reactions: 1, unread: 4 },
		local: { reply: { who: "Sancho", quote: "Saturday the 14th is free." }, back: true, scrolled: true },
		feed: (
			<>
				<Line mine>Can you two find a weekend for Lisbon?</Line>
				<Lit>
					<Line>Sancho: Saturday the 14th is free.</Line>
				</Lit>
			</>
		),
	},
	{
		id: "everything",
		label: "Replying, with everything waiting",
		chat: { ...TRIP, excerpt: "Checked in for Saturday.", by: "Mara", time: "11:02" },
		attention: {
			asks: ["Mara: book the 9:15?", "Sancho: hold the hotel?", "Mara: window or aisle?"],
			mentions: 1,
			reactions: 2,
			unread: 3,
		},
		local: { reply: { who: "Mara", quote: "Book the 9:15?", ask: true }, back: true, scrolled: true },
		feed: (
			<>
				<Line mine>Saturday it is.</Line>
				<Lit>
					<Line>Mara: Book the 9:15?</Line>
				</Lit>
			</>
		),
	},
	{
		id: "sent",
		label: "Sent: the answer carries its quote",
		chat: { ...TRIP, excerpt: "Yes, book it.", by: "You", time: "10:46" },
		attention: { ...none, reactions: 1 },
		feed: (
			<>
				<Line>Mara: Book the 9:15?</Line>
				<Line>Sancho: The hotel has a late checkout too.</Line>
				<Quoted who="Mara" quote="Book the 9:15?">
					Yes, book it.
				</Quoted>
			</>
		),
	},
	{
		id: "long",
		label: "A long ask",
		chat: { name: "Octo", faces: [OCTO], excerpt: "Green, except one flaky e2e.", time: "10:31" },
		attention: {
			...none,
			asks: ["merge #34 now, or wait for the flaky e2e run to finish a second time?"],
			reactions: 1,
			unread: 1,
		},
		feed: (
			<>
				<Line mine>Rerun CI on #34.</Line>
				<Line>Green, except one flaky e2e.</Line>
			</>
		),
	},
];

const chip = "inline-flex h-5 min-w-5 shrink-0 items-center justify-center gap-0.5 rounded-full px-1.5 text-meta";

type RowChip = "ask" | "mention" | "unread" | "reaction";

/**
 * The row's chips: three at most, so the excerpt keeps its room. When more would show, the quietest gives way first: a
 * reaction, then a mention. Drawn in a fixed order, the unread count last, where the eye looks for it.
 */
function chipsOf(attention: Attention): readonly RowChip[] {
	const present = (["ask", "mention", "unread", "reaction"] as const).filter((kind) =>
		kind === "ask"
			? attention.asks.length > 0
			: kind === "mention"
				? attention.mentions > 0
				: kind === "unread"
					? attention.unread > 0
					: attention.reactions > 0,
	);
	const kept = present.slice(0, 3);
	return (["ask", "mention", "reaction", "unread"] as const).filter((kind) => kept.includes(kind));
}

function Chip({ kind, attention }: { kind: RowChip; attention: Attention }) {
	switch (kind) {
		case "ask":
			return (
				<span className={cn(chip, "font-semibold text-ink ring-1 ring-ink ring-inset")} title="Waiting on you">
					<HandIcon className="size-3" />
					{attention.asks.length > 1 ? attention.asks.length : null}
				</span>
			);
		case "mention":
			return (
				<span className={cn(chip, "font-semibold text-ink ring-1 ring-ink ring-inset")} title="Mentions you">
					<AtSignIcon className="size-3" />
					{attention.mentions > 1 ? attention.mentions : null}
				</span>
			);
		case "reaction":
			return (
				<span className={cn(chip, "bg-paper-3 font-medium text-ink-2")} title="Reacted to you">
					<HeartIcon className="size-3" />
					{attention.reactions > 1 ? attention.reactions : null}
				</span>
			);
		case "unread":
			return <span className={cn(chip, "bg-ink font-semibold text-paper")}>{attention.unread}</span>;
	}
}

/** The chat's row in the list: an ask leads the excerpt; a reaction never bolds the row. */
function ListRow({ chat, attention }: { chat: Chat; attention: Attention }) {
	const [first] = chat.faces;
	const [ask] = attention.asks;
	const loud = attention.unread > 0 || ask !== undefined || attention.mentions > 0;
	return (
		<div className="flex h-[var(--row-height)] w-full items-center gap-2 rounded-tile px-1">
			{chat.faces.length > 1 || first === undefined ? (
				<FaceStack faces={chat.faces} name={chat.name} waiting={ask !== undefined} />
			) : (
				<Face face={first.face} name={chat.name} waiting={ask !== undefined} />
			)}
			<span className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className="flex items-baseline gap-2">
					<span className={cn("truncate text-ui text-ink", loud ? "font-semibold" : "font-medium")}>{chat.name}</span>
					<span className={cn("ml-auto shrink-0 text-meta", attention.unread > 0 ? "text-ink" : "text-ink-2")}>
						{chat.time}
					</span>
				</span>
				<span className="flex items-center gap-1.5">
					<span className={cn("min-w-0 flex-1 truncate text-ui", loud ? "text-ink" : "text-ink-2")}>
						{ask !== undefined ? (
							<span className="font-medium">{ask}</span>
						) : (
							<>
								{chat.by === undefined ? null : (
									<span className={attention.unread > 0 ? "text-ink-2" : undefined}>{chat.by}: </span>
								)}
								{chat.excerpt}
							</>
						)}
					</span>
					{chipsOf(attention).map((kind) => (
						<Chip key={kind} kind={kind} attention={attention} />
					))}
				</span>
			</span>
		</div>
	);
}

const jumpsOf = (edge: Edge): readonly Jump[] =>
	(
		[
			{ kind: "mention", count: edge.mention },
			{ kind: "reaction", count: edge.reaction },
			{ kind: "latest", count: edge.latest },
		] as const
	).filter((jump) => jump.count > 0);

const small = "inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-1.5 text-meta font-semibold";

function AskLead({ ask }: { ask: NonNullable<Edge["ask"]> }) {
	return (
		<button type="button" className={cn(small, "min-w-0 shrink px-2 font-medium text-ink hover:bg-paper-3")}>
			<HandIcon className="size-3.5 shrink-0" />
			<span className="truncate">{ask.words}</span>
			{ask.count > 1 ? <span className="shrink-0 text-ink-2">+{ask.count - 1}</span> : null}
		</button>
	);
}

function AskChip({ count }: { count: number }) {
	return (
		<button
			type="button"
			aria-label={`What waits on you, ${count}`}
			className={cn(small, "text-ink ring-1 ring-ink ring-inset")}
		>
			<HandIcon className="size-3.5" />
			{count}
		</button>
	);
}

function BackChip({ words = false }: { words?: boolean }) {
	return (
		<button
			type="button"
			aria-label="Back to where you were"
			className={cn(small, "text-ink hover:bg-paper-3", words && "px-2 font-medium")}
		>
			<Undo2Icon className="size-3.5" />
			{words ? "Back to where you were" : null}
		</button>
	);
}

/** C: context in the composer (the reply, else the ask); navigation in a lane of its own above it, right-aligned. */
function Lane({ edge }: { edge: Edge }) {
	const jumps = jumpsOf(edge);
	const ask = edge.reply !== undefined && edge.ask !== undefined;
	if (!edge.back && !ask && jumps.length === 0) return null;
	return (
		<div className="flex justify-end pb-1.5">
			<div className="inline-flex h-8 items-center rounded-full bg-paper px-0.5 shadow-composer">
				{edge.back ? <BackChip /> : null}
				{ask ? <AskChip count={edge.ask?.count ?? 0} /> : null}
				<JumpButtons jumps={jumps} />
			</div>
		</div>
	);
}

function EdgeContext({ edge }: { edge: Edge }) {
	if (edge.reply !== undefined) return <ReplyBar who={edge.reply.who} quote={edge.reply.quote} />;
	if (edge.ask === undefined) return null;
	return (
		<div className="flex h-9 items-center border-line-soft border-b px-1.5">
			<AskLead ask={edge.ask} />
		</div>
	);
}

/** The composer as the app draws it: attach, the words, voice and send, in one row. */
function Composer({ to, top }: { to: string; top?: ReactNode }) {
	return (
		<div className="overflow-hidden rounded-tile bg-paper shadow-composer">
			{top}
			<div className="flex items-center gap-1 p-1.5">
				<span className="inline-flex size-8 items-center justify-center text-ink-2">
					<PaperclipIcon className="size-4" />
				</span>
				<span className="flex-1 px-1 text-body text-ink-2">Message {to}</span>
				<span className="inline-flex size-8 items-center justify-center text-ink-2">
					<MicIcon className="size-4" />
				</span>
				<span className="inline-flex size-8 items-center justify-center rounded-full bg-ink text-paper">
					<ArrowUpIcon className="size-4" />
				</span>
			</div>
		</div>
	);
}

function Frame({ scenario }: { scenario: Scenario }) {
	const edge = edgeOf(scenario.attention, scenario.local ?? {});
	return (
		<div className="flex w-[320px] max-w-full flex-col gap-1.5">
			<p className="text-meta font-medium text-ink-2">{scenario.label}</p>
			<div className="rounded-tile bg-paper-2 p-1.5">
				<ListRow chat={scenario.chat} attention={scenario.attention} />
			</div>
			<div className="flex h-[250px] shrink-0 flex-col overflow-hidden rounded-card border border-line-soft bg-paper">
				<div className="flex min-h-0 flex-1 flex-col justify-end gap-2 overflow-hidden p-3">{scenario.feed}</div>
				<div className="px-2 pb-2">
					<Lane edge={edge} />
					<Composer to={scenario.chat.name} top={<EdgeContext edge={edge} />} />
				</div>
			</div>
		</div>
	);
}

export function ComposerEdge() {
	return (
		<Section
			id="composer-edge"
			wide
			note="Each chat as the list shows it, then open. One count per chat feeds both: the row's chips and the edge. In the chat, context sits in the composer (the reply, else the ask) and places to go in a pill above it; the feed ends above both."
		>
			<div className="flex flex-wrap gap-4">
				{SCENARIOS.map((scenario) => (
					<Frame key={scenario.id} scenario={scenario} />
				))}
			</div>
		</Section>
	);
}
