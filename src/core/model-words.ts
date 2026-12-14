/**
 * A model's failure in banda's words (DESIGN.md "Copy"): what the owner reads where a failure leaves the daemon, never
 * what the provider said, which the store keeps and the log hears. Plain data, so the web reads the same words; the
 * daemon picks one (`modelWords`, `model-failure.ts`). A sentence never says "Try again": the screen offers it once.
 */
export const MODEL_WORDS = {
	signIn: "the sign-in to the model provider expired.",
	key: "the model provider refused its key.",
	busy: "the model provider is busy.",
	/** The request got no answer at all from the provider (`reachedOf`): no network, nothing listening, no answer in time. */
	unreachable: "banda couldn't reach the model provider.",
	dropped: "the connection to the model provider was lost.",
	failed: "the model provider returned an error.",
	/** No key or sign-in for the provider when it failed, as banda's credentials said then. */
	none: "the model provider has no key or sign-in yet.",
	/**
	 * A run whose model banda did not have (pi-durable's `no_model`). It names no model: nothing the store keeps of that
	 * run holds its id, and the agent's model today is not the one that run asked for.
	 */
	noModel: "this agent's model wasn't available.",
} as const;

/** The fix a chat names, where it is: Settings. A screen that offers its own way says that instead (`failureWords`). */
export const MODEL_REMEDY = {
	signIn: "Sign in again in Settings.",
	key: "Sign in again or change the key in Settings.",
	none: "Connect it in Settings.",
	model: "Choose one in Settings.",
} as const;

/** Which of banda's fixes a failure names. */
export type Fix = keyof typeof MODEL_REMEDY;

/**
 * A failure as banda says it: what happened, and the fix it names, when banda knows one. The fix is a field of its
 * own, so a screen with its own way (first run) picks its words by it and never reads the sentence.
 */
export type Failure = { readonly failed: string; readonly fix?: Fix };

/** A failure as the owner reads it: what happened, then its fix, in Settings unless `remedy` says a screen's own way. */
export const failureWords = (
	{ failed, fix }: Failure,
	remedy: (fix: Fix) => string = (named) => MODEL_REMEDY[named],
): string => (fix === undefined ? failed : `${failed} ${remedy(fix)}`);
