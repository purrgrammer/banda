/**
 * The daemon's fetch of the public web (DESIGN.md "The box", Network: a read that is more than a GET runs in the daemon
 * under the box's rules). Over a test wire to a local server: a GET and a POST form arrive as sent and without the
 * owner's headers; an answer is bounded in bytes and in time; a redirect is answered as it is unless asked for, then
 * followed within its origin only, each hop judged as the first; a name resolving anywhere private never connects.
 * Over the real wire: https on 443 to a public address, nothing else.
 */
import { Agent, createServer, type IncomingMessage, request, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	MAX_REDIRECTS,
	type PublicFetch,
	publicAddress,
	publicFetch,
	publicFetcher,
	type Wire,
} from "../src/core/public-fetch.ts";

type Seen = { method: string; url: string; headers: IncomingMessage["headers"]; body: string };

let server: Server;
let port: number;
let other: Server;
let otherPort: number;
const seen: Seen[] = [];

/** The local server's routes, by path. */
const routes: Record<string, (req: IncomingMessage, res: ServerResponse, body: string) => void> = {
	"/page": (_req, res) => {
		res.writeHead(200, { "content-type": "text/plain" });
		res.end("the page");
	},
	"/echo": (req, res, body) => {
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ method: req.method, type: req.headers["content-type"] ?? null, body }));
	},
	"/big": (_req, res) => {
		res.writeHead(200, { "content-type": "text/plain" });
		res.end("x".repeat(64 * 1024));
	},
	"/slow": () => {
		// never answers
	},
	"/drip": (_req, res) => {
		res.writeHead(200, { "content-type": "text/plain" });
		const timer = setInterval(() => res.write("x"), 50);
		res.on("close", () => clearInterval(timer));
	},
	"/moved": (_req, res) => {
		res.writeHead(302, { location: "/page" });
		res.end();
	},
	"/posted": (_req, res) => {
		res.writeHead(303, { location: "/echo" });
		res.end();
	},
	"/kept": (_req, res) => {
		res.writeHead(307, { location: "/echo" });
		res.end();
	},
	"/elsewhere": (_req, res) => {
		res.writeHead(302, { location: `http://127.0.0.1:${otherPort}/page` });
		res.end();
	},
	"/inward": (_req, res) => {
		res.writeHead(302, { location: "http://10.0.0.1/" });
		res.end();
	},
	"/named": (_req, res) => {
		res.writeHead(302, { location: "http://private.test/" });
		res.end();
	},
	"/signed": (_req, res) => {
		res.writeHead(302, { location: `http://user:pw@public.test:${port}/page` });
		res.end();
	},
	"/loop": (_req, res) => {
		res.writeHead(302, { location: "/loop" });
		res.end();
	},
	"/broken": (_req, res) => {
		res.writeHead(302, { location: "http://" });
		res.end();
	},
};

beforeAll(async () => {
	server = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => {
			body += chunk;
		});
		req.on("end", () => {
			seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
			const route = routes[(req.url ?? "").split("?")[0] ?? ""];
			if (route === undefined) {
				res.writeHead(404);
				res.end();
			} else route(req, res, body);
		});
	});
	other = createServer((_req, res) => {
		res.writeHead(200);
		res.end("other");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
	port = (server.address() as AddressInfo).port;
	otherPort = (other.address() as AddressInfo).port;
});
afterAll(async () => {
	await new Promise((resolve) => server.close(resolve));
	await new Promise((resolve) => other.close(resolve));
});

/** Names as a test's resolver answers them: the local server stands for a public host; `private.test` is inward. */
const NAMES: Record<string, string[]> = {
	"public.test": ["127.0.0.1"],
	"private.test": ["10.0.0.1"],
	"mixed.test": ["127.0.0.1", "192.168.0.7"],
	"nowhere.test": [],
};

/** The test wire: plain http to the local server, the port free, and the loopback it listens on judged public. */
const wire: Partial<Wire> = {
	protocol: "http:",
	allowsPort: () => true,
	request: request as unknown as Wire["request"],
	agent: () => new Agent({ keepAlive: false }) as never,
	lookup: ((hostname: string, _options: unknown, callback: (e: Error | null, a: unknown) => void) => {
		const addresses = NAMES[hostname];
		if (addresses === undefined) return callback(new Error(`ENOTFOUND ${hostname}`), []);
		callback(
			null,
			addresses.map((address) => ({ address, family: 4 })),
		);
	}) as unknown as Wire["lookup"],
	isPublic: (address) => address === "127.0.0.1" || publicAddress(address),
};
const over: PublicFetch = publicFetcher(wire);
const at = (path: string) => `http://public.test:${port}${path}`;
const last = () => seen.at(-1) as Seen;

