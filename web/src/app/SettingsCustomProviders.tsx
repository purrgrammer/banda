/**
 * Settings' servers of the owner's, live: read from the daemon while the Model tab shows and after each change, to use,
 * check, edit or remove. On a phone too: a server takes no sign-in, and its address is said as the computer banda runs
 * on sees it. Adding one is Add a provider's (`./SettingsProviders.tsx`).
 */
import { Button } from "@/components/ui/button";
import { listServerModels, useCustomProviders } from "../areas/custom-providers.ts";
import { CustomProviders } from "../chat/CustomProviders.tsx";
import { runsOnDevice } from "../lib/api.ts";
import { failureWords } from "../lib/attempt.ts";

export function SettingsCustomProviders({ current }: { current: string }) {
	const { servers, checking, error, edit, remove, use, check } = useCustomProviders(current);
	if (servers.state === "failed")
		return (
			<div role="alert" className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-ui text-ink-2">
				Your own servers could not be read: {failureWords(servers.error)}
				<Button size="sm" variant="outline" onClick={servers.again}>
					Try again
				</Button>
			</div>
		);
	const view = servers.state === "read" ? servers.value : undefined;
	// read before and not now: those shown may no longer be so
	const stale =
		servers.state === "read" && servers.error !== undefined
			? `Your own servers could not be read: ${failureWords(servers.error)}`
			: undefined;
	if (view === undefined || (view.providers.length === 0 && view.error === undefined && stale === undefined))
		return null;
	return (
		<CustomProviders
			view={view}
			current={current}
			here={!runsOnDevice}
			checking={checking}
			error={error ?? stale}
			list={listServerModels}
			onEdit={edit}
			onRemove={remove}
			onUse={(id) => void use(id)}
			onCheck={(id) => void check(id)}
			bare
		/>
	);
}
