/**
 * Settings' web search: the engine the band's searches go to (DuckDuckGo, which needs no key, or a search provider
 * the owner connected with one), and under the choice who sees those searches. The choice is the owner's alone: no
 * agent makes it. A provider with no key yet is not a choice: the block says it can be connected. One whose key it
 * rejected stays the choice, and the block says so, with a new key and DuckDuckGo to turn to: banda never switches
 * engines for the owner.
 */
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/cn";
import { DEFAULT_SEARCH } from "../../../src/core/search-names.ts";
import type { WebSearchView } from "../lib/api.ts";
import { ConnectionIcon } from "./ConnectionIcon.tsx";
import { Block, Rows } from "./Settings.tsx";
import { searchSetting, shownChoice } from "./web-search-setting.ts";

export function WebSearchSetting({
	search,
	onChoose,
	onConnect,
	onKey,
}: {
	search: WebSearchView;
	/** Choose an engine; a refusal rejects with why. */
	onChoose?: ((provider: string) => Promise<unknown> | undefined) | undefined;
	/** Open Connections, where a search provider is given its key. */
	onConnect?: (() => void) | undefined;
	/** Open a search provider's page, where it is given a new key. */
	onKey?: ((provider: string) => void) | undefined;
}) {
	const setting = searchSetting(search);
	const [picked, setPicked] = useState<string | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const seenId = useId();
	const choose = (value: string) => {
		setError(undefined);
		setPicked(value);
		// a pick lasts until the daemon answers: what it says then is the truth
		void Promise.resolve(onChoose?.(value)).then(
			() => setPicked(undefined),
			(failed: unknown) => {
				setPicked(undefined);
				setError(failed instanceof Error ? failed.message : String(failed));
			},
		);
	};
	return (
		<Block title="Web search" note="Where the band searches the web. You choose it; no agent does.">
			<Rows>
				<div className="flex min-h-14 items-center gap-3 px-3.5 py-2">
					<span className="flex min-w-0 flex-1 flex-col">
						<span className="text-ui text-ink">Search with</span>
						<span id={seenId} className={cn("text-meta", setting.fellBack ? "text-ink" : "text-ink-2")}>
							{setting.seen}
						</span>
					</span>
					<Select value={shownChoice(setting, picked)} onValueChange={choose}>
						<SelectTrigger aria-label="Search with" aria-describedby={seenId} className="w-40 shrink-0">
							<SelectValue placeholder="Not known" />
						</SelectTrigger>
						<SelectContent>
							{setting.options.map((option) => (
								<SelectItem key={option.id} value={option.id}>
									{option.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				{setting.keyRefused === undefined ? null : (
					<div className="flex min-h-12 flex-wrap items-center justify-end gap-2 px-3.5 py-2.5">
						{onKey === undefined ? null : (
							<Button
								variant="outline"
								size="xs"
								className="pointer-coarse:min-h-11"
								onClick={() => onKey(setting.keyRefused?.id ?? "")}
							>
								Give a new key
							</Button>
						)}
						{onChoose === undefined ? null : (
							<Button
								variant="ghost"
								size="xs"
								className="pointer-coarse:min-h-11"
								onClick={() => choose(DEFAULT_SEARCH)}
							>
								Search with DuckDuckGo
							</Button>
						)}
					</div>
				)}
				{setting.connect.map((provider) => (
					<div key={provider.id} className="flex min-h-12 items-center gap-3 px-3.5 py-2.5">
						<ConnectionIcon connection={provider.id} />
						<span className="min-w-0 flex-1 text-ui text-ink-2">
							To search with a key of your own, connect {provider.name}.
						</span>
						{onConnect === undefined ? null : (
							<Button variant="outline" size="xs" onClick={onConnect}>
								Connect
							</Button>
						)}
					</div>
				))}
			</Rows>
			{error === undefined ? null : (
				<p role="alert" className="text-meta text-danger">
					{error}
				</p>
			)}
		</Block>
	);
}
