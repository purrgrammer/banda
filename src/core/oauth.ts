/**
 * OAuth for a connection (DESIGN.md "Connections"): the daemon signs in on the owner's behalf with the authorization
 * code flow and PKCE, as the MCP authorization spec asks. It finds the authorization server from the resource's
 * metadata, registers itself as a client when the server lets it, and sends the owner's browser to sign in; the
 * server sends it back to the daemon's own callback on loopback, which trades the code for tokens. A connection whose
 * file names its client (a server that registers none) signs in by code instead when the server offers it (RFC 8628):
 * the owner types a short code on the server's own page, from any device, while the daemon asks for the tokens. Tokens are
 * credentials: they live in `auth/` with the rest, never in the store, the box, a prompt or a log.
 */
import { createHash, randomBytes } from "node:crypto";
import { REST_APIS } from "./rest.ts";

/**
 * Where the daemon signs in, as discovered: the authorization server's endpoints, the scopes the resource wants, and
 * whether the authorization server says it renews a sign-in offline.
 */
export type OAuthServer = {
	readonly issuer: string;
	/** RFC 9207: this issuer promises to identify itself in the authorization response. */
	readonly issuerParameter?: true;
	/** Google OAuth's RFC 8693 resource parameter is not part of this API's token exchange. */
	readonly resourceParameter?: false;
	readonly authorize: string;
	readonly token: string;
	readonly register?: string;
	/** Where a sign-in by code starts (RFC 8628), when the server offers one. */
	readonly device?: string;
	/**
	 * What the resource wants, as its RFC 9728 metadata lists them (else the file names them): what an account asks for
	 * and is checked against. banda reads the metadata's list and not a 401's `scope` parameter, which MCP's scope
	 * selection puts first; where the metadata lists none, none is named.
	 */
	readonly scopes?: readonly string[];
	/**
	 * `offline_access` is listed by the authorization server among its own `scopes_supported` (RFC 8414), or by the
	 * resource's metadata: a sign-in that names scopes also asks for it, to be given a refresh token (OpenID Connect
	 * Core §11; the MCP draft's "Refresh Tokens"). It asks for no access to the resource, so it is not one of `scopes`:
	 * what fits an account and what the owner picks from stay the resource's. The server may still give no refresh
	 * token; nothing here promises one.
	 */
	readonly offline?: true;
};

/** The scope that asks for a refresh token (OpenID Connect Core §11). */
const OFFLINE = "offline_access";

/**
 * What a sign-in puts in its `scope`: the resource's scopes, and `offline_access` when the server offers it. A sign-in
 * that names no scope gets the server's default, so it stays without one: `offline_access` alone could narrow it. A
 * client banda ships a row for asks for renewal its server's own way (Google's `access_type`), so its row decides.
 */
export function scopesOfSignIn(server: OAuthServer): readonly string[] | undefined {
	if (server.scopes === undefined) return undefined;
	return server.offline === true && rowOf(server) === undefined
		? [...new Set([...server.scopes, OFFLINE])]
		: server.scopes;
}

/** The client the daemon is at that server. */
export type OAuthClient = { readonly id: string; readonly secret?: string };

/** Banda's public Google OAuth client id; it identifies the app and is safe to ship with the daemon. */
export const DEFAULT_GOOGLE_CLIENT_ID = "199878157109-ge1kebauu0ec88f69ksn1skpacf8l7q1.apps.googleusercontent.com";
/** A desktop OAuth client is public: Google cannot rely on this value being confidential. */
export const DEFAULT_GOOGLE_CLIENT_SECRET = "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";

/** The installed Google client is public: desktop OAuth uses PKCE and cannot keep a client secret confidential. */
export function googleOAuthClient(id: string | undefined, secret: string | undefined): OAuthClient {
	const clientId = id || DEFAULT_GOOGLE_CLIENT_ID;
	const clientSecret = secret || DEFAULT_GOOGLE_CLIENT_SECRET;
	return { id: clientId, ...(clientSecret === "" ? {} : { secret: clientSecret }) };
}

