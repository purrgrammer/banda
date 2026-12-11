/**
 * A search provider's page (docs/web.md): a connection that keeps a key and has no tools of its own. It says where the
 * key is and whether the band searches with it, and lets the owner give another key, forget it, or remove the
 * provider. Which engine the band searches with is chosen in Settings, never here.
 */
import { Button } from "@/components/ui/button";
import type { AccountView, ConnectionView } from "../../../src/server/api.ts";
import { Confirm } from "./Confirm.tsx";

/** What the page says of the search provider, from the daemon's view of it and of where searches go. Pure. */
export function searchProviderWords(input: {
	readonly service: string;
	/** The band searches with it now. */
	readonly inUse: boolean;
	/** The engine the band searches with now, by name. */
	readonly engine: string;
	readonly account: Pick<AccountView, "stale"> | undefined;
	/** It rejected the key kept, at a search. */
	readonly keyRefused?: boolean | undefined;
}): { readonly key: string; readonly use: string; readonly forget: string; readonly remove: string } {
	const { service, inUse, engine, account, keyRefused } = input;
	const back = "Web search goes back to DuckDuckGo.";
	return {
		key:
			account === undefined
				? "No key yet."
				: account.stale === true
					? "Its key no longer fits. Give it a new one."
					: keyRefused === true
						? `${service} rejected the key. Give it a new one.`
						: "A key is kept on the computer banda runs on. No agent ever sees it.",
		use: inUse
			? `The band searches the web with ${service}. To change that, choose another under Web search in Settings.`
			: account === undefined || account.stale === true
				? `The band searches the web with ${engine}. Once ${service} has a key, you can choose it under Web search in Settings.`
				: `The band searches the web with ${engine}. To search with ${service}, choose it under Web search in Settings.`,
		forget: inUse ? `${back} You can give it a key again.` : "You can give it a key again.",
		remove: inUse
			? `Its key is forgotten. ${back} You can add it again.`
			: "Its key is forgotten. You can add it again.",
	};
}

export function SearchProviderDetails({
	view,
	service,
	about,
	inUse,
	engine,
	keyRefused,
	busy = false,
	onKey,
	onForget,
	onRemove,
}: {
	view: ConnectionView;
	service: string;
	about?: string | undefined;
	inUse: boolean;
	engine: string;
	/** It rejected the key kept, at a search. */
	keyRefused?: boolean | undefined;
	busy?: boolean | undefined;
	/** Give it a key: its first, or another in place of the one kept. */
	onKey?: (() => void) | undefined;
	/** Forget the key kept, once the owner said so. */
	onForget?: ((account: AccountView) => void) | undefined;
	onRemove?: (() => void) | undefined;
}) {
	const account = view.accounts?.[0];
	const words = searchProviderWords({ service, inUse, engine, account, keyRefused });
	return (
		<div className="flex min-w-0 flex-col gap-6" data-search-provider={view.name}>
			{about === undefined || about === "" ? null : <p className="text-ui text-ink-2">{about}</p>}
			<section className="flex min-w-0 flex-col gap-2">
				<h2 className="text-ui font-semibold text-ink">Key</h2>
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-field border border-line-soft px-3.5 py-2.5">
					<span className="min-w-0 flex-1 basis-56 text-ui text-ink">{words.key}</span>
					<span className="flex items-center gap-1.5">
						{onKey === undefined ? null : (
							<Button variant="outline" size="xs" className="pointer-coarse:min-h-11" disabled={busy} onClick={onKey}>
								{account === undefined ? "Add a key" : "Change key"}
							</Button>
						)}
						{account === undefined || onForget === undefined ? null : (
							<Confirm
								title={`Forget ${service}'s key?`}
								body={words.forget}
								action="Forget key"
								keep="Keep the key"
								onConfirm={() => onForget(account)}
							>
								<Button variant="ghost" size="xs" className="pointer-coarse:min-h-11" disabled={busy}>
									Forget key
								</Button>
							</Confirm>
						)}
					</span>
				</div>
			</section>
			<section className="flex min-w-0 flex-col gap-2">
				<h2 className="text-ui font-semibold text-ink">Web search</h2>
				<p className="text-ui text-ink-2">{words.use}</p>
			</section>
			{onRemove === undefined ? null : (
				<div className="border-t border-line-soft pt-4">
					<Confirm
						title={`Remove ${service}?`}
						body={words.remove}
						action="Remove"
						keep={`Keep ${service}`}
						onConfirm={onRemove}
					>
						<Button variant="destructive" size="sm" disabled={busy}>
							Remove {service}
						</Button>
					</Confirm>
				</div>
			)}
			<p role="status" className="sr-only">
				{busy ? "Saving" : ""}
			</p>
		</div>
	);
}
