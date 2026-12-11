/**
 * What first run shows (DESIGN.md "The app"), from what the daemon says: the provider screen until the band can think
 * with a provider the owner picked and the lead has answered them once (or they entered without a greeting); nothing
 * until both are known. Pure, for the tests: the screens hold no state of their own about it.
 */
import type { GreetingView, TiersView } from "../lib/api.ts";

/** Whether the daemon has said all it will of the greeting: first run is over for its part. */
export const greetingSettled = (view: GreetingView | undefined) =>
	view?.state === "answered" || view?.state === "skipped";

export type FirstRunStep =
	/** The daemon has not said yet. */
	| "unknown"
	/** The provider screen: pick one, or wait for the greeting it brought. */
	| "providers"
	/** First run is over: what comes after it (the harnesses to bring, then the app). */
	| "done";

/** Whether the band thinks with a provider the owner picked: one with a credential, never an ambient key they never saw. */
export function providerPicked(tiers: TiersView): boolean {
	const current = tiers.providers.find((provider) => provider.id === tiers.provider.id);
	return current !== undefined && (current.ambient !== true || tiers.chosen);
}

export function firstRunStep(tiers: TiersView | undefined, greeting: GreetingView | undefined): FirstRunStep {
	if (tiers === undefined) return "unknown";
	if (!providerPicked(tiers)) return "providers";
	if (greeting === undefined) return "unknown";
	return greetingSettled(greeting) ? "done" : "providers";
}

/**
 * Whether the app should ask for the greeting now: a provider picked and none asked for yet, or one that failed on
 * another provider than the band thinks with now (the owner changed it, so the new one is tried by itself). A failure
 * on the same provider waits for the owner: Try again, another provider, or in without one.
 */
export function greetingDue(tiers: TiersView | undefined, greeting: GreetingView | undefined): boolean {
	if (tiers === undefined || greeting === undefined || !providerPicked(tiers)) return false;
	if (greeting.state === "none") return true;
	return greeting.state === "failed" && greeting.provider !== undefined && greeting.provider !== tiers.provider.id;
}
