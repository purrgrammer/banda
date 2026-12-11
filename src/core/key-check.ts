/**
 * What checking a provider's key at saving said, and the words the app says it in. The daemon checks a key it is
 * given before keeping it (`./check-key.ts`), with one request that lists models and runs none: the provider either
 * accepted the key, refused it, or could not be asked. A refused key is not kept. One the daemon could not check is
 * kept, and said to be unchecked: a network that is down or a provider that is slow is never called a wrong key.
 *
 * Plain data, shared with the web.
 */

/** Why a key was kept without being checked. */
export type Unchecked =
	/** banda knows no request of this provider's that checks a key without running a model. */
	| "no-check"
	/** The provider did not answer within the check's time. */
	| "timeout"
	/** The provider could not be reached: no network, a name that does not resolve, a refused connection. */
	| "offline"
	/** The provider answered something that says nothing of the key: an outage, a limit, a page that moved. */
	| "answer";

export type KeyCheck =
	| { readonly result: "accepted" }
	| { readonly result: "rejected"; readonly status: number }
	| { readonly result: "unchecked"; readonly why: Unchecked; readonly status?: number };

/** How long a key's check waits for the provider before it keeps the key unchecked. */
export const KEY_CHECK_MS = 8_000;

/** The words for a key's check, in the owner's terms: what happened, and what follows from it. */
export function keyCheckWords(check: KeyCheck, provider: string): string {
	if (check.result === "accepted") return `${provider} accepted the key.`;
	if (check.result === "rejected")
		return `${provider} refused this key, so it wasn't saved. Check it was copied whole, or make a new one.`;
	const after = "If the key is wrong, your first message will say so.";
	switch (check.why) {
		case "no-check":
			return `Key saved. banda can't check ${provider} keys before they're used. ${after}`;
		case "timeout":
			return `Key saved, but not checked: ${provider} didn't answer in ${KEY_CHECK_MS / 1000} seconds. ${after}`;
		case "offline":
			return `Key saved, but not checked: banda couldn't reach ${provider}. Is this computer online? ${after}`;
		case "answer":
			return `Key saved, but not checked: ${provider} couldn't say whether it's right just now${
				check.status === undefined ? "" : ` (it answered ${check.status})`
			}. ${after}`;
	}
}

/** A key the provider refused, as the daemon answers it: no other refusal of a key's form uses this status. */
export const KEY_REFUSED_STATUS = 422;
