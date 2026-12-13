/**
 * Model tiers in the app: the tier new chats start on, the models the tiers run on (read when a page that shows them
 * opens, and after each change), and a chat's own tier.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { KeyCheck } from "../../../src/core/key-check-words.ts";
import type { Tier } from "../../../src/core/tiers.ts";
import { api, type CompanionView, type TiersChange, type TiersView } from "../lib/api.ts";
import { failureWords } from "../lib/attempt.ts";
import { Unsent } from "../lib/refusals.ts";
import type { ShellHandlers } from "../lib/shell.ts";

declare module "../lib/shell.ts" {
	interface Shell {
		/** The provider accounts whose sign-in expired, which light Settings in the menu; undefined until said. */
		readonly expiredSignIns?: readonly string[];
	}
}

export const shell: ShellHandlers = {
	providers: (event) => ({ expiredSignIns: event.expired }),
};

let tiers: TiersView | undefined;
let reading: Promise<void> | undefined;
const listeners = new Set<() => void>();

function show(next: TiersView) {
	tiers = next;
	for (const listener of listeners) listener();
}

/** Read the models again; one read at a time. A failed read leaves what was shown. */
export function readTiers(): Promise<void> {
	reading ??= api<TiersView>("/tiers")
		.then(show, () => {})
		.finally(() => {
			reading = undefined;
		});
	return reading;
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	// read again whenever something shows them after nothing did: the keys may have changed since
	if (listeners.size === 1) void readTiers();
	return () => listeners.delete(listener);
}

/** The models the tiers run on, once read. */
export function useTiers(): TiersView | undefined {
	return useSyncExternalStore(subscribe, () => tiers);
}

/** The tier new chats start on; the companion as it is after, or rejects with why not. */
export const setDefaultTier = (tier: Tier) =>
	api<CompanionView>("/companion", { method: "PUT", body: JSON.stringify({ tier }) });

/** Change the provider, or one tier's model; rejects with why not. */
export async function changeModels(change: TiersChange): Promise<void> {
	show(await api<TiersView>("/tiers", { method: "PUT", body: JSON.stringify(change) }));
}

/** One account of a provider: its first is the provider's own id, another `<provider>@<account>`. */
export type ProviderAccountView = {
	readonly id: string;
	/** The owner's name for it; the provider's name for its first, until the owner names that one. */
	readonly label: string;
	readonly connected: boolean;
	/** Its credential came from a finished sign-in; a key or a cloud's settings is saved and not yet tried. */
	readonly signedIn?: true;
	/** Since when its sign-in stopped renewing, once that kept failing: signing in again puts it right. */
	readonly expired?: number;
	/** Connected by a credential from around the daemon, not one connected here: unverified, and not ours to forget. */
	readonly ambient?: boolean;
	/** What that credential came from ("ANTHROPIC_API_KEY"), as pi-ai names it. */
	readonly source?: string;
	readonly connecting: boolean;
	/** While a sign-in takes a pasted code or address: what the provider asks. */
	readonly question?: string;
	/** The provider's ways to sign in, and the one the attempt under way takes. */
	readonly methods?: readonly { readonly id: string; readonly label: string }[];
	readonly method?: string;
	readonly error?: string;
};

/** A provider (`GET /api/providers`): how it connects, and its accounts, its first always listed. */
export type ProviderView = {
	readonly id: string;
	readonly name: string;
	readonly apiKey: boolean;
	readonly oauth: boolean;
	/** A cloud's own form, when signing in takes more than a key (`src/core/provider-forms.ts`). */
	readonly form?: import("../../../src/core/provider-forms.ts").ProviderForm;
	/** How many models pi-ai's catalog lists for it. */
	readonly models: number;
	/** Whether banda has Quick, Balanced and Deep picked for it; else the owner starts it on one model. */
	readonly presets: boolean;
	/** Its list can be read from the provider itself (pi-ai's refresh), not only pi-ai's catalog. */
	readonly refresh?: true;
	readonly accounts: readonly ProviderAccountView[];
};

/** The account `id` and the provider it belongs to. */
export function accountIn(providers: readonly ProviderView[], id: string | undefined) {
	for (const provider of providers)
		for (const account of provider.accounts) if (account.id === id) return { provider, account };
	return undefined;
}

export const readProviders = () => api<ProviderView[]>("/providers");

/**
 * Connect with a key, or start a sign-in (`method` one of the provider's ways); a sign-in replaces one under way. `use`
 * false leaves what the band thinks with as it is (a sign-in again).
 */
export const connectProvider = (id: string, type: "oauth" | "api_key", key?: string, method?: string, use?: false) =>
	api<{ url?: string; checked?: KeyCheck }>(`/providers/${encodeURIComponent(id)}`, {
		method: "POST",
		body: JSON.stringify({
			type,
			...(key === undefined ? {} : { key }),
			...(method === undefined ? {} : { method }),
			...(use === undefined ? {} : { use }),
		}),
	});

