/**
 * The composer's edge in an open chat: one centred group, over the feed and never in its flow, holding the ways to
 * what is out of view (the open ask, then the newest) as `floats` decides. The feed's foot keeps room for it whether
 * it shows or not, so the last message can always scroll clear of it and the feed never moves as it comes and goes.
 */
import { useEffect, useRef, useState } from "react";
import { ConversationScrollButton, useConversation } from "@/components/ai-elements/conversation";
import { WaitingPill } from "./Approval.tsx";
import { type Arrival, floats, newBelow, seenThrough } from "./floats.ts";

/** The gap between the group and the composer, and the most the group covers of the feed's foot when it shows. */
const GAP = 8;
/** One float's height (h-8): the room the feed's foot keeps even while nothing floats. */
const FLOAT = 32;
const EDGE = 48;

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Floats({
	ask,
	arrivals,
	group = false,
}: {
	/** The oldest open ask: its wait, which keys its card, and its words. */
	ask?: { readonly wait: string; readonly words: string } | undefined;
	/** The feed's messages, the owner's and others', by entry. */
	arrivals: readonly Arrival[];
	group?: boolean;
}) {
	const { isAtBottom, scrollRef, stopScroll } = useConversation();
	const [through, setThrough] = useState<number>();
	const next = seenThrough(through, isAtBottom, arrivals);
	if (next !== through) setThrough(next);
	const wait = ask?.wait;
	// a new ask counts as in view until the watch says otherwise: nothing floats for a card that just came in sight
	const [askInView, setAskInView] = useState(true);
	const [watched, setWatched] = useState(wait);
	if (watched !== wait) {
		setWatched(wait);
		setAskInView(true);
	}
	// in view is on the chat's own scroll, clear of the composer's edge; watched again only when the ask changes
	useEffect(() => {
		const root = scrollRef.current;
		if (wait === undefined || group || root === null) return;
		const card = root.querySelector("[data-open-ask]");
		if (card === null) {
			setAskInView(false);
			return;
		}
		const watch = new IntersectionObserver(([entry]) => setAskInView(entry?.isIntersecting ?? false), {
			root,
			rootMargin: `0px 0px -${EDGE}px 0px`,
		});
		watch.observe(card);
		return () => watch.disconnect();
	}, [wait, group, scrollRef]);
	const shown = floats({
		ask: ask?.words,
		askInView,
		atBottom: isAtBottom,
		newBelow: newBelow(next, arrivals),
		group,
	});
	// the feed's foot keeps room for the group always: it covers no message, and appearing or going moves none
	const edge = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = edge.current;
		const root = scrollRef.current;
		if (element === null || root === null) return;
		const room = () => {
			const height = element.offsetHeight;
			root.style.setProperty("--floats", `${Math.max(height, FLOAT) + GAP}px`);
		};
		const resize = new ResizeObserver(room);
		resize.observe(element);
		room();
		return () => {
			resize.disconnect();
			root.style.removeProperty("--floats");
		};
	}, [scrollRef]);
	const goToAsk = () => {
		const card = scrollRef.current?.querySelector<HTMLElement>("[data-open-ask]");
		if (card === null || card === undefined) return;
		// reading up from the newest: the feed no longer follows it, or it would pull the card away again
		stopScroll();
		card.scrollIntoView({ block: "center", behavior: reducedMotion() ? "instant" : "smooth" });
		// the card, never one of its answers: a second Enter must not answer it
		card.focus({ preventScroll: true });
	};
	return (
		<div className="relative">
			<div
				ref={edge}
				className="pointer-events-none absolute inset-x-0 bottom-full mx-auto mb-2 flex w-full max-w-[44rem] justify-center gap-2 px-3 empty:hidden [&>*]:pointer-events-auto"
			>
				{shown.map((float) =>
					float.kind === "ask" ? (
						<WaitingPill key="ask" ask={float.words} onClick={goToAsk} />
					) : (
						<ConversationScrollButton key="latest" inline count={float.count} />
					),
				)}
			</div>
		</div>
	);
}
