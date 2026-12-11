/**
 * The band's computer, said in one line at the foot of a chat, above the composer: nothing while it is up; else what it
 * is doing, and when it is off, the fix and Start it where pressing helps. Settings → The band's computer says the same
 * at length; the browser is said there and in the agent's work line, never here.
 */
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { ComputerView } from "../../../src/server/api.ts";
import { chatComputerNotice } from "../lib/computer-notice.ts";
import { useStartComputer } from "../lib/use-start-computer.ts";

/** How long a start the owner did not ask for runs before the line says so: one over sooner is never said. */
const UNASKED_START_MS = 1000;

export function ComputerNotice({
	computer,
	reachable,
	onStart,
	className,
}: {
	/** As the daemon last said it; undefined until it did. */
	computer: Pick<ComputerView, "state" | "problem"> | undefined;
	/** Whether banda answers: while it does not, its own notice says so and this one says nothing. */
	reachable: boolean;
	/** Ask the daemon to start it; absent where the app cannot ask. */
	onStart?: (() => Promise<ComputerView>) | undefined;
	className?: string;
}) {
	const { pending, outcome, press } = useStartComputer(computer?.state, onStart);
	const said = chatComputerNotice(computer, { reachable, pending, outcome });
	// presentation timing only, the state stays the daemon's: off, or a start the owner pressed, shows at once; one
	// that came from elsewhere shows once it has run a second, so a start over sooner never flashes a line nobody can
	// read; once shown, it stays until the computer is up or banda does not answer
	const saying = said !== undefined;
	const atOnce = said?.state === "offline" || pending;
	const [shown, setShown] = useState(false);
	useEffect(() => {
		if (!saying) return setShown(false);
		if (atOnce) return setShown(true);
		const timer = setTimeout(() => setShown(true), UNASKED_START_MS);
		return () => clearTimeout(timer);
	}, [saying, atOnce]);
	const notice = atOnce || shown ? said : undefined;
	const action = onStart === undefined ? undefined : notice?.action;
	const off = notice?.state === "offline";
	return (
		// always there, so a screen reader hears each change of state once; it takes no room while there is nothing to say
		<div
			data-computer-notice=""
			className={cn(
				notice === undefined
					? "sr-only"
					: "@container w-full rounded-field bg-paper-3 px-3 py-2 text-meta text-ink-2 [overflow-wrap:anywhere]",
				className,
			)}
		>
			{/* the words beside the button where there is room; on a phone, the button beneath them across the width */}
			<div className="flex items-center gap-3 @max-md:flex-col @max-md:items-stretch @max-md:gap-2">
				<p role="status" className="flex min-w-0 flex-1 items-baseline gap-2">
					{notice === undefined ? null : (
						<>
							<span
								aria-hidden="true"
								className={cn(
									"size-2 shrink-0 translate-y-[-1px] rounded-full",
									off ? "bg-ink-2/50" : "animate-pulse bg-alive motion-reduce:animate-none",
								)}
							/>
							<span className="min-w-0">
								<span className="text-ink">{notice.words.title}</span>
								{notice.words.detail === undefined ? null : <> · {notice.words.detail}</>}
							</span>
						</>
					)}
				</p>
				{action === undefined ? null : (
					<Button
						variant="outline"
						size="xs"
						// aria-disabled, not disabled: a focused button made disabled loses the focus to the page
						aria-disabled={pending}
						aria-busy={pending}
						className="shrink-0 aria-disabled:pointer-events-none aria-disabled:opacity-40 @max-md:h-11 @max-md:w-full @max-md:text-body"
						onClick={press}
					>
						{action}
					</Button>
				)}
			</div>
			{notice?.refused === undefined || action === undefined ? null : (
				<p role="alert" className="mt-1 text-ink">
					{notice.refused}
				</p>
			)}
		</div>
	);
}