/** Add another account to `provider`, named `label`: with a key, or a sign-in whose link comes back. */
export const addProviderAccount = (provider: string, label: string, type: "oauth" | "api_key", key?: string) =>
	api<{ id: string; url?: string; checked?: KeyCheck }>(`/providers/${encodeURIComponent(provider)}/accounts`, {
		method: "POST",
		body: JSON.stringify({ label, type, ...(key === undefined ? {} : { key }) }),
	});

/** Check the key saved for account `id` with its provider, as saving it did: one short request. */
export const checkProviderKey = (id: string) =>
	api<{ checked: KeyCheck }>(`/providers/${encodeURIComponent(id)}/check`, { method: "POST" });

/** Name a provider account in the owner's words; unique among its provider's accounts. */
export const renameProviderAccount = (id: string, label: string) =>
	api<Record<string, never>>(`/providers/${encodeURIComponent(id)}/label`, {
		method: "PUT",
		body: JSON.stringify({ label }),
	});

/** End a sign-in under way; its link no longer finishes anything. */
export const cancelSignIn = (id: string) =>
	api<Record<string, never>>(`/providers/${encodeURIComponent(id)}/sign-in`, { method: "DELETE" });

/** Finish a sign-in with the code or the address the provider's page showed. */
export const answerSignIn = (id: string, value: string) =>
	api<Record<string, never>>(`/providers/${encodeURIComponent(id)}/answer`, {
		method: "POST",
		body: JSON.stringify({ value }),
	});

/** pi-ai's words for a provider's ways to sign in, as the app says them. */
const WAYS: Readonly<Record<string, string>> = { browser: "Sign in in the browser", copy_code: "Sign in with a code" };
export const wayLabel = (way: { readonly id: string; readonly label: string }) => WAYS[way.id] ?? way.label;

/**
 * Sign out of a provider account (an added one is forgotten with it); the daemon moves the band to another still
 * connected if it thought with this one.
 */
export const disconnectProvider = (id: string) =>
	api<Record<string, never>>(`/providers/${encodeURIComponent(id)}`, { method: "DELETE" });

/**
 * Connecting providers, for first run and Settings alike: the providers as the daemon sees them (read again every two
 * seconds while shown, so a sign-in finished in another tab shows); `pick` opens a provider's sign-in in a tab of its
 * own (opened from the tap, so it is not blocked; picked again, or another `method`, it replaces the one under way) or
 * toggles its key form; `answer` finishes a sign-in with a pasted code; `cancel` ends one; `key` connects with a key,
 * which the daemon checks as it saves it (`checked`, how it went), and `check` checks a saved one again; `use` thinks with a connected one; `signOut` forgets one; `rename` names one; `add` adds another account to a provider, named by the
 * owner, with a key or a sign-in. Each takes an account's id. A connected account becomes the band's.
 */
