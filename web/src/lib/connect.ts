/**
 * What the connect card shows (`../app/ConnectFlow.tsx`), from the daemon's view of a connection and the card's own
 * sign-in, if it started one. Pure, like `chat.ts`.
 */

import type { AvatarFace } from "../../../src/core/avatar-face.ts";
import type { Access } from "../../../src/core/connections.ts";
import type { AccountView, ConnectionView } from "../../../src/server/api.ts";
import type { ConnectState, ConnectStep } from "../chat/Connect.tsx";

/** The accounts of a connection that can be used now: signed in, and not waiting to sign in again. */
export const freshAccounts = (view: ConnectionView | undefined): readonly AccountView[] =>
	(view?.accounts ?? []).filter((account) => account.stale !== true);

export type Phase =
	| { readonly kind: "idle" }
	/** `before`: when the sign-in the daemon last finished was, as this card started its own (clocks may differ). */
	| { readonly kind: "started"; readonly before?: number | undefined; readonly url?: string | undefined }
	| { readonly kind: "failed"; readonly why: string };

/** What the card shows, from the daemon's view of the connection and this card's own sign-in, if it started one. */
export function connectState(
	view: ConnectionView | undefined,
	phase: Phase,
	agent: string | undefined,
	why: string,
): ConnectState {
	if (phase.kind === "failed") return { kind: "failed", why: phase.why };
	const fresh = freshAccounts(view);
	const label = (key: string) => fresh.find((account) => account.account === key)?.label ?? key;
	if (phase.kind === "started") {
		const finished = view?.finished;
		if (finished !== undefined && finished.at !== phase.before && finished.agent === agent) {
			if (finished.enabled === false)
				return {
					kind: "share",
					login: label(finished.account),
					...(finished.problem === undefined ? {} : { why: finished.problem }),
				};
			return { kind: finished.known ? "already" : "done", login: label(finished.account) };
		}
		if (view?.state === "signing-in" && view.code !== undefined)
			return { kind: "code", code: view.code.code, url: view.code.page };
		if (view?.state === "problem") return { kind: "failed", why: view.problem ?? "The sign-in did not finish." };
		if (phase.url !== undefined) return { kind: "code", url: phase.url };
	}
	// a sign-in by code started elsewhere for this agent (the phone came back to it): the same card
	if (view?.state === "signing-in" && view.code !== undefined && view.code.agent === agent)
		return { kind: "code", code: view.code.code, url: view.code.page };
	if (agent !== undefined) {
		const mine = fresh.filter((account) => account.agents.includes(agent));
		if (mine.length > 0) return { kind: "done", login: mine.map((account) => account.label).join(", ") };
		if (fresh.length === 1) return { kind: "share", login: (fresh[0] as AccountView).label };
		if (fresh.length > 1) return { kind: "known", logins: fresh.map((account) => account.label) };
	}
	return { kind: "connect", why };
}

/** One row of access: the scopes it stands for, taken together, and its words. */
export type ScopeChoice = { readonly label: string; readonly note?: string; readonly scopes: readonly string[] };

/** The scopes a row stands for. */
export const scopesOfChoice = (choice: ScopeChoice): readonly string[] => choice.scopes;

/** The access an owner chooses for a connection before signing in: one row per scope or bundle, the required one fixed. */
export type ScopeChoices = {
	readonly required?: ScopeChoice;
	readonly choices: readonly ScopeChoice[];
	/** What changing access means, said under the choices. */
	readonly note: string;
};

/**
 * The access a connection banda ships offers, as its definition words it: `required` the scopes every account of it
 * asks for, which its required row stands for. Undefined for a connection without choices.
 */
export function scopeChoicesOf(access: Access | undefined, required: readonly string[] = []): ScopeChoices | undefined {
	if (access === undefined) return undefined;
	return {
		...(access.required === undefined ? {} : { required: { label: access.required, scopes: required } }),
		choices: access.choices,
		note: access.note,
	};
}

/**
 * Whether the dialog stops to ask what to call the account just signed in to: one its server did not name (numbered),
 * signed in to now, not yet named, nor used as it is. It asks wherever the sign-in started, so the dialog never closes
 * on an account read by its number.
 */
