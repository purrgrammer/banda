/**
 * A model's failure in banda's words (DESIGN.md "Copy"): what a provider said is the log's, never the owner's. The
 * daemon's stream wrapper (`failInWords`) puts these words in every failed response, and the web reads them, so this
 * module is plain data and functions, importable by both.
 */
/** What failed, as banda says it; a sign-in or a key names the fix too (`MODEL_REMEDY`), which a screen may replace. */
export const MODEL_WORDS = {
	signIn: "the sign-in to the model provider expired.",
	key: "the model provider refused its key.",
	busy: "the model provider is busy or out of quota. Try again in a moment.",
	dropped: "the connection to the model dropped.",
	failed: "the model's provider didn't answer. Try again.",
} as const;

/** The fix a chat names for a sign-in or a key: where it is, Settings. */
export const MODEL_REMEDY = {
	signIn: "Sign in again in Settings.",
	key: "Sign in again or change the key in Settings.",
} as const;

/** Whether `text` is already banda's words for a model's failure: a stream wrapped twice says them once. */
export const inWords = (text: string) => Object.values(MODEL_WORDS).some((words) => text.startsWith(words));

/**
 * What a provider said, in banda's words: an expired sign-in, a refused key, a busy provider and a dropped connection
 * as each provider words them; anything else, that the provider didn't answer. Never the provider's text.
 */
export function modelWords(said: string): string {
	if (inWords(said)) return said;
	if (/OAuth refresh failed|invalid_grant|refresh token (expired|revoked|is invalid)/i.test(said))
		return `${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}`;
	if (/stream ended|terminated|socket|ECONNRESET|ETIMEDOUT|network|fetch failed|timed? ?out/i.test(said))
		return MODEL_WORDS.dropped;
	if (
		/API[_ ]?KEY[_ ]?INVALID|api key not valid|invalid (x-)?api[- ]key|incorrect api key|\b401\b|unauthori[sz]ed/i.test(
			said,
		)
	)
		return `${MODEL_WORDS.key} ${MODEL_REMEDY.key}`;
	if (/\b429\b|rate.?limit|quota|RESOURCE_EXHAUSTED|overloaded/i.test(said)) return MODEL_WORDS.busy;
	return MODEL_WORDS.failed;
}

/**
 * Why a run ended unanswered (pi-durable's `RunFailureReason`), in words: a model's error is already banda's (its
 * stream said it), anything else names the reason, never its detail, which is the daemon's own.
 */
export function runFailureWords(reason: string, detail?: string): string {
	if (reason === "model_error") return detail === undefined || detail === "" ? MODEL_WORDS.failed : modelWords(detail);
	return `the request failed: ${reason.replaceAll("_", " ")}.`;
}
