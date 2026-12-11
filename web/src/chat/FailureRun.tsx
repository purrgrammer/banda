/**
 * Failures one after another, as one (`lib/failure-runs.ts`): the newest stands in full, and a quiet control above it
 * says how many came before ("2 earlier failures") and opens them where they were, oldest first. The control keeps its
 * words and its place whether open or not, so pressing it moves nothing under the pointer and the focus stays on it; a
 * failure joining the run changes its count, never its place. Opening and closing is the chat's own `Reveal`, which
 * snaps under reduced motion.
 */

import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { cn } from "@/lib/cn";
import { earlierWords } from "../lib/failure-runs.ts";
import { Reveal } from "./Reveal.tsx";

export function FailureRun({
	count,
	earlier,
	children,
}: {
	/** How many failures wait behind the control. */
	count: number;
	/** Those failures' lines, oldest first. */
	earlier: ReactNode;
	/** The newest failure's line. */
	children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const panel = useId();
	return (
		<div data-failure-run="" className="flex flex-col gap-2">
			<button
				type="button"
				aria-expanded={open}
				aria-controls={panel}
				onClick={() => setOpen(!open)}
				className="relative mx-auto flex min-h-7 items-center gap-1 rounded-field px-2 text-meta text-ink-2 hover:bg-paper-3 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-11"
			>
				<ChevronRightIcon
					aria-hidden="true"
					className={cn(
						"size-3.5 transition-transform duration-[var(--duration-base)] ease-out motion-reduce:transition-none",
						open && "rotate-90",
					)}
				/>
				{earlierWords(count)}
			</button>
			<Reveal open={open} id={panel}>
				<div className="flex flex-col gap-2">{earlier}</div>
			</Reveal>
			{children}
		</div>
	);
}