export const asksName = (
	state: ConnectState,
	finishedNow: boolean,
	used: boolean,
	named: boolean,
	account: Pick<AccountView, "numbered"> | undefined,
): boolean =>
	(state.kind === "done" || state.kind === "already" || state.kind === "share") &&
	finishedNow &&
	!used &&
	!named &&
	account?.numbered === true;

/** What the connect dialog shows, from the card's state and the dialog's own: the first that holds, in this order. */
export function connectStep(input: {
	readonly naming: boolean;
	readonly account: Pick<AccountView, "label" | "agents"> | undefined;
	readonly nameProblem: string | undefined;
	/** The agent the dialog connects for; none when it connects for the band, which then picks the agents. */
	readonly agent: { readonly id: string } | undefined;
	readonly login: string | undefined;
	readonly band: readonly { readonly id: string; readonly name: string; readonly face: AvatarFace }[];
	readonly choosing: boolean;
	readonly busy: boolean;
	readonly state: ConnectState;
	readonly phase: Phase;
	readonly finishedNow: boolean;
}): ConnectStep {
	const { naming, account, agent, login, state, phase } = input;
	if (naming && account !== undefined) return { kind: "name", login: account.label, why: input.nameProblem };
	if (agent === undefined && login !== undefined && account !== undefined)
		return {
			kind: "agents",
			login,
			agents: input.band.map((each) => ({
				id: each.id,
				name: each.name,
				face: each.face,
				on: account.agents.includes(each.id),
			})),
		};
	if (input.choosing) return { kind: "permissions" };
	if (input.busy && state.kind !== "known" && state.kind !== "share") return { kind: "starting" };
	// until the daemon finishes this sign-in, what the agent had before is not its outcome
	if (phase.kind === "started" && !input.finishedNow && state.kind !== "code" && state.kind !== "failed")
		return { kind: "starting" };
	return state;
}

/**
 * The access a sign-in asks for at first: for an account signed in to again, what it has now as far as the definition
 * still offers it (required, or in one of its choices); else the connection's current scopes.
 */
export function startingScopes(
	signingAgain: Pick<AccountView, "scopes"> | undefined,
	offered: ScopeChoices | undefined,
	current: readonly string[],
): readonly string[] {
	if (signingAgain?.scopes === undefined || offered === undefined) return current;
	return signingAgain.scopes.filter(
		(scope) =>
			(offered.required?.scopes ?? []).includes(scope) ||
			offered.choices.some((choice) => choice.scopes.includes(scope)),
	);
}

/**
 * What starting a sign-in sends besides the agent: the access picked, where the connection offers a choice, and the
 * account it signs in to again, so that signing in as anyone else changes nothing for that account.
 */
export function signInBody(
	choices: boolean,
	picked: readonly string[],
	signingAgain: Pick<AccountView, "account"> | undefined,
): { readonly scopes?: readonly string[]; readonly account?: string } {
	return {
		...(choices ? { scopes: picked } : {}),
		...(signingAgain === undefined ? {} : { account: signingAgain.account }),
	};
}

const KEY_KEPT = "banda keeps the key on the computer it runs on. No agent ever sees it.";

/** Why a connection that takes a key asks for one, before any is given: a search provider's is to search with. */
export const keyWhy = (service: string, search: boolean) =>
	search
		? `Paste a key from your ${service} account, to search the web with it. ${KEY_KEPT}`
		: `Paste a key from your ${service} account. ${KEY_KEPT}`;

/**
 * What the connect dialog shows for a connection that takes a key instead of a sign-in: the field, with why the last
 * key was not taken; and once one was, what that changes. A search provider is not used until the owner chooses it.
 */
export function keyStep(input: {
	readonly service: string;
	/** A search provider: `web_search` uses its key, once chosen in Settings. */
	readonly search: boolean;
	/** What the field is for, in a line. */
	readonly detail: string;
	readonly taken: boolean;
	readonly problem: string | undefined;
}): Extract<ConnectStep, { kind: "key" | "keyed" }> {
	if (input.taken)
		return {
			kind: "keyed",
			detail: input.search
				? `${KEY_KEPT} To search with ${input.service}, choose it under Web search in Settings.`
				: KEY_KEPT,
		};
	return {
		kind: "key",
		why: input.detail,
		...(input.problem === undefined ? {} : { problem: input.problem }),
	};
}