/** Banda's public Slack app; with PKCE on, Slack trades its codes and refreshes its tokens without a secret. */
export const DEFAULT_SLACK_CLIENT_ID = "3393283510.12540783162114";

export type Tokens = {
	readonly access: string;
	readonly refresh?: string;
	/** When the access token stops working (epoch ms), if the server said. */
	readonly expires?: number;
	/** The scopes the server says it granted (RFC 6749 §5.1), when it said: the owner may have given less than asked. */
	readonly scopes?: readonly string[];
};

/** A sign-in in progress: what the callback needs to finish it. The state names it; the verifier proves it. */
export type Pending = {
	readonly connection: string;
	readonly state: string;
	readonly verifier: string;
	readonly redirect: string;
	readonly resource: string;
	readonly server: OAuthServer;
	readonly client: OAuthClient;
	readonly at: number;
	/** The agent the sign-in is for: the account is switched on for it once signed in. */
	readonly agent?: string;
	/** The account the owner signs in again, by its key: a sign-in that comes back as another says so. */
	readonly account?: string;
};

const base64url = (bytes: Buffer) => bytes.toString("base64url");

function responseProblem(url: string, status: number, body: unknown): Error {
	const code =
		typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
			? body.error
			: undefined;
	const description =
		typeof body === "object" &&
		body !== null &&
		"error_description" in body &&
		typeof body.error_description === "string"
			? body.error_description.trim().toLowerCase()
			: undefined;
	const safeCode = code !== undefined && /^[a-zA-Z0-9_-]{1,80}$/.test(code) ? ` (${code})` : "";
	const safeDescription =
		new URL(url).host === "oauth2.googleapis.com" &&
		code === "invalid_request" &&
		description === "client_secret is missing"
			? ": client_secret is missing"
			: "";
	return new Error(`${new URL(url).host} answered ${status}${safeCode}${safeDescription}`);
}

/** A fetch that never follows a redirect, and an answer read as JSON, or why not. */
async function json(fetcher: typeof fetch, url: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
	const response = await fetcher(url, { ...init, redirect: "error" });
	const text = await response.text();
	let parsed: unknown;
	try {
		parsed = JSON.parse(text) as unknown;
	} catch {
		if (!response.ok) throw responseProblem(url, response.status, undefined);
		throw new Error(`${new URL(url).host} did not answer JSON`);
	}
	if (!response.ok) throw responseProblem(url, response.status, parsed);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
		throw new Error(`${new URL(url).host} did not answer JSON`);
	return parsed as Record<string, unknown>;
}

/** A URL a server named, only https (or http on loopback, for a server on this machine). */
function endpoint(value: unknown, what: string): string {
	if (typeof value !== "string") throw new Error(`the server names no ${what}`);
	const url = new URL(value);
	if (url.username || url.password || url.hash)
		throw new Error(`The server's ${what} contains credentials or a fragment`);
	const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
		throw new Error(`the server's ${what} is not https`);
	return url.toString();
}

/** The resource's metadata (RFC 9728): from the 401's header, else at its well-known place; undefined when none. */
async function resourceMetadata(fetcher: typeof fetch, resource: string): Promise<Record<string, unknown> | undefined> {
	const probe = await fetcher(resource, {
		method: "POST",
		redirect: "error",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "ping" }),
	}).catch(() => undefined);
	await probe?.body?.cancel();
	const header = probe?.headers.get("www-authenticate") ?? "";
	const named = /resource_metadata="([^"]+)"/.exec(header)?.[1];
	const url = new URL(resource);
	const candidates = [
		...(named === undefined ? [] : [new URL(named, resource).toString()]),
		`${url.origin}/.well-known/oauth-protected-resource${url.pathname === "/" ? "" : url.pathname}`,
		`${url.origin}/.well-known/oauth-protected-resource`,
	];
	for (const candidate of candidates) {
		const found = await json(fetcher, endpoint(candidate, "resource metadata")).catch(() => undefined);
		if (found !== undefined) return found;
	}
	return undefined;
}

