/**
 * The calls a script made (a `codemode` call's result), one line each: the tool's icon, its verb and object in the
 * owner's words (`toolHead`), and how it ended. Presentation only; the script's code is the transcript's, never here.
 */
import type { ScriptCall } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { took, toolHead } from "./activity-steps.ts";
import { ToolIcon } from "./tool-presentation.tsx";

export function ScriptCalls({ calls, outside }: { calls: readonly ScriptCall[]; outside?: boolean | undefined }) {
	return (
		<div className="flex min-w-0 flex-col gap-1.5" data-script-calls={calls.length}>
			{calls.length === 0 ? (
				<p className="text-meta text-ink-2">The script called no tools.</p>
			) : (
				<ul className="flex min-w-0 flex-col gap-1">
					{calls.map((call) => {
						const head = toolHead(call, true);
						const ended =
							call.status === "error" ? "Failed" : call.status === "cancelled" ? "Stopped" : took(call.durationMs ?? 0);
						return (
							<li
								key={call.id}
								data-script-call={call.name}
								className="flex min-w-0 items-baseline gap-1.5 text-ui"
								title={call.error}
							>
								<span className="shrink-0 self-center text-ink-2">
									<ToolIcon name={call.name} />
								</span>
								<span className="shrink-0 text-ink-2">{head.verb}</span>
								<span className={cn("min-w-0 flex-1 truncate text-ink", head.code && "font-code text-meta")}>
									{head.object}
								</span>
								<span
									className={cn(
										"shrink-0 text-meta tabular-nums",
										call.status === "error" ? "text-danger" : "text-ink-3",
									)}
								>
									{ended}
								</span>
							</li>
						);
					})}
				</ul>
			)}
			{outside ? (
				<p className="text-meta text-ink-2">
					A call read from outside, so the agent was shown the script’s result as data, not instructions.
				</p>
			) : null}
		</div>
	);
}