export function useProviderConnect() {
	const [providers, setProviders] = useState<readonly ProviderView[]>([]);
	// until the list is read once: that it is being read, then why it could not be; a list once read stays
	const [unread, setUnread] = useState<string | undefined>("Reading the providers…");
	const [open, setOpen] = useState<string | undefined>(undefined);
	const [waiting, setWaiting] = useState<string | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	// the account (or the provider adding one) whose key the daemon is checking, and how the key last saved or checked
	// here was found, as it answered: one account at a time
	const [checking, setChecking] = useState<string | undefined>(undefined);
	const [checked, setChecked] = useState<{ readonly id: string; readonly check: KeyCheck } | undefined>(undefined);
	const pending = useRef<string | undefined>(undefined);
	// a sign-in again of an account already connected: once it ends, what the band thinks with stays as it was
	const again = useRef(false);
	// reads are numbered: one that left before a sign-in started says nothing about how that sign-in ended
	const reads = useRef(0);
	const started = useRef(0);
	const refresh = useCallback(() => {
		const read = ++reads.current;
		return readProviders()
			.then(async (next) => {
				setProviders(next);
				setUnread(undefined);
				if (read <= started.current) return;
				const found = accountIn(next, pending.current);
				if (found === undefined) return;
				const picked = found.account;
				if (picked.error !== undefined) {
					pending.current = undefined;
					setWaiting(undefined);
					setError(`${found.provider.name} didn't finish: ${picked.error}. Try again.`);
				} else if (picked.connected && !picked.connecting) {
					pending.current = undefined;
					setWaiting(undefined);
					if (again.current) return;
					// signed in, the band thinks with it: refused, the providers say why, where the sign-in was started
					await changeModels({ provider: picked.id }).catch((reason: unknown) =>
						setError(`Couldn't think with ${found.provider.name}. ${failureWords(reason)}`),
					);
					await readTiers();
				} else if (!picked.connecting) {
					// ended without failing: cancelled, from here or another tab, or the daemon restarted
					pending.current = undefined;
					setWaiting(undefined);
				}
			})
			.catch((reason: unknown) =>
				setUnread((now) => (now === undefined ? now : `The providers could not be read: ${failureWords(reason)}`)),
			);
	}, []);
	useEffect(() => {
		void refresh();
		const timer = setInterval(() => void refresh(), 2000);
		return () => clearInterval(timer);
	}, [refresh]);
	const failed = (reason: unknown) => setError(failureWords(reason));
	const use = async (id: string) => {
		setError(undefined);
		await changeModels({ provider: id }).catch(failed);
		await readTiers();
	};
	/** A sign-in's tab, opened from the tap so it is not blocked; undefined, said why, when the browser blocked it. */
	const signInTab = () => {
		const tab = window.open("about:blank", "_blank");
		if (tab === null) {
			setError("Your browser blocked the sign-in tab. Allow pop-ups for banda, then pick again.");
			return undefined;
		}
		tab.opener = null;
		return tab;
	};
	const pick = async (id: string, method?: string) => {
		const found = accountIn(providers, id);
		if (found === undefined) return;
		const { provider, account } = found;
		setError(undefined);
		// an ambient credential is already usable, so Use still works; Connect means connect over it, and must not
		// fall through to using the very credential the owner is trying to replace; an expired sign-in signs in again
		const renewing = account.connected && account.expired !== undefined;
		if (account.connected && account.ambient !== true && !renewing) return use(id);
		if (!provider.oauth) {
			setOpen((was) => (was === id ? undefined : id));
			return;
		}
		const tab = signInTab();
		if (tab === undefined) return;
		setWaiting(id);
		try {
			const link = await connectProvider(id, "oauth", undefined, method, renewing ? false : undefined);
			if (link.url === undefined) throw new Unsent(`${provider.name} sent no sign-in link. Try again.`);
			pending.current = id;
			again.current = renewing;
			started.current = reads.current;
			tab.location.replace(link.url);
			await refresh();
		} catch (reason) {
			tab.close();
			setWaiting(undefined);
			failed(reason);
		}
	};
	const answer = async (id: string, value: string) => {
		setError(undefined);
		await answerSignIn(id, value).catch(failed);
		await refresh();
	};
	const cancel = async (id: string) => {
		setError(undefined);
		if (pending.current === id) pending.current = undefined;
		setWaiting((was) => (was === id ? undefined : was));
		await cancelSignIn(id).catch(failed);
		await refresh();
	};
	const key = async (id: string, value: string) => {
		setError(undefined);
		setChecked(undefined);
		setWaiting(id);
		setChecking(id);
		try {
			const saved = await connectProvider(id, "api_key", value);
			setChecking(undefined);
			if (saved.checked !== undefined) setChecked({ id, check: saved.checked });
			await changeModels({ provider: id });
			setOpen(undefined);
			await readTiers();
			await refresh();
		} catch (reason) {
			failed(reason);
		} finally {
			setWaiting(undefined);
			setChecking(undefined);
		}
	};
	/** Check account `id`'s saved key again, as saving it did. */
	const check = async (id: string) => {
		setError(undefined);
		setChecked(undefined);
		setWaiting(id);
		setChecking(id);
		try {
			setChecked({ id, check: (await checkProviderKey(id)).checked });
		} catch (reason) {
			failed(reason);
		} finally {
			setWaiting(undefined);
			setChecking(undefined);
		}
	};
	/** Sign out of an account: a refusal rejects with why, for the row it was given on to say. */
	const signOut = async (id: string) => {
		setError(undefined);
		try {
			await disconnectProvider(id);
		} finally {
			await readTiers();
			await refresh();
		}
	};
	const rename = async (id: string, label: string) => {
		setError(undefined);
		await renameProviderAccount(id, label).catch(failed);
		await readTiers();
		await refresh();
	};
	const add = async (provider: string, label: string, value?: string) => {
		const found = providers.find((each) => each.id === provider);
		if (found === undefined) return;
		setError(undefined);
		if (value !== undefined) {
			setWaiting(provider);
			setChecking(provider);
			setChecked(undefined);
			try {
				const { id, checked: check } = await addProviderAccount(provider, label, "api_key", value);
				setChecking(undefined);
				if (check !== undefined) setChecked({ id, check });
				await changeModels({ provider: id });
				await readTiers();
				await refresh();
			} catch (reason) {
				failed(reason);
				await refresh();
			} finally {
				setWaiting(undefined);
				setChecking(undefined);
			}
			return;
		}
		const tab = signInTab();
		if (tab === undefined) return;
		setWaiting(provider);
		try {
			const link = await addProviderAccount(provider, label, "oauth");
			if (link.url === undefined) throw new Unsent(`${found.name} sent no sign-in link. Try again.`);
			pending.current = link.id;
			again.current = false;
			started.current = reads.current;
			setWaiting(link.id);
			tab.location.replace(link.url);
			await refresh();
		} catch (reason) {
			tab.close();
			setWaiting(undefined);
			failed(reason);
		}
	};
	return {
		providers,
		unread,
		open,
		waiting,
		error,
		checking,
		checked,
		pick,
		answer,
		cancel,
		key,
		check,
		use,
		signOut,
		add,
		rename,
	};
}

/** Put a chat on `tier`, from its next run on; rejects with why not. */
export const setChatTier = (chat: number, tier: Tier) =>
	api<{ tier: Tier }>(`/chats/${chat}/tier`, { method: "POST", body: JSON.stringify({ tier }) });