/** Find where to sign in for `resource` (an MCP server's URL). */
export async function discover(resource: string, fetcher: typeof fetch = fetch): Promise<OAuthServer> {
	// A built-in API is a first-party resource, not an RFC 9728 MCP server. Its consent and token endpoints are fixed by
	// its client's row; tool access remains restricted to the scopes in the shipped connection file.
	const builtIn = Object.values(REST_APIS).find((api) => api.url === resource);
	if (builtIn !== undefined) return CLIENTS[builtIn.client].server;
	const metadata = await resourceMetadata(fetcher, resource);
	const servers = Array.isArray(metadata?.authorization_servers) ? metadata.authorization_servers : [];
	const issuer = typeof servers[0] === "string" ? servers[0] : new URL(resource).origin;
	const at = new URL(endpoint(issuer, "authorization server"));
	if (at.search) throw new Error("The authorization server's issuer contains a query");
	const path = at.pathname === "/" ? "" : at.pathname.replace(/\/$/, "");
	let server: Record<string, unknown> | undefined;
	for (const candidate of [
		`${at.origin}/.well-known/oauth-authorization-server${path}`,
		`${at.origin}/.well-known/openid-configuration${path}`,
		`${at.origin}${path}/.well-known/openid-configuration`,
	]) {
		server = await json(fetcher, candidate).catch(() => undefined);
		if (server !== undefined) break;
	}
	if (server === undefined) throw new Error(`${at.host} says nothing of how to sign in`);
	if (server.issuer !== undefined && server.issuer !== issuer)
		throw new Error("The authorization server's issuer does not match its discovery address");
	const methods = server.code_challenge_methods_supported;
	if (Array.isArray(methods) && !methods.includes("S256")) throw new Error(`${at.host} does not take PKCE (S256)`);
	const listed = Array.isArray(metadata?.scopes_supported)
		? metadata.scopes_supported.filter((scope): scope is string => typeof scope === "string")
		: undefined;
	// offline_access asks to be renewed, not for access: the resource's own scopes are the rest. A resource that names
	// it alone keeps it as its one scope, so its sign-in asks exactly what it asked before banda told them apart; so
	// does a server a shipped client's row signs in to, which asks for renewal its own way.
	const shipped = Object.values(CLIENTS).some((row) => row.server.issuer === issuer);
	const own = shipped ? listed : listed?.filter((scope) => scope !== OFFLINE);
	const scopes = own !== undefined && own.length > 0 ? own : listed;
	// the authorization server's own list says only whether it renews offline: what to ask for is the resource's
	const offline =
		!shipped &&
		(listed?.includes(OFFLINE) === true ||
			(Array.isArray(server.scopes_supported) && server.scopes_supported.includes(OFFLINE)));
	return {
		issuer,
		...(server.authorization_response_iss_parameter_supported === true ? { issuerParameter: true as const } : {}),
		authorize: endpoint(server.authorization_endpoint, "sign-in page"),
		token: endpoint(server.token_endpoint, "token endpoint"),
		...(server.registration_endpoint === undefined
			? {}
			: { register: endpoint(server.registration_endpoint, "registration endpoint") }),
		...(server.device_authorization_endpoint === undefined
			? {}
			: { device: endpoint(server.device_authorization_endpoint, "device endpoint") }),
		...(scopes === undefined || scopes.length === 0 ? {} : { scopes }),
		...(offline ? { offline: true as const } : {}),
	};
}

/** Register the daemon as a public client that comes back to `redirect` (RFC 7591). */
export async function register(
	server: OAuthServer,
	redirect: string,
	fetcher: typeof fetch = fetch,
): Promise<OAuthClient> {
	if (server.register === undefined) throw new Error("the server lets no app register: it cannot be signed in to yet");
	const body = await json(fetcher, server.register, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			client_name: "banda",
			redirect_uris: [redirect],
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
		}),
	});
	if (typeof body.client_id !== "string") throw new Error("the server gave no client id");
	return { id: body.client_id, ...(typeof body.client_secret === "string" ? { secret: body.client_secret } : {}) };
}

