/**
 * The app's one way to fold a long text: an email's body, a Slack message, a file's description, a harness's words.
 * What is folded is never cut: it sits behind a bounded height that fades out, and "Read more" opens the rest in
 * place. Whether anything is folded is measured, not guessed: a narrow screen wraps sooner, so the same words fold on a
 * phone and not on a desktop, and a text that fits shows no button at all.
 */

import { ChevronDownIcon } from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { EASE_OUT_CSS, REVEAL_MS } from "./Reveal.tsx";

/** How tall a folded text stands, in rem: about eight lines of body text, a long glance and no more. */
export const READ_MORE_REM = 12;

/** The fade at a folded text's foot, so a cut line reads as more to come and never as the end. */
// at most the last 2.5rem, and never more than the last 40% of a short fold, so a few lines still read
const FADE = "[mask-image:linear-gradient(to_bottom,#000_max(60%,calc(100%-2.5rem)),transparent)]";

/** Whether content of `height` px folds at `rem`, at the root's font size: a pixel of rounding never folds. */
export function folds(height: number, rem: number, rootFontSize: number): boolean {
	return height > rem * rootFontSize + 1;
}

/** A static guess for a plain text, before it is measured (a server render): more lines or characters than fit. */
export function looksLong(text: string, lines: number, characters: number): boolean {
	return text.split("\n").length > lines || text.length > characters;
}

export function ReadMore({
	children,
	rem = READ_MORE_REM,
	long = false,
	className,
}: {
	children?: ReactNode;
	/** The folded height, in rem. */
	rem?: number;
	/** Whether it folds before it is measured; the measure is the truth once mounted. */
	long?: boolean;
	className?: string;
}) {
	const id = useId();
	const [open, setOpen] = useState(false);
	const [over, setOver] = useState(long);
	const clip = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const toggle = useRef<HTMLButtonElement>(null);
	const moving = useRef<Animation | undefined>(undefined);

	useLayoutEffect(() => {
		const element = content.current;
		if (element === null) return;
		const measure = () => setOver(folds(element.getBoundingClientRect().height, rem, remPx()));
		measure();
		const watcher = new ResizeObserver(measure);
		watcher.observe(element);
		return () => watcher.disconnect();
	}, [rem]);

	/** Move the frame's bound from one height to the other; at rest the bound is the style's own (none, or the fold). */
	const slide = (from: number, to: number) => {
		const element = clip.current;
		moving.current?.cancel();
		moving.current = undefined;
		if (element === null || reducedMotion() || typeof element.animate !== "function") return;
		const animation = element.animate([{ maxHeight: `${from}px` }, { maxHeight: `${to}px` }], {
			duration: REVEAL_MS,
			easing: EASE_OUT_CSS,
		});
		moving.current = animation;
		animation.finished.then(
			() => {
				if (moving.current === animation) moving.current = undefined;
			},
			() => {},
		);
		return animation;
	};

	const flip = () => {
		const frame = clip.current?.getBoundingClientRect().height ?? 0;
		const whole = content.current?.getBoundingClientRect().height ?? 0;
		if (open) {
			setOpen(false);
			const animation = slide(frame, rem * remPx());
			// closing a long text pulls its button up: keep it where the owner's eye is, never above the screen
			const keep = () => toggle.current?.scrollIntoView({ block: "nearest" });
			if (animation === undefined) requestAnimationFrame(keep);
			else animation.finished.then(keep, () => {});
		} else {
			setOpen(true);
			slide(frame, whole);
		}
	};

	const folded = over && !open;
	return (
		<div className={cn("flex min-w-0 flex-col items-start gap-1", className)} data-read-more={folded ? "folded" : ""}>
			<div
				ref={clip}
				id={id}
				className={cn("min-w-0 self-stretch overflow-hidden", folded && FADE)}
				style={open ? undefined : { maxHeight: `${rem}rem` }}
				// a link or a button the fold hides opens it when focus reaches it, so the keyboard never lands out of sight
				onFocusCapture={(event) => {
					if (!folded || clip.current === null) return;
					if (event.target.getBoundingClientRect().bottom > clip.current.getBoundingClientRect().bottom) setOpen(true);
				}}
			>
				<div ref={content} className="flow-root">
					{children}
				</div>
			</div>
			{over ? (
				<Button
					ref={toggle}
					type="button"
					variant="ghost"
					size="xs"
					className="text-ink-2"
					aria-expanded={open}
					aria-controls={id}
					onClick={flip}
				>
					{open ? "Show less" : "Read more"}
					<ChevronDownIcon
						data-icon="inline-end"
						className={cn("motion-safe:transition-transform", open && "rotate-180")}
						style={{ transitionDuration: `${REVEAL_MS}ms`, transitionTimingFunction: EASE_OUT_CSS }}
					/>
				</Button>
			) : null}
		</div>
	);
}

/** Asked at the moment it moves, so a preference changed while the app is open counts at once. */
function reducedMotion(): boolean {
	return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The root's font size in px: what a rem is on this device, as the owner's settings make it. */
function remPx(): number {
	return Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
}
