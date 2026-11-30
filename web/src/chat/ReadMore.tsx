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

/** The type a folded text is set in: its fold is counted in that type's lines, as tokens.css sets their height. */
export type Leading = "meta" | "ui" | "body";

/** Each type's line height, as tokens.css names it: written out whole, so the stylesheet keeps every one of them. */
const LINE_HEIGHT: Readonly<Record<Leading, string>> = {
	meta: "var(--text-meta--line-height)",
	ui: "var(--text-ui--line-height)",
	body: "var(--text-body--line-height)",
};

/** A fold's height as CSS: `lines` of the type's line height, so a token's change moves every fold with it. */
export function foldHeight(lines: number, leading: Leading): string {
	return `calc(${lines} * ${LINE_HEIGHT[leading]})`;
}

/** The fade at a folded text's foot, so a cut line reads as more to come and never as the end. */
// at most the last 2.5rem, and never more than the last 40% of a short fold, so a few lines still read
const FADE = "[mask-image:linear-gradient(to_bottom,#000_max(60%,calc(100%-2.5rem)),transparent)]";

/** How much past the fold a text may run and still show whole: a button that reveals a line or so costs as much as the line. */
const SLACK_LINES = 1.5;

/** Whether content of `height` px folds at `lines` lines of `line` px: only when more than a line and a half is past it. */
export function folds(height: number, lines: number, line: number): boolean {
	return height > (lines + SLACK_LINES) * line + 1;
}

/** A static guess for a plain text, before it is measured (a server render): more lines or characters than fit. */
export function looksLong(text: string, lines: number, characters: number): boolean {
	return text.split("\n").length > lines + SLACK_LINES || text.length > characters;
}

export function ReadMore({
	children,
	lines = 8,
	leading = "body",
	long = false,
	className,
}: {
	children?: ReactNode;
	/** The folded height, in lines of `leading`'s type. */
	lines?: number;
	leading?: Leading;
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
		const measure = () => setOver(folds(element.getBoundingClientRect().height, lines, linePx(leading)));
		measure();
		const watcher = new ResizeObserver(measure);
		watcher.observe(element);
		return () => watcher.disconnect();
	}, [lines, leading]);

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
			const animation = slide(frame, lines * linePx(leading));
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
	/**
	 * Focus on something the fold hides opens it. The browser scrolls a clipped frame to what took focus before any
	 * handler runs, so a frame that scrolled at all, or a target under the fade, says the fold hid it: open, put the
	 * frame back at its top, and bring the target into view.
	 */
	const reveal = (target?: Element) => {
		const frame = clip.current;
		if (!folded || frame === null) return;
		const hidden =
			frame.scrollTop > 0 ||
			(target !== undefined &&
				target.getBoundingClientRect().bottom > frame.getBoundingClientRect().bottom - fadePx(frame));
		if (!hidden) return;
		frame.scrollTop = 0;
		setOpen(true);
		if (target !== undefined) requestAnimationFrame(() => target.scrollIntoView({ block: "nearest" }));
	};
	return (
		<div className={cn("flex min-w-0 flex-col items-start gap-1", className)} data-read-more={folded ? "folded" : ""}>
			<div
				ref={clip}
				id={id}
				className={cn("min-w-0 self-stretch overflow-hidden", folded && FADE)}
				style={folded ? { maxHeight: foldHeight(lines, leading) } : undefined}
				onFocusCapture={(event) => reveal(event.target)}
				onScroll={() => reveal()}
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
					className="-ml-2 text-ink-2"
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

/** A type's line height in px, from its token: "1.4rem" at the owner's root font size. */
function linePx(leading: Leading): number {
	const root = getComputedStyle(document.documentElement);
	const value = root.getPropertyValue(LINE_HEIGHT[leading].slice(4, -1)).trim();
	const rem = Number.parseFloat(root.fontSize) || 16;
	const number = Number.parseFloat(value);
	if (Number.isNaN(number)) return 1.4 * rem;
	return value.endsWith("rem") ? number * rem : value.endsWith("px") ? number : number * rem;
}

/** How tall the fade at a frame's foot is: what of the text under it reads as hidden. */
function fadePx(frame: HTMLElement): number {
	const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
	return Math.min(2.5 * rem, 0.4 * frame.getBoundingClientRect().height);
}
