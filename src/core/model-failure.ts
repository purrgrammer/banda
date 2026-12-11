/**
 * A model's failure in banda's words (DESIGN.md "Copy"): what a provider said is the log's, never the owner's. Every
 * provider's stream passes through `failInWords`, so the error a response carries is banda's sentence before
 * pi-durable stores it: a turn's result, a group's notice, the chat's history and a routine's run all read the same
 * words, and the provider's own text, scrubbed, is a log line.
 */
import type {
	AssistantMessageEvent,
	AssistantMessageEventStream,
	MutableModels,
	Provider,
} from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { inWords, modelWords } from "./model-words.ts";

/**
 * Every provider's failures in banda's words, in place: those registered now and those set later (an account, a custom
 * provider). `told` hears what the provider said, once per failure, for the log.
 */
export function failInWords(models: MutableModels, told: (provider: string, said: string) => void): MutableModels {
	for (const provider of models.getProviders()) models.setProvider(worded(provider, told));
	const set = models.setProvider.bind(models);
	models.setProvider = (provider: Provider) => set(worded(provider, told));
	return models;
}

function worded(provider: Provider, told: (provider: string, said: string) => void): Provider {
	return new Proxy(provider, {
		get(target, key, receiver) {
			const value = Reflect.get(target, key, receiver);
			if ((key !== "stream" && key !== "streamSimple") || typeof value !== "function") return value;
			return (...args: unknown[]) =>
				reworded(value.apply(target, args) as AssistantMessageEventStream, (said) => told(target.id, said));
		},
	});
}

function reworded(inner: AssistantMessageEventStream, told: (said: string) => void): AssistantMessageEventStream {
	const outer = createAssistantMessageEventStream();
	void (async () => {
		try {
			for await (const event of inner) outer.push(rewordedEvent(event, told));
		} finally {
			outer.end();
		}
	})();
	return outer;
}

function rewordedEvent(event: AssistantMessageEvent, told: (said: string) => void): AssistantMessageEvent {
	if (event.type !== "error") return event;
	const said = event.error.errorMessage ?? "";
	if (inWords(said)) return event;
	told(said);
	const kept = { type: SAID_DIAGNOSTIC, timestamp: Date.now(), details: { said } };
	return {
		...event,
		error: { ...event.error, errorMessage: modelWords(said), diagnostics: [...(event.error.diagnostics ?? []), kept] },
	};
}

/**
 * What the provider said of a failed response, kept beside banda's words: only a check of the owner's own server
 * shows it, redacted, in its details; everything else reads `errorMessage`.
 */
export const SAID_DIAGNOSTIC = "banda.provider-said";

/** What the provider said of `message`'s failure, when the stream kept it. */
export function providerSaid(message: { readonly diagnostics?: readonly { type: string; details?: unknown }[] }) {
	const details = message.diagnostics?.find((each) => each.type === SAID_DIAGNOSTIC)?.details;
	const said = (details as { said?: unknown } | undefined)?.said;
	return typeof said === "string" ? said : undefined;
}
