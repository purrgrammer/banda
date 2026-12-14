/**
 * Whether a request reached its model provider, read from the request itself (DESIGN.md "Copy"), never from what an
 * error says: pi-ai words a network gone as an SDK does ("Connection error."), as it words a server that is busy. A
 * request reached the provider when an HTTP response came back; one that ended without any (a refused connection, a
 * name that did not resolve, no answer before its timeout) or on a proxy's 407 never reached it. The key check
 * (`keyCheckOf`) and every chat's failed answer (`reachedOf`) read it the same way.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import {
	type AssistantMessage,
	type AssistantMessageEventStream,
	createAssistantMessageEventStream,
	type MutableModels,
	type SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { observingFetch } from "./custom-provider.ts";
import type { Observed } from "./custom-providers.ts";

/**
 * Whether the provider was reached, by the last request of `seen` (`observingFetch`): it answered with any status but
 * a proxy's 407. Undefined when no request was seen: a transport that does not go through `fetch` (a WebSocket, an
 * SDK with its own client) says nothing, and nothing is guessed for it.
 */
export function reached(seen: readonly Observed[]): boolean | undefined {
	const last = seen.at(-1);
	if (last === undefined) return undefined;
	return last.status !== undefined && last.status !== 407;
}

/** The diagnostic a failed answer carries when it was recorded whether its request reached the provider. */
export const REACH = "banda.reach";

/** Whether `message`'s request reached its provider, as recorded as it failed; undefined when nothing was. */
export function reachedOf(message: AssistantMessage): boolean | undefined {
	const details = message.diagnostics?.find((diagnostic) => diagnostic.type === REACH)?.details;
	return typeof details?.reached === "boolean" ? details.reached : undefined;
}

/** The requests of the model request running now, as `observeReach` entered it; none outside one. */
const requests = new AsyncLocalStorage<Observed[]>();

/** `base` (`globalThis.fetch` as it is when called, when none), observed into the running model request's `seen`. */
function observingIn(base: typeof fetch | undefined): typeof fetch {
	return (input, init) => {
		const seen = requests.getStore();
		const given = base ?? globalThis.fetch;
		return seen === undefined ? given(input, init) : observingFetch(seen, given)(input, init);
	};
}

const BY_DEFAULT = observingIn(undefined);
const observers = new WeakMap<typeof fetch, typeof fetch>();

/**
 * One observing fetch per fetch a caller gave, the same function every request: a client pi-ai keeps while its fetch
 * stays the same (Anthropic's workload identity, which exchanges its token once per client) is kept. What each request
 * saw is its own, carried by the async context its call entered, never shared with a request running beside it.
 */
function stableObserving(given: typeof fetch | undefined): typeof fetch {
	if (given === undefined) return BY_DEFAULT;
	let observing = observers.get(given);
	if (observing === undefined) {
		observing = observingIn(given);
		observers.set(given, observing);
	}
	return observing;
}

/**
 * `models`, whose every streamed request goes through `observingFetch` (inside a fetch the caller gave), and whose
 * every failed answer carries, as it ends and before pi-durable stores it, whether that request reached the provider
 * (`REACH`): a fact of that moment, kept with the answer, so every exit reads it from the store. Nothing else changes.
 */
export function observeReach(models: MutableModels): MutableModels {
	return new Proxy(models, {
		get(target, key) {
			const value = Reflect.get(target, key, target);
			if ((key !== "stream" && key !== "streamSimple") || typeof value !== "function") return value;
			return (model: unknown, context: unknown, options?: SimpleStreamOptions, ...rest: unknown[]) => {
				const seen: Observed[] = [];
				const inner: AssistantMessageEventStream = requests.run(seen, () =>
					value.call(target, model, context, { ...options, fetch: stableObserving(options?.fetch) }, ...rest),
				);
				return stamping(inner, seen);
			};
		},
	});
}

/** `message` with whether its request reached the provider, when a request was seen. */
function stamped(message: AssistantMessage, seen: readonly Observed[]): AssistantMessage {
	const answered = reached(seen);
	if (answered === undefined) return message;
	const kept = (message.diagnostics ?? []).filter((diagnostic) => diagnostic.type !== REACH);
	return { ...message, diagnostics: [...kept, { type: REACH, timestamp: Date.now(), details: { reached: answered } }] };
}

function stamping(inner: AssistantMessageEventStream, seen: readonly Observed[]): AssistantMessageEventStream {
	const outer = createAssistantMessageEventStream();
	void (async () => {
		try {
			for await (const event of inner)
				outer.push(event.type === "error" ? { ...event, error: stamped(event.error, seen) } : event);
		} finally {
			// a stream never throws by contract; ending ours either way keeps a broken one from hanging the request
			outer.end();
		}
	})();
	return outer;
}
