/**
 * A check (DESIGN.md "Every provider pi-ai supports is offered"): one short request to a model, never retried, for at
 * most `CHECK_MS`. The owner's server is checked when they ask; a key for one of pi-ai's providers as it is saved, with
 * the key in the request itself, so a key its provider refuses is never stored.
 */
import type { Api, AssistantMessage, Model, MutableModels } from "@earendil-works/pi-ai";
import { observingFetch } from "./custom-provider.ts";
import type { Observed } from "./custom-providers.ts";
import type { KeyCheck } from "./key-check-words.ts";
import { modelFailure } from "./model-failure.ts";
import { MODEL_WORDS } from "./model-words.ts";
import { presetOf } from "./tiers.ts";

/** How long a check waits for an answer. */
export const CHECK_MS = 30_000;

/** A check that got no answer in `ms`, in the words every check says it: whole seconds, else milliseconds. */
export const noAnswerIn = (ms: number): string => `no answer in ${ms % 1000 === 0 ? `${ms / 1000} s` : `${ms} ms`}`;

/**
 * The model a check of account `id` asks: its preset's Quick model, else the cheapest by pi-ai's own prices (input and
 * output per token, added; the first of equal price), never a large model the owner pays for by chance of a list's
 * order. A price of 0 is pi-ai not knowing it, so only models with a price are weighed; with none, the first.
 */
export function checkModelOf(
	models: Pick<MutableModels, "getModel" | "getModels">,
	id: string,
): Model<Api> | undefined {
	const quick = presetOf(id)?.models.quick;
	const preset = quick === undefined ? undefined : models.getModel(id, quick);
	if (preset !== undefined) return preset;
	const price = (model: Model<Api>) => model.cost.input + model.cost.output;
	const listed = models.getModels(id);
	return (
		listed
			.filter((model) => price(model) > 0)
			.reduce<Model<Api> | undefined>(
				(cheapest, model) => (cheapest === undefined || price(model) < price(cheapest) ? model : cheapest),
				undefined,
			) ?? listed[0]
	);
}

/** What one check showed: the answer, every request it made as it went (`observingFetch`), and whether time ran out. */
export type Asked = {
	readonly answer: AssistantMessage;
	readonly seen: readonly Observed[];
	readonly timedOut: boolean;
	readonly started: number;
};

/**
 * Ask `model` one short question: at most 64 tokens back, never retried, `CHECK_MS` at most. `apiKey` is a key being
 * given, sent in this request alone; `fetch` how the request goes (a test's fake provider). A call that throws, rather
 * than answering with an error, throws.
 */
export async function askOnce(
	models: Pick<MutableModels, "completeSimple">,
	model: Model<Api>,
	options: { readonly apiKey?: string; readonly fetch?: typeof fetch; readonly ms?: number } = {},
): Promise<Asked> {
	const started = Date.now();
	const seen: Observed[] = [];
	const ms = options.ms ?? CHECK_MS;
	const deadline = AbortSignal.timeout(ms);
	// a request that ignores its signal still ends at the deadline, as an answer that never came, so whatever waits on
	// the check never waits forever and every caller reads it as timed out
	const gaveUp: AssistantMessage = {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "aborted",
		errorMessage: noAnswerIn(ms),
		timestamp: started,
	};
	let stop = () => {};
	const late = new Promise<AssistantMessage>((resolve) => {
		const give = () => resolve(gaveUp);
		deadline.addEventListener("abort", give, { once: true });
		stop = () => deadline.removeEventListener("abort", give);
	});
	const asking = models.completeSimple(
		model,
		{
			systemPrompt: "Answer with the one word OK.",
			messages: [{ role: "user", content: "Are you there?", timestamp: started }],
		},
		{
			maxTokens: Math.min(64, model.maxTokens),
			// one request, as the owner was told: never retried
			maxRetries: 0,
			signal: deadline,
			fetch: observingFetch(seen, options.fetch),
			...(options.apiKey === undefined ? {} : { apiKey: options.apiKey }),
		},
	);
	// a request that settles after the deadline gave up on it is nobody's to hear
	void asking.catch(() => undefined);
	const answer = await Promise.race([asking, late]).finally(stop);
	return { answer, seen, timedOut: deadline.aborted, started };
}

/**
 * How a key's check ended. First by what HTTP itself says of the one request (`seen`): no response, or none in time,
 * reached nobody; a 401 is the credentials refused; a 407 is a proxy refusing banda, so the provider never saw the key.
 * The rest is read by the one classification banda reads every model failure by (`modelFailure`): a key the provider
 * refused; a provider busy or a connection lost, which judged no key, as not reached ("Connection error." is said of a
 * network gone as of a server busy). Only what else the provider answered took the key and refused the request.
 */
export function keyCheckOf({ answer, seen, timedOut }: Asked): KeyCheck {
	if (answer.stopReason !== "error" && answer.stopReason !== "aborted") return "answered";
	const status = [...seen].reverse().find((request) => request.status !== undefined)?.status;
	if (timedOut || status === undefined || status === 407) return "unreachable";
	if (status === 401) return "refused";
	const { failed, fix } = modelFailure(answer.errorMessage);
	if (fix === "key") return "refused";
	if (failed === MODEL_WORDS.busy || failed === MODEL_WORDS.dropped) return "unreachable";
	return "declined";
}
