import { SearchIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { GitHubMark } from "./Object.tsx";

/** Marks banda ships for the services it knows: a service's own favicon address needs its sign-in and is no image. */
const SHIPPED_MARKS = new Map([
	["gmail", "png"],
	["calendar", "png"],
	["contacts", "png"],
	["drive", "png"],
	["docs", "png"],
	["slack", "svg"],
]);

/** The search providers banda ships, which keep a key and have no page of their own to take a mark from. */
const SEARCH_PROVIDERS = new Set(["brave"]);

function serverFavicon(url: string | undefined): string | undefined {
	if (!url) return undefined;
	try {
		const parsed = new URL(url);
		if (parsed.protocol !== "https:" || parsed.username || parsed.password) return undefined;
		return new URL("/favicon.ico", parsed.origin).href;
	} catch {
		return undefined;
	}
}

/** Official service marks where known; otherwise try the configured MCP origin's favicon and fall back to initials. */
export function ConnectionIcon({
	connection,
	url,
	className,
}: {
	connection: string;
	url?: string | undefined;
	className?: string | undefined;
}) {
	const name = connection.toLowerCase();
	const mark = SHIPPED_MARKS.get(name);
	const src = mark !== undefined ? `/connections/${name}.${mark}` : serverFavicon(url);
	const [failedSrc, setFailedSrc] = useState<string | undefined>();
	if (name === "github") return <GitHubMark {...(className === undefined ? {} : { className })} />;
	// a search provider goes by what it does: banda ships no mark of its own for it, and asks its host for none
	if (SEARCH_PROVIDERS.has(name))
		return <SearchIcon aria-hidden="true" className={cn("size-5 shrink-0 text-ink-2", className)} />;
	return (
		<span className={cn("relative inline-flex size-5 shrink-0 items-center justify-center", className)}>
			{src === undefined || failedSrc === src ? (
				<span className="text-meta font-semibold text-ink-2">{connection.slice(0, 1)}</span>
			) : (
				<img
					key={src}
					src={src}
					alt=""
					loading="lazy"
					referrerPolicy="no-referrer"
					className="size-full object-contain"
					onError={() => setFailedSrc(src)}
				/>
			)}
		</span>
	);
}
