/**
 * What first run shows (DESIGN.md "The app"), from what the daemon says: the provider screen until the band can think
 * with a provider the owner picked and the lead has answered them once (or they entered without a greeting); nothing
 * until both are known. Pure, for the tests: the screens hold no state of their own about it.
 */
import type { ProviderAccountView, ProviderView } from "../areas/tiers.ts";
import type { ComputerView, GreetingView, TiersView } from "../lib/api.ts";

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
/**
 * What the greeting screen says of the agents' computer while the greeting runs: a tool the lead reaches for runs
 * there and waits for it, so the owner knows what the wait is. Nothing while it is up, off, or not said.
 */
export function computerLine(name: string, computer: ComputerView["state"] | undefined): string | undefined {
	if (computer === "starting") return `${name}'s computer is starting.`;
	if (computer === "building") return `${name}'s computer is being prepared, which takes a few minutes the first time.`;
	return undefined;
}

export function greetingDue(tiers: TiersView | undefined, greeting: GreetingView | undefined): boolean {
	if (tiers === undefined || greeting === undefined || !providerPicked(tiers)) return false;
	if (greeting.state === "none") return true;
	return greeting.state === "failed" && greeting.provider !== undefined && greeting.provider !== tiers.provider.id;
}

/**
 * What a tap on a provider of the first screen does: an ambient credential with banda's preset is the owner's pick of it
 * (`use`); a connected provider without a preset, or a cloud's own form, opens Add a provider at it (`add`), where the
 * owner picks the model it starts on, since the daemon will not think with one before; any other is connected (`pick`).
 */
export function firstTap(
	provider: Pick<ProviderView, "presets" | "form">,
	account: Pick<ProviderAccountView, "connected" | "ambient">,
): "use" | "add" | "pick" {
	if (!provider.presets && account.connected) return "add";
	if (account.ambient === true) return "use";
	return provider.form === undefined ? "pick" : "add";
}
