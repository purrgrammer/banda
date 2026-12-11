/** What the app says of a key the owner just saved (`../../../src/core/key-check.ts`), from what the daemon answered. */
import { KEY_REFUSED_STATUS, type KeyCheck, keyCheckWords } from "../../../src/core/key-check.ts";
import { Refused } from "../lib/refusals.ts";

/** What came of a key the owner saved, said where they typed it: refused on its field, or kept unchecked. */
export type KeySaid = { readonly id: string; readonly problem?: string; readonly notice?: string };

/** What `connect` answered of a key, as `KeySaid`: nothing to say of one accepted, which simply goes on. */
export function keySaid(id: string, name: string, check: KeyCheck | undefined): KeySaid | undefined {
	return check?.result === "unchecked" ? { id, notice: keyCheckWords(check, name) } : undefined;
}

/** A refusal of a key by its provider, as `KeySaid`; undefined for any other failure, said as before. */
export function keyRefusal(id: string, reason: unknown): KeySaid | undefined {
	return reason instanceof Refused && reason.status === KEY_REFUSED_STATUS
		? { id, problem: reason.message }
		: undefined;
}
