/**
 * Where a model's failure meets the owner (DESIGN.md "Copy"): the store keeps what the provider said, untouched, so
 * pi-durable retries what is transient and compacts what overflowed; every exit toward the owner, a paired device, a
 * gateway or another agent's model says it in banda's words (`modelWords`), and the log hears the provider once, as
 * every request fails (`heard`).
 */
import {
	type AssistantMessage,
	type AssistantMessageEventStream,
	isRetryableAssistantError,
	type MutableModels,
} from "@earendil-works/pi-ai";
import {
	type ConversationId,
	defineExtension,
	type EntryId,
	type EntryRecord,
	GenerationTask,
	hook,
	type SubmissionRecord,
	type Tx,
} from "@earendil-works/pi-durable";
import { CUT_OFF, cutOff } from "./cut-off.ts";
import { isInputKind } from "./inputs.ts";
import { type Failure, failureWords, MODEL_WORDS } from "./model-words.ts";

/**
 * Whether a provider has a key or a sign-in in banda's credentials, as Settings reads it (`checkAuth`). Unknown reads as
 * yes: a credential that could not be checked is not said to be missing.
 */
export type Credentialed = (provider: string) => Promise<boolean>;

export const credentialedIn =
	(models: Pick<MutableModels, "checkAuth">): Credentialed =>
	(provider) =>
		models.checkAuth(provider).then(
			(found) => found !== undefined,
			() => true,
		);

/** The diagnostic a failed answer carries when its provider had no key or sign-in as it failed. */
export const NO_CREDENTIAL = "banda.no-credential";

/**
 * Records, on each failed answer as it ends and before pi-durable stores it, whether its provider had no key or sign-in
 * then: a fact of that moment, kept with the answer in pi-ai's own `diagnostics`, so every exit reads it from the store
 * and a credential added or removed later changes nothing said of it. The provider's text stays untouched.
 */
export const noCredentialExtension = defineExtension({
	name: "banda.no-credential",
	hooks: [
		hook(GenerationTask, {
			afterResponse: async (message, api) => {
				if (message.stopReason !== "error" || (await credentialedIn(api.models)(message.provider))) return;
				message.diagnostics = [...(message.diagnostics ?? []), { type: NO_CREDENTIAL, timestamp: message.timestamp }];
			},
		}),
	],
});

/** Whether `message` failed while its provider had no key or sign-in, as recorded when it failed. */
export const hadNoCredential = (message: AssistantMessage): boolean =>
	message.diagnostics?.some((diagnostic) => diagnostic.type === NO_CREDENTIAL) === true;

/** A failed answer as banda says it: what its provider said, and what was recorded beside it as it failed. */
export const answerFailure = (message: AssistantMessage): Failure =>
	modelFailure(message.errorMessage, !hadNoCredential(message));
export const answerWords = (message: AssistantMessage): string => failureWords(answerFailure(message));

/**
 * The newest failed answer in conversation `chat`, from entry `from` on (a run's input): the answer a run's model error
 * ended on. Undefined when none failed there.
 */
export async function failedAnswer(
	tx: Tx,
	chat: number,
	from: EntryId | undefined,
): Promise<AssistantMessage | undefined> {
	const page = await tx.scanEntries(
		{
			conversationId: chat as ConversationId,
			order: "descending",
			...(from === undefined ? {} : { minEntryId: from }),
		},
		20,
	);
	return failedAmong(page.items);
}

/**
 * What a provider said, as banda says it: a provider with no key or sign-in when it failed (`credentialed`, recorded
 * then) as that; an expired sign-in, a refused key and a lost connection as providers word them; busy when pi-ai finds
 * it worth retrying. Anything else only that it returned an error: nothing structured says why, and a wrong fix is
 * worse than none. Never the provider's text.
 */
export function modelFailure(said: string | undefined, credentialed = true): Failure {
	if (!credentialed) return { failed: MODEL_WORDS.none, fix: "none" };
	if (said === undefined || said.trim() === "") return { failed: MODEL_WORDS.failed };
	if (/OAuth refresh failed|invalid_grant|refresh token (expired|revoked|is invalid)/i.test(said))
		return { failed: MODEL_WORDS.signIn, fix: "signIn" };
	if (/stream ended|terminated|socket|ECONNRESET|ETIMEDOUT|network|fetch failed|timed? ?out/i.test(said))
		return { failed: MODEL_WORDS.dropped };
	if (
		/API[_ ]?KEY[_ ]?INVALID|api key not valid|invalid (x-)?api[- ]key|incorrect api key|\b401\b|unauthori[sz]ed/i.test(
			said,
		)
	)
		return { failed: MODEL_WORDS.key, fix: "key" };
	const failed = { role: "assistant", stopReason: "error", errorMessage: said } as AssistantMessage;
	return { failed: isRetryableAssistantError(failed) ? MODEL_WORDS.busy : MODEL_WORDS.failed };
}
export const modelWords = (said: string | undefined, credentialed = true): string =>
	failureWords(modelFailure(said, credentialed));

