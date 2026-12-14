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
import type { SignInOutage } from "../server/api.ts";
import { CUT_OFF, cutOff } from "./cut-off.ts";
import { type Failure, failureWords, MODEL_WORDS } from "./model-words.ts";
import { reachedOf } from "./reach.ts";
import { SignInTrouble } from "./sign-in-trouble.ts";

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

/**
 * The diagnostic a failed answer carries when its provider's sign-in was failing to renew as it failed; its `details`
 * say which outage (`SignInOutage`): the provider and since when its renewal had failed without a break.
 */
export const SIGN_IN_FAILING = "banda.sign-in-failing";

/**
 * Records, on each failed answer as it ends and before pi-durable stores it, whether its provider's renewal was failing
 * then (`SignInTrouble`, which the credential store sets before the refresh's error reaches the request): a fact of
 * that moment, as `noCredentialExtension` keeps its own, so every exit says why from the store and never from the
 * provider's words.
 */
export const signInFailingExtension = defineExtension({
	name: "banda.sign-in-failing",
	hooks: [
		hook(GenerationTask, {
			afterResponse: async (message, api, ctx) => {
				if (message.stopReason !== "error") return;
				const failing = (await api.snapshot(SignInTrouble, ctx))?.providers[message.provider];
				if (failing === undefined) return;
				const details: SignInOutage = { provider: message.provider, since: failing.since };
				message.diagnostics = [
					...(message.diagnostics ?? []),
					{ type: SIGN_IN_FAILING, timestamp: message.timestamp, details },
				];
			},
		}),
	],
});

/** Whether `message` failed while its provider's sign-in was failing to renew, as recorded when it failed. */
export const signInFailed = (message: AssistantMessage): boolean =>
	message.diagnostics?.some((diagnostic) => diagnostic.type === SIGN_IN_FAILING) === true;

/** Which outage `message` failed in, as recorded when it failed; undefined when it failed otherwise. */
export function signInOutage(message: AssistantMessage): SignInOutage | undefined {
	const details = message.diagnostics?.find((diagnostic) => diagnostic.type === SIGN_IN_FAILING)?.details;
	return typeof details?.provider === "string" && typeof details.since === "number"
		? { provider: details.provider, since: details.since }
		: undefined;
}

/**
 * A failed answer as banda says it: what was recorded beside it as it failed (no credential, a sign-in failing to renew,
 * a request that never reached the provider), else what its provider said.
 */
export function answerFailure(message: AssistantMessage): Failure {
	if (!hadNoCredential(message) && signInFailed(message)) return { failed: MODEL_WORDS.signIn, fix: "signIn" };
	if (!hadNoCredential(message) && reachedOf(message) === false) return { failed: MODEL_WORDS.unreachable };
	return modelFailure(message.errorMessage, !hadNoCredential(message));
}
export const answerWords = (message: AssistantMessage): string => failureWords(answerFailure(message));

/**
 * What a provider said, as banda says it, when nothing recorded with the failure says more (`answerFailure`; a request
 * that never reached the provider is told from the request, never from these words): a provider with no key or sign-in
 * when it failed (`credentialed`, recorded then) as that; an expired sign-in, a refused key and a lost connection as providers word them; busy when pi-ai finds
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

/** How many entries from a run's input on are read, a page at a time, for the answer it failed on. */
const RUN_SCAN = 5000;

/**
 * The answer an input's run failed on, when it settled unanswered with `model_error`: pi-durable stores that answer
 * and settles the run's inputs in one commit, the answer's own `errorMessage` its settlement's `detail` (1.4.0 as
 * 1.8.0), so it is the first errored answer from the input on that carries it, however long the run went and whatever
 * ran after it. Undefined when none does: a compaction that failed stores no answer.
 */
