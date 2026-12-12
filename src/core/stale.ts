/**
 * An account that must sign in again (`AccountView.stale`), in words. Connections, a watch's row, an object's card and
 * the chat all say this one sentence, and offer this one act; no place words it for itself.
 */

/** How a connection's accounts are given: a sign-in, or a key. */
type Given = "oauth" | "key" | "none";

/** What a stale account says: who needs what. */
export const staleWords = (service: string, auth: Given) =>
	auth === "key" ? `${service} needs a new key` : `${service} needs a new sign-in`;

/** The act that ends it, as its button says. */
export const staleFix = (auth: Given) => (auth === "key" ? "Give a new key" : "Sign in again");

/** The same, told to an agent, who can only ask the owner. */
export const staleAsk = (service: string, auth: Given) =>
	`${staleWords(service, auth)}: ask the owner to ${auth === "key" ? "give a new key" : "sign in again"} in Connections`;
