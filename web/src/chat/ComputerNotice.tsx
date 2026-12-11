/**
 * The band's computer, said where the owner is: above a chat's composer and at the band's foot on the phone. Nothing
 * while it is up; else what it is doing, why when it is off, a download's progress, and the one thing to do. Settings →
 * The computer says the same at length.
 */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { ComputerView } from "../../../src/server/api.ts";
import { computerNotice } from "../lib/computer-notice.ts";
import { BandNotice } from "./Band.tsx";

export function ComputerNotice({
	computer,
	who,
	onRetry,
	className,
}: {
	computer: ComputerView | undefined;
	/** Whose computer the notice says it is: "Sancho", or "the band". */
	who: string;
	/** Prepare the browser again, after it failed; absent where the app cannot ask (a paired device's older banda). */
	onRetry?: (() => Promise<unknown>) | undefined;
	className?: string;
}) {
	const notice = computerNotice(computer, who);
	const [pending, setPending] = useState(false);
	const [refused, setRefused] = useState(false);
	return (
		<>
			{/* always there, so a screen reader hears the state change once, and never a download's every byte */}
			<span role="status" className="sr-only">
				{notice?.title ?? ""}
			</span>
			{notice === undefined ? null : (
				<BandNotice className={cn("flex w-full items-start gap-2.5", className)}>
					<span
						aria-hidden="true"
						className={cn(
							"mt-1.5 size-2 shrink-0 rounded-full",
							notice.fault ? "bg-ink-2/50" : "animate-pulse bg-alive motion-reduce:animate-none",
						)}
					/>
					{/* the action beside the words where there is room, beneath them on a phone */}
					<span className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-2">
						<span className="flex min-w-0 grow basis-64 flex-col gap-0.5">
							<span className="text-ink">{notice.title}</span>
							{notice.detail === undefined ? null : (
								<span className="whitespace-pre-line break-words">{notice.detail}</span>
							)}
							{notice.download === undefined ? null : (
								<>
									<progress
										aria-label="Browser download"
										className="mt-1 block h-1.5 w-full accent-alive"
										value={notice.download.received}
										max={notice.download.total}
									/>
									<span className="tabular-nums">{notice.download.words}</span>
								</>
							)}
							{refused ? <span className="text-ink">Could not ask for the browser again. Try again.</span> : null}
						</span>
						{notice.action === "settings" ? (
							<Button asChild variant="outline" size="xs" className="shrink-0">
								<a href="#/settings">Open Settings</a>
							</Button>
						) : notice.action === "retry" && onRetry !== undefined ? (
							<Button
								variant="outline"
								size="xs"
								className="shrink-0"
								disabled={pending}
								onClick={() => {
									setRefused(false);
									setPending(true);
									void onRetry()
										.catch(() => setRefused(true))
										.finally(() => setPending(false));
								}}
							>
								Retry
							</Button>
						) : null}
					</span>
				</BandNotice>
			)}
		</>
	);
}