/** A run whose model banda did not have (pi-durable's `no_model`), and the fix. */
export const NO_MODEL: Failure = { failed: MODEL_WORDS.noModel, fix: "model" };

/**
 * Why a run ended unanswered (pi-durable's `RunFailureReason`): a model's error as its failed answer says
 * (`answerFailure`), else as `modelFailure` says the detail; a model banda did not have; any other reason named, never
 * its detail, which is the daemon's own.
 */
export function runFailure(
	reason: string,
	{ detail, answer }: { detail?: string; answer?: AssistantMessage } = {},
): Failure {
	if (reason === "model_error") return answer === undefined ? modelFailure(detail) : answerFailure(answer);
	if (reason === "no_model") return NO_MODEL;
	return { failed: `the request failed: ${reason.replaceAll("_", " ")}.` };
}
export const runFailureWords = (...args: Parameters<typeof runFailure>): string => failureWords(runFailure(...args));

/** The newest failed answer among `entries`, newest first. */
export function failedAmong(entries: readonly EntryRecord[]): AssistantMessage | undefined {
	for (const entry of entries) {
		const message = entry.model?.[0];
		if (message?.role === "assistant" && message.stopReason === "error") return message;
	}
	return undefined;
}

/**
 * How an input failed, from what the store keeps of it and nothing a task said: how its submission settled
 * (pi-durable's typed reason) and its run's entries, newest first (`entries`, from the input on). Undefined when the
 * store does not say: the submission is gone, or it settled answered on an answer that was not cut off (pi-durable
 * settles an answer that errored unanswered).
 */
export function settledFailure(
	settled: SubmissionRecord | undefined,
	entries: readonly EntryRecord[],
): Failure | undefined {
	if (settled?.status === "unanswered") {
		const answer = failedAmong(entries);
		return runFailure(settled.reason, answer === undefined ? {} : { answer });
	}
	if (settled?.status !== "done") return undefined;
	const newest = entries.find((entry) => entry.model?.[0]?.role === "assistant")?.model?.[0];
	return newest?.role === "assistant" && cutOff(newest) ? { failed: CUT_OFF } : undefined;
}

/**
 * How the input submitted under `request` in conversation `chat` failed, from what the store keeps of it: how its
 * submission settled and its run's entries (`settledFailure`). Undefined when the store does not say.
 */
export async function submittedFailure(tx: Tx, chat: number, request: string): Promise<Failure | undefined> {
	const conversationId = chat as ConversationId;
	const settled = await tx.submissionByRequest(conversationId, request);
	if (settled?.entry === undefined) return settledFailure(settled, []);
	// its run: from its input on, to the answer that ended it, or to the next input once an answer of it failed; never
	// an entry before it, nor a later run's
	const run: EntryRecord[] = [];
	const page = await tx.scanEntries({ conversationId, order: "ascending", minEntryId: settled.entry }, 50);
	for (const entry of page.items) {
		if (run.length > 0 && isInputKind(entry.kind) && failedAmong(run) !== undefined) break;
		run.push(entry);
		const message = entry.model?.[0];
		if (message?.role === "assistant" && message.stopReason !== "toolUse" && message.stopReason !== "error") break;
	}
	return settledFailure(settled, run.reverse());
}

/** `words` as a sentence of its own: its first letter capital. */
export const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/**
 * `models`, whose every failed request `told` hears, as the provider said it: an error response, a stream or a call
 * that threw, and a credential that failed before any provider was asked (`Models.stream` resolves auth first).
 * Nothing it hands on changes.
 */
export function heard(models: MutableModels, told: (provider: string, said: string) => void): MutableModels {
	const failed = (provider: string) => (message: AssistantMessage) => {
		if (message.stopReason === "error") told(provider, message.errorMessage ?? "");
	};
	const threw = (provider: string) => (error: unknown) => {
		told(provider, error instanceof Error ? error.message : String(error));
		throw error;
	};
	return new Proxy(models, {
		get(target, key) {
			const value = Reflect.get(target, key, target);
			if (typeof value !== "function") return value;
			if (key === "stream" || key === "streamSimple" || key === "streamDeferred")
				return (model: { provider: string }, ...rest: unknown[]) => {
					let stream: AssistantMessageEventStream;
					try {
						stream = value.call(target, model, ...rest);
					} catch (error) {
						return threw(model.provider)(error);
					}
					void stream.result().then(failed(model.provider), () => {});
					return stream;
				};
			if (key === "complete" || key === "completeSimple" || key === "fetchDeferred")
				return (model: { provider: string }, ...rest: unknown[]) =>
					(value.call(target, model, ...rest) as Promise<AssistantMessage>).then((message) => {
						failed(model.provider)(message);
						return message;
					}, threw(model.provider));
			return value.bind(target);
		},
	});
}