describe("the daemon's public fetch", () => {
	it("gets a page, sending no cookie and no authorization however the caller set them", async () => {
		const answer = await over(at("/page"), {
			headers: { authorization: "Bearer owner", cookie: "session=1", "user-agent": "banda/test" },
		});
		expect(answer.status).toBe(200);
		expect(await answer.text()).toBe("the page");
		expect(last().method).toBe("GET");
		expect(last().headers.authorization).toBeUndefined();
		expect(last().headers.cookie).toBeUndefined();
		expect(last().headers["user-agent"]).toBe("banda/test");
	});

	it("posts a form as one, and a body on anything but a POST is refused before anything leaves", async () => {
		const before = seen.length;
		const form = new URLSearchParams({ q: "pi durable", b: "", kl: "wt-wt" });
		const answer = await over(at("/echo"), { method: "POST", body: form });
		expect(await answer.json()).toEqual({
			method: "POST",
			type: "application/x-www-form-urlencoded",
			body: "q=pi+durable&b=&kl=wt-wt",
		});
		await expect(over(at("/echo"), { body: "x" })).rejects.toThrow(/only a POST carries a body/);
		expect(seen.length).toBe(before + 1);
	});

	it("reads at most the bound, and fails the answer past it", async () => {
		const small = await over(at("/big"), { maxBytes: 1024 });
		await expect(small.text()).rejects.toThrow(/too large/);
		const whole = await over(at("/big"), { maxBytes: 128 * 1024 });
		expect((await whole.text()).length).toBe(64 * 1024);
	});

	it("gives up on a server that does not answer in time, in its own words, the body's time counted too", async () => {
		const started = Date.now();
		await expect(over(at("/slow"), { timeoutMs: 150 })).rejects.toThrow(/^public\.test:\d+ did not answer in time$/);
		// headers at once, then a byte now and then: the bound is on the whole answer, not on its silence
		const dripping = await over(at("/drip"), { timeoutMs: 300 });
		expect(dripping.status).toBe(200);
		await expect(dripping.text()).rejects.toThrow(/did not answer in time/);
		expect(Date.now() - started).toBeLessThan(5_000);
		// the caller's own signal still ends it, as the caller's
		const stop = new AbortController();
		const stopped = over(at("/slow"), { timeoutMs: 5_000, signal: stop.signal });
		stop.abort();
		await expect(stopped).rejects.not.toThrow(/did not answer in time/);
	});

	it("answers a redirect as it is unless asked to follow, then follows within the origin, as the status says", async () => {
		const asIs = await over(at("/moved"));
		expect(asIs.status).toBe(302);
		expect(asIs.headers.get("location")).toBe("/page");
		const followed = await over(at("/moved"), { redirects: 2 });
		expect(followed.status).toBe(200);
		expect(await followed.text()).toBe("the page");
		// a 303 after a POST asks again as a GET with no body; a 307 keeps the POST and its form
		const form = new URLSearchParams({ q: "x" });
		const after303 = await over(at("/posted"), { method: "POST", body: form, redirects: 1 });
		expect(await after303.json()).toEqual({ method: "GET", type: null, body: "" });
		const after307 = await over(at("/kept"), { method: "POST", body: form, redirects: 1 });
		expect(await after307.json()).toEqual({ method: "POST", type: "application/x-www-form-urlencoded", body: "q=x" });
	});

	it("never follows a redirect to another origin, to a private address or name, or to one carrying a sign-in", async () => {
		await expect(over(at("/elsewhere"), { redirects: 3 })).rejects.toThrow(/another origin/);
		// an inward address or name is another origin before it is anything else; within the origin, a sign-in is refused
		await expect(over(at("/inward"), { redirects: 3 })).rejects.toThrow(/another origin/);
		await expect(over(at("/named"), { redirects: 3 })).rejects.toThrow(/another origin/);
		await expect(over(at("/signed"), { redirects: 3 })).rejects.toThrow(/sign-in/);
		await expect(over(at("/broken"), { redirects: 3 })).rejects.toThrow(/not an address/);
		await expect(over(at("/loop"), { redirects: MAX_REDIRECTS + 3 })).rejects.toThrow(/more than/);
	});

	it("connects to a name only when every address it resolves to is public", async () => {
		const before = seen.length;
		await expect(over(`http://private.test:${port}/page`)).rejects.toThrow(/not on the public internet/);
		await expect(over(`http://mixed.test:${port}/page`)).rejects.toThrow(/not on the public internet/);
		await expect(over(`http://nowhere.test:${port}/page`)).rejects.toThrow(/not on the public internet/);
		await expect(over(`http://unknown.test:${port}/page`)).rejects.toThrow(/ENOTFOUND/);
		await expect(over(`http://10.0.0.1:${port}/page`)).rejects.toThrow(/not on the public internet/);
		await expect(over(`http://user:pw@public.test:${port}/page`)).rejects.toThrow(/sign-in/);
		expect(seen.length).toBe(before);
	});
});

describe("the real wire", () => {
	it("is https on 443 to a public address, nothing else, before anything leaves", async () => {
		await expect(publicFetch("not an address")).rejects.toThrow(/not an address/);
		await expect(publicFetch("http://example.com/")).rejects.toThrow(/not https/);
		await expect(publicFetch("https://example.com:8443/")).rejects.toThrow(/port 443 only/);
		await expect(publicFetch("https://user:pw@example.com/")).rejects.toThrow(/sign-in/);
		for (const address of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "[::1]", "[fe80::1]", "[::ffff:127.0.0.1]"])
			await expect(publicFetch(`https://${address}/`)).rejects.toThrow(/not on the public internet/);
	});
});
