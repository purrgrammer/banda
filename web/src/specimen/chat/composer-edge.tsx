/**
 * Proposal: a chat's attention, in the list and open. One count per chat (asks, reactions, unread) feeds its row's
 * chips. Open, the feed is the place: an ask is its card, a reaction sits on the owner's bubble. Above the composer
 * float only the ways to what is out of view, the open ask and the newest, and only while out of view, so the feed
 * never shifts and at its bottom nothing covers it.
 */
import { ArrowDownIcon, ArrowUpIcon, MicIcon, PaperclipIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { WaitingPill } from "../../chat/Approval.tsx";
import { floats } from "../../chat/floats.ts";
import { Row } from "../../chat/Row.tsx";
import type { RowView, Who } from "../../chat/types.ts";
import { MARA, OCTO, SANCHO } from "../fixtures.ts";
import { Section } from "../stage.tsx";

/** What a chat holds for the owner, as the daemon counts it: the one source for its row and its floats. */
type Attention = {
	/** Open asks, oldest first, in a few words each. */
	readonly asks: readonly string[];
	readonly reactions: number;
	/** Messages not seen yet; neither a reaction nor an ask's own question is one. */
	readonly unread: number;
};

/** Where the owner is in the open chat: whether the open ask is on screen, at the bottom, and how much is new below. */
type View = { readonly askInView: boolean; readonly atBottom: boolean; readonly newBelow: number };

type Chat = {
	readonly id: string;
	readonly name: string;
	readonly faces: readonly Who[];
	readonly excerpt: string;
	readonly by?: string;
	readonly time: string;
	/** A group's asks sit at its feed's end, so the way to the newest reaches them. */
	readonly group?: boolean;
};

type Scenario = {
	readonly id: string;
	readonly label: string;
	readonly chat: Chat;
	readonly attention: Attention;
	readonly view: View;
	readonly feed: ReactNode;
};

const rowOf = ({ group: _, ...chat }: Chat, attention: Attention): RowView => {
	const [ask] = attention.asks;
	return {
		...chat,
		unread: attention.unread,
		reactions: attention.reactions,
		...(ask === undefined ? {} : { ask, asks: attention.asks.length }),
	};
};

function Line({ mine = false, reaction, children }: { mine?: boolean; reaction?: string; children: ReactNode }) {
	return (
		<div className={cn("flex", mine && "justify-end")}>
			<p
				className={cn(
					"relative max-w-[75%] rounded-card px-3 py-2 text-ui text-ink",
					mine ? "bg-paper-3" : "bg-paper-2",
					reaction !== undefined && "mb-2",
				)}
			>
				{children}
				{reaction === undefined ? null : (
					<span className="absolute -bottom-3 -left-1 inline-flex h-6 items-center rounded-full bg-paper px-1.5 text-ui shadow-composer">
						{reaction}
					</span>
				)}
			</p>
		</div>
	);
}

/** An ask in the feed, as its card: the question and its answers. */
function Ask({ who, words, answers }: { who: string; words: string; answers: readonly string[] }) {
	return (
		<div className="flex flex-col gap-2 rounded-tile border border-line-soft bg-paper p-3">
			<p className="text-ui text-ink">
				<span className="font-medium">{who}:</span> {words}
			</p>
			<div className="flex flex-wrap gap-1.5">
				{answers.map((answer, i) => (
					<span
						key={answer}
						className={cn(
							"inline-flex h-8 items-center rounded-full px-3 text-meta font-medium",
							i === 0 ? "bg-ink text-paper" : "border border-line text-ink",
						)}
					>
						{answer}
					</span>
				))}
			</div>
		</div>
	);
}

/** The composer as the app draws it: attach, the words, voice and send, in one row. */
function Composer({ to }: { to: string }) {
	return (
		<div className="flex items-center gap-1 rounded-tile bg-paper p-1.5 shadow-composer">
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
	);
}

/** The newest, out of view: how many came meanwhile, as the app's scroll button says it. */
function Latest({ count }: { count: number }) {
	return (
		<span className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-paper px-3 text-meta font-medium text-ink shadow-composer">
			<ArrowDownIcon className="size-3.5" />
			{count === 0 ? "Latest" : `${count} new`}
		</span>
	);
}

function Frame({ scenario }: { scenario: Scenario }) {
	const { attention, view } = scenario;
	const [ask] = attention.asks;
	const shown = floats({ ask, ...view, group: scenario.chat.group === true });
	return (
		<div className="flex w-[340px] max-w-full flex-col gap-1.5">
			<p className="text-meta font-medium text-ink-2">{scenario.label}</p>
			<div className="rounded-tile bg-paper-2 p-1.5">
				<Row row={{ ...rowOf(scenario.chat, attention), id: `edge-${scenario.id}` }} />
			</div>
			<div className="relative flex h-[300px] shrink-0 flex-col overflow-hidden rounded-card border border-line-soft bg-paper">
				{/* while the floats show, the feed's foot gives them room: they cover no message */}
				<div
					className={cn(
						"flex min-h-0 flex-1 flex-col justify-end gap-2 overflow-hidden p-3",
						shown.length > 0 && "pb-[3.25rem]",
					)}
				>
					{scenario.feed}
				</div>
				<div className="relative px-2 pb-2">
					{shown.length === 0 ? null : (
						// one group over the feed, never in its flow: it comes and goes without moving a message
						<div className="absolute inset-x-2 bottom-full mb-2 flex justify-center gap-2">
							{shown.map((float) =>
								float.kind === "ask" ? (
									<WaitingPill key="ask" ask={float.words} />
								) : (
									<Latest key="latest" count={float.count} />
								),
							)}
						</div>
					)}
					<Composer to={scenario.chat.name} />
				</div>
			</div>
		</div>
	);
}

const TRIP: Chat = {
	id: "trip",
	name: "Trip",
	faces: [SANCHO, MARA],
	excerpt: "Saturday it is.",
	by: "You",
	time: "10:42",
	group: true,
};

const none: Attention = { asks: [], reactions: 0, unread: 0 };
const bottom: View = { askInView: true, atBottom: true, newBelow: 0 };

const SCENARIOS: readonly Scenario[] = [
	{
		id: "quiet",
		label: "Nothing for you",
		chat: TRIP,
		attention: none,
		view: bottom,
		feed: (
			<>
				<Line>Mara: Flights are cheapest Saturday morning.</Line>
				<Line mine>Saturday it is.</Line>
			</>
		),
	},
	{
		id: "reaction",
		label: "Mara reacted: on your bubble, nothing floats",
		chat: TRIP,
		attention: { ...none, reactions: 1 },
		view: bottom,
		feed: (
			<>
				<Line>Mara: Flights are cheapest Saturday morning.</Line>
				<Line mine reaction="👍">
					Saturday it is.
				</Line>
			</>
		),
	},
	{
		id: "ask-in-view",
		label: "An agent asks, its card in view: nothing floats",
		chat: { id: "mara", name: "Mara", faces: [MARA], excerpt: "Found three under €300.", time: "10:44" },
		attention: { ...none, asks: ["book the 9:15 to Lisbon?"] },
		view: bottom,
		feed: (
			<>
				<Line mine>Find me a flight to Lisbon on Saturday.</Line>
				<Line>Found three under €300.</Line>
				<Ask who="Mara" words="Book the 9:15 to Lisbon?" answers={["Book it", "Not now"]} />
			</>
		),
	},
	{
		id: "ask-out-of-view",
		label: "Scrolled up: the ask and the newest float, the feed's foot gives them room",
		chat: { id: "mara", name: "Mara", faces: [MARA], excerpt: "Found three under €300.", time: "10:44" },
		attention: { ...none, asks: ["book the 9:15 to Lisbon?"], unread: 2 },
		view: { askInView: false, atBottom: false, newBelow: 2 },
		feed: (
			<>
				<Line mine>Can you plan a weekend in Lisbon?</Line>
				<Line>Sure. Dates first: is the 14th free?</Line>
				<Line mine>Yes, the 14th.</Line>
				<Line>Looking at flights now.</Line>
			</>
		),
	},
	{
		id: "busy",
		label: "Busy group: its asks wait at the end, so only the newest floats",
		chat: { ...TRIP, excerpt: "I'll hold the hotel too.", by: "Sancho", time: "10:51" },
		attention: { asks: ["2 asks", "2 asks"], reactions: 2, unread: 120 },
		view: { askInView: false, atBottom: false, newBelow: 120 },
		feed: (
			<>
				<Line mine>Can you two find a weekend for Lisbon?</Line>
				<Line>Sancho: Saturday the 14th is free.</Line>
			</>
		),
	},
	{
		id: "long",
		label: "A long ask, out of view, read up to the newest",
		chat: { id: "octo", name: "Octo", faces: [OCTO], excerpt: "Green, except one flaky e2e.", time: "10:31" },
		attention: {
			asks: ["merge #34 now, or wait for the flaky e2e run to finish a second time?"],
			reactions: 1,
			unread: 0,
		},
		view: { askInView: false, atBottom: true, newBelow: 0 },
		feed: (
			<>
				<Line mine>Rerun CI on #34.</Line>
				<Line>On it.</Line>
				<Line>Green, except one flaky e2e.</Line>
			</>
		),
	},
];

export function ComposerEdge() {
	return (
		<Section
			id="composer-edge"
			wide
			note="Each chat as the list shows it (the real row), then open. A reaction is on your bubble and an ask is its card; above the composer float only the open ask (in an agent's chat) and the newest, and only while out of view, as the app decides it (chat/floats.ts). While they show, the feed's foot makes room for them."
		>
			<div className="flex flex-wrap gap-4">
				{SCENARIOS.map((scenario) => (
					<Frame key={scenario.id} scenario={scenario} />
				))}
			</div>
		</Section>
	);
}