/** A new sign-in: its state and verifier, and the page the owner's browser opens. */
export function begin(
	connection: string,
	resource: string,
	server: OAuthServer,
	client: OAuthClient,
	redirect: string,
	now: number,
	agent?: string,
	again?: { readonly account: string; readonly id: string },
): { readonly pending: Pending; readonly url: string } {
	const state = base64url(randomBytes(32));
	const verifier = base64url(randomBytes(48));
	const challenge = base64url(createHash("sha256").update(verifier).digest());
	const url = new URL(server.authorize);
	const row = rowOf(server);
	if (row?.responseType !== false) url.searchParams.set("response_type", "code");
	url.searchParams.set("client_id", client.id);
	url.searchParams.set("redirect_uri", redirect);
	url.searchParams.set("code_challenge", challenge);
	url.searchParams.set("code_challenge_method", "S256");
	url.searchParams.set("state", state);
	if (server.resourceParameter !== false) url.searchParams.set("resource", resource);
	for (const [key, value] of Object.entries(row?.authorizeParams(again) ?? {})) url.searchParams.set(key, value);
	const scopes = scopesOfSignIn(server);
	if (scopes !== undefined) url.searchParams.set(row?.scopeParam ?? "scope", scopes.join(row?.scopeSeparator ?? " "));
	return {
		pending: {
			connection,
			state,
			verifier,
			redirect,
			resource,
			server,
			client,
			at: now,
			...(agent === undefined ? {} : { agent }),
			...(again === undefined ? {} : { account: again.account }),
		},
		url: url.toString(),
	};
}

/** The tokens in a token endpoint's answer. */
function tokensOf(body: Record<string, unknown>, now: number, previous?: Tokens): Tokens {
	if (typeof body.access_token !== "string" || body.access_token === "") throw new Error("the server gave no token");
	const refresh = typeof body.refresh_token === "string" ? body.refresh_token : previous?.refresh;
	// space-separated, as the RFC says; GitHub separates them with commas
	const scopes =
		typeof body.scope === "string" ? body.scope.split(/[\s,]+/).filter((scope) => scope !== "") : previous?.scopes;
	return {
		access: body.access_token,
		...(refresh === undefined ? {} : { refresh }),
		...(typeof body.expires_in === "number" ? { expires: now + body.expires_in * 1000 } : {}),
		...(scopes === undefined ? {} : { scopes }),
	};
}

/**
 * Slack's token endpoint answers 200 whatever happened, `{ok: false, error}` when it refused. A sign-in's tokens are the
 * user's (`authed_user`): banda asks for no bot scopes, so there is no bot token to take. A refresh answers at the top.
 */
function slackTokensOf(body: Record<string, unknown>, now: number, previous?: Tokens): Tokens {
	if (body.ok !== true) {
		const code = typeof body.error === "string" && /^[a-z0-9_]{1,80}$/.test(body.error) ? ` (${body.error})` : "";
		throw new Error(`slack.com refused the sign-in${code}`);
	}
	const user = body.authed_user;
	const held =
		typeof user === "object" && user !== null && !Array.isArray(user) ? (user as Record<string, unknown>) : body;
	return tokensOf(held, now, previous);
}

export type ClientName = "google" | "slack" | "x";

/**
 * An OAuth client banda ships, by the name a connection file gives as its `client`: who the daemon is at that server,
 * where the server is, and how that server's flow departs from the RFC.
 */
export type ClientRow = {
	/** The public client, the environment's override first. */
	readonly client: () => OAuthClient;
	readonly server: OAuthServer;
	/** The authorize parameter the scopes go in, and what separates them. */
	readonly scopeParam: "scope" | "user_scope";
	readonly scopeSeparator: " " | ",";
	readonly responseType: boolean;
	/** The authorize parameters it adds; `again` is the account signed in again, by its id. */
	readonly authorizeParams: (again?: { readonly account: string; readonly id: string }) => Record<string, string>;
	readonly tokens: (body: Record<string, unknown>, now: number, previous?: Tokens) => Tokens;
	/** Whether the redirect it was registered with is the daemon's origin, not its callback path. */
	readonly redirectAsOrigin: boolean;
	/** The loopback ports the shipped app registered, banda's default first, when it registered any: Slack refuses any other on its page. */
	readonly ports?: readonly number[];
	/** Whether the client is the shipped one, not a developer's own app (which registers its own redirects). */
	readonly shipped: () => boolean;
	/**
	 * The owner signs in with their own app at this service, which banda ships none of: X bills an app's owner for every
	 * read and post, so each owner's agents spend that owner's credits. `client` is then only a developer's default.
	 */
	readonly ownApp?: true;
};

