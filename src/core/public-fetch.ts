/**
 * A fetch that reaches only the public internet, for the daemon's own reads of the web (DESIGN.md "The box", Network: a
 * read that is more than a GET runs in the daemon; "Connections": probing a server the companion named): https only,
 * to an address that is no loopback, private, link-local, shared or multicast one, checked on the address it connects
 * to (so a name that resolves elsewhere once checked cannot slip through), never sending a credential, reading at most
 * a bounded answer in bounded time. A redirect is followed only when asked to, only within the origin that answered,
 * and each hop is checked as the first was. What the daemon asks can only ever be asked what anyone on the internet
 * could ask it.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import type { IncomingMessage } from "node:http";
import { Agent, request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";

/** What one answer may weigh, and how long one request may take, all of it, unless the caller bounds it otherwise. */
export const DEFAULT_MAX_BYTES = 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 10_000;
/** Redirects followed, at most, when the caller asks for them. */
export const MAX_REDIRECTS = 5;

const blocked = new BlockList();
for (const [net, prefix] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 4],
	["240.0.0.0", 4],
] as const)
	blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
	["::", 96],
	["100::", 64],
	["2001::", 32],
	["2001:db8::", 32],
	["2002::", 16],
	["64:ff9b::", 96],
	["64:ff9b:1::", 48],
	["fc00::", 7],
	["fe80::", 10],
	["fec0::", 10],
	["ff00::", 8],
] as const)
	blocked.addSubnet(net, prefix, "ipv6");

/** Whether `address` is one the public internet would answer on. */
export function publicAddress(address: string): boolean {
	const family = isIP(address);
	if (family === 0) return false;
	if (family === 6) {
		// an IPv4 address written as IPv6 is judged as the IPv4 one it is
		// an IPv4 address written as IPv6 (mapped, compatible, translated, 6to4) is never public by itself here: those
		// ranges are blocked whole, as is :: /96, so nothing reaches a private IPv4 address through them
		const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
		if (mapped !== undefined) return publicAddress(mapped);
		return !blocked.check(address, "ipv6");
	}
	return !blocked.check(address, "ipv4");
}

/** What the request goes over and how an address is judged: the real wire, or a test's. */
export type Wire = {
	readonly lookup: typeof dnsLookup;
	readonly request: typeof httpsRequest;
	readonly agent: () => Agent;
	/** The one scheme, and whether a port spelled in the address is its own. */
	readonly protocol: string;
	readonly allowsPort: (port: string) => boolean;
	readonly isPublic: (address: string) => boolean;
};

const WIRE: Wire = {
	lookup: dnsLookup,
	request: httpsRequest,
	// its own agent: no pooled socket shared, no proxy from the environment between it and what it checked
	agent: () => new Agent({ keepAlive: false }),
	protocol: "https:",
	allowsPort: (port) => port === "" || port === "443",
	isPublic: publicAddress,
};

/** The resolver the connection uses: every address it would connect to must be public, or it does not connect. */
function publicLookup(wire: Wire): typeof dnsLookup {
	return ((
		hostname: string,
		options: { all?: boolean },
		callback: (error: Error | null, address: string | LookupAddress[], family?: number) => void,
	): void => {
		wire.lookup(hostname, { all: true }, (error, addresses) => {
			if (error) return callback(error, "");
			const found = addresses as LookupAddress[];
			if (found.length === 0 || !found.every((each) => wire.isPublic(each.address)))
				return callback(new Error(`${hostname} is not on the public internet`), "");
			if (options.all === true) return callback(null, found);
			const first = found[0] as LookupAddress;
			return callback(null, first.address, first.family);
		});
	}) as typeof dnsLookup;
}

/** The address as an IP, when it is one, else undefined. */
const literal = (hostname: string) => {
	const bare = hostname.replace(/^\[|\]$/g, "");
	return isIP(bare) === 0 ? undefined : bare;
};

export type PublicFetchInit = {
	/** GET unless said; POST and HEAD are the others. */
	readonly method?: "GET" | "HEAD" | "POST";
	readonly headers?: Readonly<Record<string, string>>;
	/** Text, or a form (`application/x-www-form-urlencoded`, unless a content type is given). */
	readonly body?: string | URLSearchParams;
	readonly signal?: AbortSignal;
	/** The most of an answer read; past it the answer fails. */
	readonly maxBytes?: number;
	/** How long the whole of one request may take, each hop of its own. */
	readonly timeoutMs?: number;
	/** How many redirects to follow, within the same origin; none by default: a redirect is answered as it is. */
	readonly redirects?: number;
};

export type PublicFetch = (url: string, init?: PublicFetchInit) => Promise<Response>;

