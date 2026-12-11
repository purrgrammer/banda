/**
 * A model's failure in banda's words (DESIGN.md "Copy"): what the owner reads where a failure leaves the daemon, never
 * what the provider said, which the store keeps and the log hears. Plain data, so the web reads the same words; the
 * daemon picks one (`modelWords`, `model-failure.ts`). A sentence never says "Try again": the screen offers it once.
 */
export const MODEL_WORDS = {
	signIn: "the sign-in to the model provider expired.",
	key: "the model provider refused its key.",
	busy: "the model provider is busy.",
	dropped: "the connection to the model provider was lost.",
	refused: "the model provider refused the request. Check the model and its account in Settings.",
	failed: "the model provider returned an error.",
} as const;

/** The fix a chat names for a sign-in or a key: where it is, Settings. A screen that offers its own way replaces it. */
export const MODEL_REMEDY = {
	signIn: "Sign in again in Settings.",
	key: "Sign in again or change the key in Settings.",
} as const;