/** An app's client id as an owner pastes it: printable, no spaces, bounded. */
export const CLIENT_ID = /^[A-Za-z0-9._~=+-]{1,200}$/;

export const CLIENTS: { readonly [name in ClientName]: ClientRow } = {
	google: {
		client: () => googleOAuthClient(process.env.BANDA_GOOGLE_CLIENT_ID, process.env.BANDA_GOOGLE_CLIENT_SECRET),
		server: {
			issuer: "https://accounts.google.com",
			authorize: "https://accounts.google.com/o/oauth2/v2/auth",
			token: "https://oauth2.googleapis.com/token",
			resourceParameter: false,
		},
		scopeParam: "scope",
		scopeSeparator: " ",
		responseType: true,
		// signing an account in again: Google offers that account first (a hint, never a promise)
		authorizeParams: (again) => ({
			access_type: "offline",
			prompt: "consent",
			...(again === undefined ? {} : { login_hint: again.id }),
		}),
		tokens: tokensOf,
		redirectAsOrigin: true,
		shipped: () => !process.env.BANDA_GOOGLE_CLIENT_ID,
	},
	slack: {
		client: () => ({ id: process.env.BANDA_SLACK_CLIENT_ID || DEFAULT_SLACK_CLIENT_ID }),
		server: {
			issuer: "https://slack.com",
			authorize: "https://slack.com/oauth/v2/authorize",
			token: "https://slack.com/api/oauth.v2.access",
			resourceParameter: false,
		},
		scopeParam: "user_scope",
		scopeSeparator: ",",
		responseType: false,
		authorizeParams: () => ({}),
		tokens: slackTokensOf,
		redirectAsOrigin: false,
		ports: [7787, 7788],
		shipped: () => !process.env.BANDA_SLACK_CLIENT_ID,
	},
	// X's hosted MCP server: discovery finds this issuer, so its sign-in is this row's. X matches a redirect exactly and
	// keeps one live grant per (app, user); renewal is its own `offline.access` scope, which the file asks for. Each
	// owner brings their own Native App, whose credits pay for what their agents read and post.
	x: {
		client: () => ({ id: process.env.BANDA_X_CLIENT_ID ?? "" }),
		server: {
			issuer: "https://api.x.com",
			authorize: "https://x.com/i/oauth2/authorize",
			token: "https://api.x.com/2/oauth2/token",
		},
		scopeParam: "scope",
		scopeSeparator: " ",
		responseType: true,
		authorizeParams: () => ({}),
		tokens: tokensOf,
		redirectAsOrigin: false,
		shipped: () => false,
		ownApp: true,
	},
};

/** The name of a client banda ships a row for. */
export const clientNamed = (name: string | undefined): ClientName | undefined =>
	name !== undefined && Object.hasOwn(CLIENTS, name) ? (name as ClientName) : undefined;

/** The shipped client whose server this is, by its issuer. */
const rowOf = (server: OAuthServer): ClientRow | undefined =>
	Object.values(CLIENTS).find((row) => row.server.issuer === server.issuer);

async function tokenRequest(
	fetcher: typeof fetch,
	server: OAuthServer,
	client: OAuthClient,
	form: Record<string, string>,
): Promise<Record<string, unknown>> {
	const params = new URLSearchParams({ ...form, client_id: client.id });
	if (client.secret !== undefined) params.set("client_secret", client.secret);
	return json(fetcher, server.token, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
		body: params.toString(),
	});
}

/** Trade the code the owner's browser came back with for tokens. */
export async function exchange(pending: Pending, code: string, now: number, fetcher: typeof fetch = fetch) {
	const body = await tokenRequest(fetcher, pending.server, pending.client, {
		grant_type: "authorization_code",
		code,
		redirect_uri: pending.redirect,
		code_verifier: pending.verifier,
		...(pending.server.resourceParameter === false ? {} : { resource: pending.resource }),
	});
	return (rowOf(pending.server)?.tokens ?? tokensOf)(body, now);
}

