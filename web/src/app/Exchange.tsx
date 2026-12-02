/**
 * What two agents said to each other (DESIGN.md "Agents and groups"): the messages they sent one another, in order,
 * as a chat the owner only reads. It opens from either agent's chat, from the line that says a message went between
 * them, at that message: scrolled to it and marked for a moment. There is no composer: only the two write here.
 */
import { ChevronLeftIcon, MessageCircleIcon, MessagesSquareIcon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { Button } from "@/components/ui/button";
import { FaceStack } from "../chat/Face.tsx";
import { Bubble, DaySeparator, Run } from "../chat/Feed.tsx";
import { PaneHeader } from "../chat/Header.tsx";
import { Line } from "../chat/Line.tsx";
import { ChatLoading } from "../chat/Loading.tsx";
import type { Who } from "../chat/types.ts";
import { Markdown } from "../components/Markdown.tsx";
import { type ExchangeMessage, exchange, Refused, Unauthorized } from "../lib/api.ts";
import { attempt } from "../lib/attempt.ts";
import { exchangeNotice, exchangeState, focusStep, hasOlder, NO_EXCHANGE, saysEmpty } from "./exchange-state.ts";
import { day, dayLabel, time } from "./Feed.tsx";

export type Pair = readonly [Who & { readonly id: string }, Who & { readonly id: string }];

/** How long the message it opened at stays marked. */
const MARK_MS = 1600;

/** Two agents' names as one title: "Mara and Atlas". */
export const pairTitle = (pair: Pair) => `${pair[0].name} and ${pair[1].name}`;

/**
 * The messages, oldest first, each under its sender's face and name, with day separators; "Earlier messages" when
 * older pages remain; the one it opened at (`focus`, by the call that sent it) scrolled to and marked, once it is in.
 */
export function ExchangeFeed({
	pair,
	items,
	loaded,
	older = false,
	onOlder,
	focus,
	onMissing,
}: {
	pair: Pair;
	items: readonly ExchangeMessage[];
	loaded: boolean;
	older?: boolean;
	onOlder?: (() => Promise<void>) | undefined;
	/** The call whose message it opened at. */
	focus?: string | undefined;
	/** The message it opened at is not here, every page read. */
	onMissing?: (() => void) | undefined;
}) {
	const scroller = useRef<HTMLDivElement>(null);
	const found = useRef<string | undefined>(undefined);
	const whoOf = (id: string) => pair.find((who) => who.id === id) ?? { id, name: id, face: pair[0].face };
	// the newest, as a chat opens, unless it opened at a message
	const followed = useRef(false);
	useLayoutEffect(() => {
		if (!loaded || followed.current || focus !== undefined) return;
		followed.current = true;
		const box = scroller.current;
		if (box !== null) box.scrollTop = box.scrollHeight;
	}, [loaded, focus]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `items` is what the message may have arrived in: each page read looks again
	useEffect(() => {
		const target =
			focus === undefined
				? null
				: (scroller.current?.querySelector<HTMLElement>(`[data-call="${CSS.escape(focus)}"]`) ?? null);
		const step = focusStep({
			loaded,
			focus,
			found: found.current,
			here: target !== null,
			older: older && onOlder !== undefined,
		});
		if (step === "older" && onOlder !== undefined) void attempt("load earlier messages", onOlder);
		if (step === "missing") onMissing?.();
		if (step !== "mark" || target === null) return;
		found.current = focus;
		target.scrollIntoView({ block: "center" });
		target.setAttribute("data-found", "");
		const timer = setTimeout(() => target.removeAttribute("data-found"), MARK_MS);
		return () => {
			clearTimeout(timer);
			target.removeAttribute("data-found");
		};
	}, [loaded, focus, items, older, onOlder, onMissing]);
	const nodes: ReactNode[] = [];
	let lastDay: string | undefined;
	for (const item of items) {
		if (day(item.at) !== lastDay) {
			lastDay = day(item.at);
			nodes.push(<DaySeparator key={`day-${item.chat}-${item.entry}`}>{dayLabel(item.at)}</DaySeparator>);
		}
		const who = whoOf(item.from);
		nodes.push(
			<div key={`${item.chat}-${item.entry}`} data-entry={item.entry} data-call={item.call} className="scroll-my-24">
				<Run who={who} time={time(item.at)}>
					<Bubble copy={item.text}>
						<Markdown>{item.text}</Markdown>
					</Bubble>
				</Run>
			</div>,
		);
	}
	return (
		<div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
			<div className="mx-auto flex min-h-full w-full max-w-[44rem] flex-col gap-3 px-4 pt-4 pb-6">
				{older && onOlder !== undefined ? (
					<button
						type="button"
						className="self-center text-meta text-ink-2 underline decoration-line underline-offset-[3px] hover:text-ink"
						onClick={() => void attempt("load earlier messages", onOlder)}
					>
						Earlier messages
					</button>
				) : null}
				{loaded ? null : <ChatLoading />}
				{/* only once every page was read: a long chat of other work gives an empty page with more behind it */}
				{saysEmpty({ ...NO_EXCHANGE, loaded, items, next: older ? "" : undefined }) ? (
					<Line icon={MessageCircleIcon} className="my-auto">
						{pair[0].name} and {pair[1].name} haven't messaged each other yet.
					</Line>
				) : null}
				{nodes}
			</div>
		</div>
	);
}

/** The exchange's title bar: both faces, both names, and the way back to the chat. */
export function ExchangeHeader({ pair, phone, onBack }: { pair: Pair; phone: boolean; onBack: () => void }) {
	return (
		<PaneHeader
			title={pairTitle(pair)}
			icon={<FaceStack faces={pair} name={pairTitle(pair)} size="message" />}
			phone={phone}
			navigation={
				// as an artifact's page: back to the chat it opened from, at either width
				<Button variant="ghost" size="icon-sm" aria-label="Back to the chat" className="text-ink-2" onClick={onBack}>
					<ChevronLeftIcon className="size-5" />
				</Button>
			}
		/>
	);
}

/** The whole screen, given its data: what the specimen shows and the page fills. */
export function ExchangeScreen(
	props: Parameters<typeof ExchangeFeed>[0] & { phone: boolean; onBack: () => void; notice?: string | undefined },
) {
	const { phone, onBack, notice, ...feed } = props;
	return (
		<div className="flex min-w-0 flex-1 flex-col bg-paper">
			<ExchangeHeader pair={feed.pair} phone={phone} onBack={onBack} />
			{notice === undefined ? null : (
				<Line icon={MessagesSquareIcon} className="pt-3">
					{notice}
				</Line>
			)}
			<ExchangeFeed {...feed} />
		</div>
	);
}

/** The exchange between agents `a` and `b`, read from the daemon page by page. */
export function ExchangePage({
	pair,
	call,
	phone,
	onBack,
	gone,
}: {
	pair: Pair;
	call?: string | undefined;
	phone: boolean;
	onBack: () => void;
	/** What to show when the daemon knows no such pair: one of them is no agent of this band. */
	gone: ReactNode;
}) {
	const [state, dispatch] = useReducer(exchangeState, NO_EXCHANGE);
	const [a, b] = [pair[0].id, pair[1].id];
	// biome-ignore lint/correctness/useExhaustiveDependencies: `state.reads` counts the reads asked for; each reads again
	useEffect(() => {
		let left = false;
		dispatch({ type: "reading" });
		exchange(a, b).then(
			(page) => {
				if (!left) dispatch({ type: "read", page });
			},
			(error: unknown) => {
				if (left || error instanceof Unauthorized) return;
				if (error instanceof Refused && error.status === 404) dispatch({ type: "gone" });
				else dispatch({ type: "failed", message: error instanceof Error ? error.message : String(error) });
			},
		);
		return () => {
			left = true;
		};
	}, [a, b, state.reads]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `call` changing is what asks for the read again
	useEffect(() => {
		dispatch({ type: "opened" });
	}, [call]);
	const next = state.next;
	const loadOlder = useCallback(async () => {
		if (next === undefined) return;
		dispatch({ type: "older", page: await exchange(a, b, next) });
	}, [a, b, next]);
	const onMissing = useCallback(() => dispatch({ type: "missing", call }), [call]);
	if (state.gone) return gone;
	return (
		<ExchangeScreen
			pair={pair}
			items={state.items}
			loaded={state.loaded}
			older={hasOlder(state)}
			onOlder={loadOlder}
			focus={call}
			onMissing={onMissing}
			phone={phone}
			onBack={onBack}
			notice={exchangeNotice(state, call)}
		/>
	);
}