/** Why `url` is not an address the daemon asks, or undefined when it is. */
function refused(url: URL, wire: Wire): string | undefined {
	if (url.protocol !== wire.protocol) return `${url.host} is not ${wire.protocol.replace(":", "")}`;
	if (url.username !== "" || url.password !== "") return `${url.host}: the address carries a sign-in, and none is sent`;
	if (!wire.allowsPort(url.port)) return `${url.host}: a read reaches port 443 only`;
	const ip = literal(url.hostname);
	if (ip !== undefined && !wire.isPublic(ip)) return `${url.host} is not on the public internet`;
	return undefined;
}

/** One request to `url`, answered as it is: no redirect followed here. */
function once(
	url: URL,
	init: PublicFetchInit,
	body: string | undefined,
	headers: Headers,
	wire: Wire,
): Promise<Response> {
	const maxBytes = init.maxBytes ?? DEFAULT_MAX_BYTES;
	const timeoutMs = init.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const method = init.method ?? "GET";
	return new Promise<Response>((resolve, reject) => {
		// the bound on the whole of the request, headers and body, is this timer's own: when it ends the request it says
		// so in its own words, where an abort signal's would only say "aborted"
		const late = new Error(`${url.host} did not answer in time`);
		let answering: IncomingMessage | undefined;
		const timer = setTimeout(() => {
			answering?.destroy(late);
			sent.destroy(late);
		}, timeoutMs);
		const sent = wire.request(
			url,
			{
				method,
				headers: Object.fromEntries(headers.entries()),
				lookup: publicLookup(wire) as never,
				agent: wire.agent(),
				...(init.signal === undefined ? {} : { signal: init.signal }),
			},
			(answer) => {
				answering = answer;
				answer.once("close", () => clearTimeout(timer));
				let size = 0;
				const bounded = answer.on("data", (chunk: Buffer) => {
					size += chunk.length;
					if (size > maxBytes) answer.destroy(new Error(`${url.host}'s answer is too large`));
				});
				const status = answer.statusCode ?? 502;
				const out = new Headers();
				for (const [key, value] of Object.entries(answer.headers))
					if (value !== undefined) out.set(key, Array.isArray(value) ? value.join(", ") : value);
				const bodiless = status === 204 || status === 304 || method === "HEAD";
				// nothing reads a body that is not given back: let it drain, so the connection ends
				if (bodiless) answer.resume();
				resolve(
					new Response(bodiless ? null : (Readable.toWeb(bounded) as ReadableStream<Uint8Array>), {
						status: status < 200 || status > 599 ? 502 : status,
						headers: out,
					}),
				);
			},
		);
		sent.on("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
		sent.end(body);
	});
}

/**
 * A `publicFetch` over `wire`: the real one below, or a test's over a local server. The rules are the same whatever
 * the wire: scheme and port, no sign-in in the address, every address judged before it is connected to, no credential
 * sent, a bounded answer, redirects only as asked and never to another origin.
 */
export function publicFetcher(wire: Partial<Wire> = {}): PublicFetch {
	const over: Wire = { ...WIRE, ...wire };
	return async (input, init = {}) => {
		let url: URL;
		try {
			url = new URL(input);
		} catch {
			throw new Error("not an address");
		}
		const why = refused(url, over);
		if (why !== undefined) throw new Error(why);
		const headers = new Headers(init.headers);
		// a read carries nothing of the owner's
		headers.delete("authorization");
		headers.delete("cookie");
		let method = init.method ?? "GET";
		let body: string | undefined;
		if (init.body instanceof URLSearchParams) {
			body = init.body.toString();
			if (!headers.has("content-type")) headers.set("content-type", "application/x-www-form-urlencoded");
		} else body = init.body;
		if (body !== undefined && method !== "POST") throw new Error("only a POST carries a body");
		const origin = url.origin;
		for (let hop = 0; ; hop += 1) {
			const answer = await once(url, { ...init, method }, body, headers, over);
			const location = answer.headers.get("location");
			if (location === null || ![301, 302, 303, 307, 308].includes(answer.status) || (init.redirects ?? 0) <= hop)
				return answer;
			await answer.body?.cancel().catch(() => undefined);
			let next: URL;
			try {
				next = new URL(location, url);
			} catch {
				throw new Error(`${url.host} redirected to something that is not an address`);
			}
			if (next.origin !== origin)
				throw new Error(`${url.host} redirected to another origin, ${next.host}: not followed`);
			if (hop + 1 > MAX_REDIRECTS) throw new Error(`${url.host} redirected more than ${MAX_REDIRECTS} times`);
			const again = refused(next, over);
			if (again !== undefined) throw new Error(again);
			// a 303, and a 301 or 302 answering a POST, ask for the next as a GET; 307 and 308 keep what was sent
			if (answer.status === 303 || ((answer.status === 301 || answer.status === 302) && method === "POST")) {
				method = "GET";
				body = undefined;
				headers.delete("content-type");
			}
			url = next;
		}
	};
}

/** The daemon's fetch of the public web: https to public addresses, no credential, a bounded answer, as above. */
export const publicFetch: PublicFetch = publicFetcher();
