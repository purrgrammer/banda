/**
 * A fake Brave Search API on loopback, for tests and the manual run: it takes one key, answers a search with results
 * shaped as Brave's are (highlight tags, HTML references and a result that is no web address among them), keeps every
 * request it got, and refuses as Brave does when told to. `fetch` is how a daemon reaches it: Brave's own address
 * sent here instead, every other address refused, so nothing of a test reaches the network.
 */
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { BRAVE_HOST } from "../../src/core/brave-rest.ts";

export type FakeBrave = Awaited<ReturnType<typeof startFakeBrave>>;

/**
 * How the fake answers the next searches, in place of results: a status, Brave's error code, a `Retry-After`; or, with
 * `body`, that answer as it is (a CDN's page, someone else's JSON) in place of Brave's error answer.
 */
export type BraveRefusal = {
	readonly status: number;
	readonly code?: string;
	readonly retryAfter?: string;
	readonly body?: { readonly type: string; readonly text: string };
};

export async function startFakeBrave({ key: first }: { key: string }) {
	let key = first;
	const requests: { path: string; query: Record<string, string>; headers: IncomingHttpHeaders }[] = [];
	let refusal: BraveRefusal | undefined;
	const server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://fake");
		const query = Object.fromEntries(url.searchParams.entries());
		requests.push({ path: url.pathname, query, headers: req.headers });
		const refuse = (status: number, code: string, more: Record<string, string> = {}) => {
			res.writeHead(status, { "content-type": "application/json", ...more });
			// as Brave does, the refusal says what it was sent: nothing of it may reach a model
			res.end(
				JSON.stringify({
					type: "ErrorResponse",
					error: { status, code, detail: `refused ${String(req.headers["x-subscription-token"])}` },
				}),
			);
		};
		if (url.pathname !== "/res/v1/web/search") return refuse(404, "NOT_FOUND");
		if (req.headers["x-subscription-token"] !== key) return refuse(422, "SUBSCRIPTION_TOKEN_INVALID");
		if (refusal?.body !== undefined) {
			res.writeHead(refusal.status, { "content-type": refusal.body.type });
			return res.end(refusal.body.text);
		}
		if (refusal !== undefined)
			return refuse(
				refusal.status,
				refusal.code ?? "REFUSED",
				refusal.retryAfter === undefined ? {} : { "retry-after": refusal.retryAfter },
			);
		const count = Number(query.count ?? "20");
		const q = query.q ?? "";
		const results = [
			{
				title: `<strong>${q}</strong> &amp; friends`,
				url: "https://brave.example/one",
				description: "The <strong>first</strong> result,\n  on two lines.",
			},
			{ title: "Not a page", url: "javascript:alert(1)", description: "No web address." },
			{ title: "Second", url: "https://brave.example/two", description: "The second result." },
			{ title: "Third", url: "https://brave.example/three", description: "" },
		];
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ type: "search", query: { original: q }, web: { results: results.slice(0, count + 1) } }));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	const fetchVia: typeof fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.hostname !== BRAVE_HOST) throw new Error(`the fake Brave reaches nothing but Brave: ${url.hostname}`);
		return fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, init);
	};
	return {
		port,
		requests,
		/** Reach it as the daemon reaches Brave. */
		fetch: fetchVia,
		/** Take `next` from now on, and no other: the owner made a new key at Brave. */
		accept: (next: string) => {
			key = next;
		},
		/** Refuse the searches from now on, or answer them again. */
		refuse: (how: BraveRefusal | undefined) => {
			refusal = how;
		},
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}
