/**
 * What first run says of a greeting that failed (`Onboarding.tsx`): what stays, and the way this screen offers past the
 * fix a failure names. Pure, so it is unit-tested.
 */
import { isCustomProvider } from "../../../src/core/custom-providers.ts";
import type { Fix } from "../../../src/core/model-words.ts";

/** How the band's credential came, as its account says: a sign-in, the environment, a server of the owner's, or a key. */
export type Account =
	| { readonly connected?: boolean; readonly signedIn?: true; readonly ambient?: boolean; readonly source?: string }
	| undefined;
const credentialOf = (account: Account, provider: string | undefined) =>
	provider !== undefined && isCustomProvider(provider)
		? "server"
		: account?.signedIn === true
			? "sign-in"
			: account?.ambient === true
				? "environment"
				: "key";

/**
 * What stays after a failed greeting, as the credential came; nothing, when there is none to keep, when the failure
 * was that there was none (`fix`: one connected since is not what that greeting ran with), or when the credential was
 * never the trouble: the model was (`fix` "model").
 */
export function keptWords(account: Account, provider: string | undefined, fix?: Fix): string | undefined {
	if (fix === "none" || fix === "model") return undefined;
	if (account?.connected !== true && !(provider !== undefined && isCustomProvider(provider))) return undefined;
	switch (credentialOf(account, provider)) {
		case "server":
			return "Your server is kept.";
		case "sign-in":
			return "Your sign-in is kept.";
		case "environment":
			return `The credential from ${account?.source ?? "your environment"} is kept.`;
		default:
			return "Your key is kept.";
	}
}

/**
 * What this screen offers for the fix a failure names (the greeting's `fix`): another provider for a model banda does not have; for a
 * credential missing, refused or expired, as the credential comes.
 */
export function remedyWords(account: Account, provider: string | undefined, fix: Fix): string {
	if (fix === "model") return "Pick another provider above.";
	if (fix === "none") return "Connect it above, or pick another provider.";
	switch (credentialOf(account, provider)) {
		case "server":
			return "Check the server above, or pick another provider.";
		case "sign-in":
			return "Sign in again above, or pick another provider.";
		case "environment":
			return "Pick another provider above.";
		default:
			return "Change the key above, or pick another provider.";
	}
}

/**
 * Why the greeting failed, as this screen says it: what happened, in the daemon's words, then this screen's way for the
 * fix the daemon names beside them (`fix`, a field of its own: the words are never read to find it).
 */
export const whyWords = (
	greeting: { readonly why: string; readonly fix?: Fix },
	account: Account,
	provider: string | undefined,
): string =>
	greeting.fix === undefined ? greeting.why : `${greeting.why} ${remedyWords(account, provider, greeting.fix)}`;