async function settledAnswer(
	tx: Tx,
	conversationId: ConversationId,
	settled: SubmissionRecord,
): Promise<AssistantMessage | undefined> {
	if (settled.status !== "unanswered" || settled.reason !== "model_error") return undefined;
	if (settled.entry === undefined || typeof settled.detail !== "string") return undefined;
	let cursor: Parameters<Tx["scanEntries"]>[2];
	let read = 0;
	do {
		const page = await tx.scanEntries({ conversationId, order: "ascending", minEntryId: settled.entry }, 100, cursor);
		for (const entry of page.items) {
			const message = entry.model?.[0];
			if (message?.role === "assistant" && message.stopReason === "error" && message.errorMessage === settled.detail)
				return message;
		}
		read += page.items.length;
		cursor = page.next;
	} while (cursor !== undefined && read < RUN_SCAN);
	return undefined;
}

/**
 * How an input of conversation `chat` failed, from what the store keeps of it and nothing a task said: how its
 * submission settled (pi-durable's typed reason and its detail) with the answer it failed on (`settledAnswer`), or the
 * answer it settled on, cut off. Undefined when the store does not say: no submission, or one answered on an answer
 * that was not cut off (pi-durable settles an answer that errored unanswered).
 */
export async function settledFailure(
	tx: Tx,
	chat: number,
	settled: SubmissionRecord | undefined,
): Promise<Failure | undefined> {
	if (settled?.status === "unanswered") {
		const answer = await settledAnswer(tx, chat as ConversationId, settled);
		return runFailure(settled.reason, {
			...(typeof settled.detail === "string" ? { detail: settled.detail } : {}),
			...(answer === undefined ? {} : { answer }),
		});
	}
	if (settled?.status !== "done" || settled.type !== "input") return undefined;
	const answer = (await tx.entry(settled.answer))?.model?.[0];
	return answer?.role === "assistant" && cutOff(answer) ? { failed: CUT_OFF } : undefined;
}

/** How the input submitted under `request` in conversation `chat` failed (`settledFailure`). */
export const submittedFailure = async (tx: Tx, chat: number, request: string): Promise<Failure | undefined> =>
	settledFailure(tx, chat, await tx.submissionByRequest(chat as ConversationId, request));

/** `words` as a sentence of its own: its first letter capital. */
export const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/**
 * `models`, whose every failed request `told` hears, as the provider said it: an error response, a stream or a call
 * that threw, and a credential that failed before any provider was asked (`Models.stream` resolves auth first). `used`
 * is the key the request carried itself (a key being checked, saved nowhere yet), for whoever tells it to scrub.
 * Nothing it hands on changes.
 */
export function heard(
	models: MutableModels,
	told: (provider: string, said: string, used: readonly string[]) => void,
): MutableModels {
	const keyIn = (options: unknown): readonly string[] => {
		const key = (options as { apiKey?: unknown } | undefined)?.apiKey;
		return typeof key === "string" && key !== "" ? [key] : [];
	};
	const failed = (provider: string, used: readonly string[]) => (message: AssistantMessage) => {
		if (message.stopReason === "error") told(provider, message.errorMessage ?? "", used);
	};
	const threw = (provider: string, used: readonly string[]) => (error: unknown) => {
		told(provider, error instanceof Error ? error.message : String(error), used);
		throw error;
	};
	return new Proxy(models, {
		get(target, key) {
			const value = Reflect.get(target, key, target);
			if (typeof value !== "function") return value;
			if (key === "stream" || key === "streamSimple" || key === "streamDeferred")
				return (model: { provider: string }, ...rest: unknown[]) => {
					const used = keyIn(rest[1]);
					let stream: AssistantMessageEventStream;
					try {
						stream = value.call(target, model, ...rest);
					} catch (error) {
						return threw(model.provider, used)(error);
					}
					void stream.result().then(failed(model.provider, used), () => {});
					return stream;
				};
			if (key === "complete" || key === "completeSimple" || key === "fetchDeferred")
				return (model: { provider: string }, ...rest: unknown[]) => {
					const used = keyIn(rest[1]);
					return (value.call(target, model, ...rest) as Promise<AssistantMessage>).then(
						(message) => {
							failed(model.provider, used)(message);
							return message;
						},
						threw(model.provider, used),
					);
				};
			return value.bind(target);
		},
	});
}