/** New tokens from the refresh token. */
export async function refresh(
	server: OAuthServer,
	client: OAuthClient,
	tokens: Tokens,
	resource: string,
	now: number,
	fetcher: typeof fetch = fetch,
): Promise<Tokens> {
	if (tokens.refresh === undefined) throw new Error("there is no refresh token: sign in again");
	const body = await tokenRequest(fetcher, server, client, {
		grant_type: "refresh_token",
		refresh_token: tokens.refresh,
		...(server.resourceParameter === false ? {} : { resource }),
	});
	return (rowOf(server)?.tokens ?? tokensOf)(body, now, tokens);
}

/** A sign-in by code in progress: what the owner types, where, and what the daemon asks with until then. */
export type Device = {
	readonly code: string;
	readonly page: string;
	readonly deviceCode: string;
	/** Seconds between asks, as the server said. */
	readonly interval: number;
	/** When the code stops working (epoch ms). */
	readonly expires: number;
};

/** Start a sign-in by code (RFC 8628): the code the owner types, and where. */
export async function startDevice(
	server: OAuthServer,
	client: OAuthClient,
	resource: string,
	now: number,
	fetcher: typeof fetch = fetch,
): Promise<Device> {
	if (server.device === undefined) throw new Error("the server offers no sign-in by code");
	const params = new URLSearchParams({ client_id: client.id, resource });
	const scopes = scopesOfSignIn(server);
	if (scopes !== undefined) params.set("scope", scopes.join(" "));
	const body = await json(fetcher, server.device, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
		body: params.toString(),
	});
	if (typeof body.device_code !== "string" || typeof body.user_code !== "string")
		throw new Error(`the server gave no code${typeof body.error === "string" ? `: ${body.error}` : ""}`);
	const interval = typeof body.interval === "number" && body.interval >= 1 ? Math.min(body.interval, 60) : 5;
	const lasts = typeof body.expires_in === "number" && body.expires_in > 0 ? Math.min(body.expires_in, 3600) : 900;
	return {
		code: body.user_code,
		page: endpoint(body.verification_uri, "page to type the code at"),
		deviceCode: body.device_code,
		interval,
		expires: now + lasts * 1000,
	};
}

/**
 * Ask once whether the owner typed the code: the tokens, or how long to wait before asking again. A refusal (denied,
 * expired, any other error) throws, in words.
 */
export async function pollDevice(
	server: OAuthServer,
	client: OAuthClient,
	device: Device,
	resource: string,
	now: number,
	fetcher: typeof fetch = fetch,
): Promise<{ readonly tokens: Tokens } | { readonly wait: number }> {
	const params = new URLSearchParams({
		grant_type: "urn:ietf:params:oauth:grant-type:device_code",
		device_code: device.deviceCode,
		client_id: client.id,
		resource,
	});
	if (client.secret !== undefined) params.set("client_secret", client.secret);
	const response = await fetcher(server.token, {
		method: "POST",
		redirect: "error",
		headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
		body: params.toString(),
	});
	// RFC 8628 answers "not yet" as an error, with 400; some servers say it with 200
	let body: Record<string, unknown>;
	try {
		const parsed = JSON.parse(await response.text()) as unknown;
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error();
		body = parsed as Record<string, unknown>;
	} catch {
		throw new Error(`${new URL(server.token).host} answered ${response.status}`);
	}
	if (typeof body.access_token === "string") return { tokens: tokensOf(body, now) };
	if (body.error === "authorization_pending") return { wait: device.interval };
	if (body.error === "slow_down")
		return { wait: typeof body.interval === "number" ? Math.min(body.interval, 60) : device.interval + 5 };
	if (body.error === "access_denied") throw new Error("the sign-in was declined");
	if (body.error === "expired_token") throw new Error("the code expired before it was typed");
	throw new Error(
		`${new URL(server.token).host} answered ${typeof body.error === "string" ? body.error : response.status}`,
	);
}
