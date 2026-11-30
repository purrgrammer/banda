/**
 * Owner-supplied MCP configuration: a remote server by its address, or a local one by its command (`mcp-command.ts`).
 * Credentials never belong in the remote shape; a local one's environment values are kept as credentials.
 */
import { remoteUrl } from "./connections.ts";
import { type LocalMcpConfig, localMcpConfig, pastedServer, serviceOfKey } from "./mcp-command.ts";

export type { LocalMcpConfig } from "./mcp-command.ts";

/** A server the owner gives, by its address or by its command. */
export type McpConfig = RemoteMcpConfig | LocalMcpConfig;

/** The fields of a server given by its command, before they are checked: what the app's form sends. */
export type LocalMcpInput = {
	readonly command: string;
	readonly args?: readonly string[];
	readonly env?: { readonly [name: string]: string };
	/** The variables whose values are not secret; every other one is. */
	readonly shown?: readonly string[];
	readonly service?: string;
};

export type RemoteMcpConfig = {
	readonly url: string;
	readonly service: string;
	readonly auth: "auto" | "oauth" | "key" | "none";
	readonly client?: string;
	readonly scopes?: readonly string[];
};

export const MCP_CONFIG_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["url"],
	properties: {
		url: { type: "string", maxLength: 2000, description: "Remote HTTP MCP endpoint. No credentials or fragment." },
		service: { type: "string", maxLength: 80 },
		auth: { enum: ["auto", "oauth", "key", "none"], default: "auto" },
		client: { type: "string", maxLength: 200 },
		scopes: { type: "array", maxItems: 50, items: { type: "string", maxLength: 200 } },
	},
} as const;

/** Parts of a host that say where a server is, not whose it is. */
const GENERIC = new Set(["mcp", "api", "www", "app", "com", "dev", "io", "net", "org", "ai"]);

/** The word a server's address names it by: its host's first part that is not generic ("ernesto" of ernesto.example.com/mcp). */
export function hostWord(url: string): string {
	const host = new URL(url).hostname;
	// an address by number names nothing
	if (/^[\d.]+$/.test(host) || host.startsWith("[")) return "server";
	return host.split(".").find((part) => part !== "" && !GENERIC.has(part)) ?? host.split(".")[0] ?? "server";
}

/** A connection name made of `words`: lowercase, dashes, not starting with a digit, at most 40 characters. */
export function connectionWord(words: string): string {
	return (
		words
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.replace(/^(\d)/, "s$1")
			.slice(0, 40)
			.replace(/-+$/, "") || "server"
	);
}

/** How the owner reads a server that gave no name: its host's word, capitalised ("Ernesto"). */
export function serviceOf(url: string): string {
	const word = hostWord(url);
	return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * The server `input` gives: the app's form, or a configuration pasted as other MCP clients write it (one server under
 * `mcpServers`, or one bare entry), whose key names it by default.
 */
export function mcpConfig(input: unknown): McpConfig {
	const { entry, key } = pastedServer(input);
	if (Object.hasOwn(entry, "command")) return localMcpConfig(entry, key);
	// a pasted remote entry says its transport, which is always HTTP here, and may be named by its key
	const { type, ...rest } = entry;
	if (type !== undefined && !["http", "streamable-http", "streamableHttp", "sse"].includes(String(type)))
		throw new Error(`"type": ${JSON.stringify(type)} is not a server banda reaches: give its address or its command.`);
	return remoteMcpConfig(
		key !== undefined && rest.service === undefined ? { ...rest, service: serviceOfKey(key) } : rest,
	);
}

function remoteMcpConfig(value: { readonly [key: string]: unknown }): RemoteMcpConfig {
	if (Object.keys(value).some((key) => !Object.hasOwn(MCP_CONFIG_SCHEMA.properties, key)))
		throw new Error("MCP configuration accepts url, service, auth, client and scopes. Enter credentials separately.");
	if (typeof value.url !== "string" || value.url.length > 2000 || !remoteUrl(value.url.trim()))
		throw new Error("Use an HTTPS server address, or HTTP on localhost, without credentials or a fragment.");
	const url = new URL(value.url.trim()).toString();
	const service = value.service === undefined || value.service === "" ? serviceOf(url) : value.service;
	if (
		typeof service !== "string" ||
		!service.trim() ||
		service.length > 80 ||
		/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(service)
	)
		throw new Error("Give the connection a short, single-line name.");
	const auth = value.auth ?? "auto";
	if (!["auto", "oauth", "key", "none"].includes(String(auth)))
		throw new Error("Choose automatic, OAuth, bearer or no sign-in.");
	if (value.client !== undefined && (typeof value.client !== "string" || !/^[\w.-]{1,200}$/.test(value.client)))
		throw new Error("Give a public OAuth client ID: letters, digits, dots, dashes and underscores.");
	if (
		value.scopes !== undefined &&
		(!Array.isArray(value.scopes) ||
			value.scopes.length > 50 ||
			!value.scopes.every((scope) => typeof scope === "string" && /^[\x21\x23-\x5b\x5d-\x7e]{1,200}$/.test(scope)))
	)
		throw new Error("Give scopes as a list of names.");
	if ((auth === "key" || auth === "none") && (value.client !== undefined || value.scopes !== undefined))
		throw new Error("Client ID and scopes are only for OAuth.");
	return {
		url,
		service: service.trim(),
		auth: auth as RemoteMcpConfig["auth"],
		...(value.client === undefined ? {} : { client: value.client as string }),
		...(value.scopes === undefined ? {} : { scopes: [...new Set(value.scopes as string[])] }),
	};
}
