/**
 * ai-elements' conversation (https://elements.ai-sdk.dev), vendored without the `ai` package: a log that follows the
 * newest while the reader is at the bottom, stays put when they scrolled up, and offers a way back down.
 */
import { ArrowDownIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { StickToBottom, useStickToBottomContext } from "use-stick-to-bottom";
import { cn } from "@/lib/cn";

export type ConversationProps = ComponentProps<typeof StickToBottom>;

export const Conversation = ({ className, ...props }: ConversationProps) => (
	<StickToBottom
		className={cn("relative min-h-0 flex-1 overflow-y-hidden", className)}
		initial="instant"
		resize="instant"
		role="log"
		{...props}
	/>
);

export type ConversationContentProps = ComponentProps<typeof StickToBottom.Content>;

export const ConversationContent = ({ className, ...props }: ConversationContentProps) => (
	<StickToBottom.Content className={cn("flex flex-col gap-4", className)} {...props} />
);

/**
 * Back to the newest, while the reader is scrolled up: how many arrived meanwhile, when known. It floats over the log
 * at its foot, or, `inline`, takes its place in a row of floats that positions it.
 */
export const ConversationScrollButton = ({
	className,
	count,
	label = "Latest",
	inline = false,
}: {
	className?: string;
	count?: number;
	label?: string;
	inline?: boolean;
}) => {
	const { isAtBottom, scrollToBottom } = useStickToBottomContext();
	if (isAtBottom) return null;
	// a reader who asked for reduced motion gets there at once, not by a spring
	const jump = () =>
		void scrollToBottom(
			typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches
				? "instant"
				: undefined,
		);
	return (
		<button
			type="button"
			onClick={jump}
			className={cn(
				"inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-paper px-3 text-meta font-medium text-ink shadow-composer",
				!inline && "absolute bottom-3 left-1/2 -translate-x-1/2",
				className,
			)}
		>
			<ArrowDownIcon className="size-3.5" />
			{count === undefined || count === 0 ? label : `${count} new`}
		</button>
	);
};

/** Scroll to the newest now: when the owner sends, whatever they were reading. */
export const useConversation = () => useStickToBottomContext();
