/**
 * A provider's key checked before it is kept (`./key-check.ts`): one GET that the provider's documentation says needs
 * the key and lists models (or describes the key), never one that runs a model, so a check costs nothing. pi-ai offers
 * no such request of its own, so banda keeps, for each provider whose documentation names one, the route and the way
 * the key is sent; the address is the provider's own as pi-ai has it, never written here, so a provider pointed
 * elsewhere (a test's) is asked there. A provider with no such route is not checked, and is said to be unchecked.
 *
 * Only the request itself decides: a 2xx is accepted, a 401 or 403 is refused, and anything else (no answer in time,
 * no network, an outage, a limit, a redirect) keeps the key unchecked. The provider's words are never read, so neither
 * they nor the key reach an answer or a log.
 */
import { KEY_CHECK_MS, type KeyCheck } from "./key-check.ts";

/** How a provider takes its key on the route that checks it. */
type Sent = "bearer" | "anthropic" | "google";

/** A provider's route that needs its key and runs no model: a path under its address, and how the key goes. */
export type KeyRoute = { readonly path: string; readonly sent: Sent };

const bearer = (path: string): KeyRoute => ({ path, sent: "bearer" });

/**
 * The providers banda checks a key of, by pi-ai's id: each route as the provider's own documentation gives it, under
 * the address pi-ai has for it. Where a provider's list of models answers without a key (OpenRouter's, Vercel's), the
 * route is the one its documentation says describes the key or the account instead. A provider whose documentation
 * names no such route (Z.ai, Hugging Face's router, NVIDIA, Together, Fireworks without an account id, Meta) is not
 * here, and its key is kept unchecked rather than checked by a guess.
 */
export const KEY_ROUTES: { readonly [provider: string]: KeyRoute } = {
	anthropic: { path: "/v1/models", sent: "anthropic" },
	openai: bearer("/models"),
	google: { path: "/models", sent: "google" },
	openrouter: bearer("/key"),
	xai: bearer("/api-key"),
	mistral: bearer("/v1/models"),
	deepseek: bearer("/models"),
	groq: bearer("/models"),
	cerebras: bearer("/models"),
	moonshotai: bearer("/models"),
	minimax: { path: "/v1/models", sent: "anthropic" },
	"vercel-ai-gateway": bearer("/v1/credits"),
};

function headersOf(sent: Sent, key: string): Record<string, string> {
	if (sent === "anthropic") return { "x-api-key": key, "anthropic-version": "2023-06-01" };
	if (sent === "google") return { "x-goog-api-key": key };
	return { authorization: `Bearer ${key}` };
}

/**
 * Check `key` at `baseUrl` (the provider's address) on `route`, within `timeoutMs`. Never throws: whatever goes wrong
 * is a check that could not be made. A redirect is not followed, so the key goes nowhere but the provider's address.
 */
export async function checkKey(
	baseUrl: string | undefined,
	route: KeyRoute | undefined,
	key: string,
	options: { readonly timeoutMs?: number; readonly fetch?: typeof globalThis.fetch } = {},
): Promise<KeyCheck> {
	if (route === undefined || baseUrl === undefined || !/^https?:\/\//.test(baseUrl))
		return { result: "unchecked", why: "no-check" };
	const deadline = AbortSignal.timeout(options.timeoutMs ?? KEY_CHECK_MS);
	let response: Response;
	try {
		response = await (options.fetch ?? globalThis.fetch)(`${baseUrl.replace(/\/+$/, "")}${route.path}`, {
			method: "GET",
			headers: { accept: "application/json", ...headersOf(route.sent, key) },
			redirect: "manual",
			signal: deadline,
		});
	} catch {
		return { result: "unchecked", why: deadline.aborted ? "timeout" : "offline" };
	}
	// only the status is read: the body is let go, unread
	await response.body?.cancel().catch(() => {});
	const status = response.status;
	if (status >= 200 && status < 300) return { result: "accepted" };
	if (status === 401 || status === 403) return { result: "rejected", status };
	return { result: "unchecked", why: "answer", status };
}
