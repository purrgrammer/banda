/**
 * What banda keeps of a remote MCP server's answers (mcp-remote.ts speaks the protocol through pi-mcp): what a server
 * answers is data, so shapes are checked, sizes cut, and nothing in it is run by the daemon.
 */

/** A tool as a server lists it: its name, its words for the model, and the JSON schema of its arguments. */
export type McpTool = {
	readonly name: string;
	readonly description: string;
	readonly inputSchema: { readonly [key: string]: unknown };
	/** The server's own hints, which banda shows but never trusts for what asks the owner. */
	readonly readOnlyHint?: boolean;
	readonly destructiveHint?: boolean;
};

/** What a call answered: its text (images and resources said in words), and whether the server called it an error. */
export type McpResult = {
	readonly text: string;
	readonly isError: boolean;
	/** A refusal for now: when the service said to ask again (ms), so a caller waits rather than retries. */
	readonly retryAt?: number;
};

/** The server refused the credentials (401): sign in again, or give another key. */
export class Unauthorized extends Error {}

/**
 * The service said the credentials are bad: RFC 6750's `invalid_token` in its 401's Bearer challenge, or its own
 * protocol's code for it. Sent again they never work; only a new sign-in, or a new key, does.
 */
export class TokenRefused extends Unauthorized {}

/**
 * A 401 that does not say the credentials are bad: no Bearer challenge (a proxy's page), or one with no
 * `invalid_token`. A refresh may be tried, but it decides nothing of the sign-in: the call failed, the sign-in stands.
 */
export class UnexplainedRefusal extends Unauthorized {}

/** One challenge of a `WWW-Authenticate` header: its scheme, lowercased, and its parameters by lowercased name. */
type Challenge = { readonly scheme: string; readonly params: Map<string, string | null> };

const TCHAR = "!#$%&'*+-.^_`|~";
const isTchar = (c: string) =>
	(c >= "0" && c <= "9") || (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || TCHAR.includes(c);
const isToken68 = (c: string) =>
	(c >= "0" && c <= "9") || (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || "-._~+/=".includes(c);

/**
 * The challenges of a `WWW-Authenticate` header (RFC 9110 §11.6.1), in one pass: schemes and parameter names compared
 * without case, values unquoted, a quoted string read whole (a comma or `error=` inside one is text, not a parameter).
 * A parameter named twice in one challenge is null: it says nothing. Reading stops where the header stops being the
 * grammar; what was read before stands.
 */
export function challengesOf(header: string | null): readonly Challenge[] {
	const found: Challenge[] = [];
	if (header === null) return found;
	const n = header.length;
	let i = 0;
	const ows = () => {
		while (i < n && (header[i] === " " || header[i] === "\t")) i++;
	};
	const token = () => {
		const start = i;
		while (i < n && isTchar(header[i] as string)) i++;
		return header.slice(start, i);
	};
	/** A quoted string at `i`, unescaped; undefined when it never closes. */
	const quoted = () => {
		let value = "";
		for (i++; i < n; i++) {
			const c = header[i] as string;
			if (c === '"') {
				i++;
				return value;
			}
			if (c === "\\") i++;
			if (i < n) value += header[i];
		}
		return undefined;
	};
	let current: Challenge | undefined;
	while (i < n) {
		ows();
		if (header[i] === ",") {
			i++;
			continue;
		}
		const name = token();
		if (name === "") return found;
		const afterName = i;
		ows();
		if (header[i] === "=" && current !== undefined) {
			i++;
			ows();
			const c = header[i];
			const value = c === '"' ? quoted() : c !== undefined && isTchar(c) ? token() : undefined;
			if (value === undefined) {
				// no value of the grammar: a token68 (`abc==`) or a header it cannot read
				if (current.params.size > 0) return found;
				while (i < n && isToken68(header[i] as string)) i++;
			} else {
				const key = name.toLowerCase();
				current.params.set(key, current.params.has(key) ? null : value);
			}
		} else {
			// a new challenge: its scheme; its parameters (or a token68) follow
			i = afterName;
			current = { scheme: name.toLowerCase(), params: new Map() };
			found.push(current);
		}
		ows();
		if (i < n && header[i] !== "," && !isTchar(header[i] as string)) return found;
	}
	return found;
}

/** The `error` of the first Bearer challenge in a `WWW-Authenticate` header (RFC 6750 §3), if it says one. */
export const bearerError = (header: string | null): string | undefined =>
	challengesOf(header)
		.find((challenge) => challenge.scheme === "bearer")
		?.params.get("error") ?? undefined;

/** What a 401 with `header` says: that the credentials are bad, or nothing about them. */
export const unauthorizedOf = (service: string, header: string | null): Unauthorized =>
	bearerError(header) === "invalid_token"
		? new TokenRefused(`${service} did not take the credentials`)
		: new UnexplainedRefusal(`${service} refused the call without saying the credentials are bad`);

/** What of a server's own notes (its `instructions`) is kept: its words about its tools, bounded. */
export const MAX_NOTES = 4000;

/**
 * A server's notes as kept: what a person reading them would see, and nothing else. Invisible characters (format and
 * private-use characters, which hide text from the owner but not from a model: bidi overrides, zero-width joiners, tag
 * characters) and control characters but line breaks and tabs are dropped, the text normalized (NFKC), `scrub` applied
 * before it is bounded (so no credential is cut in two), then cut to `MAX_NOTES` characters, never inside one.
 * Undefined when nothing is left.
 */
export function notesOf(value: unknown, scrub: (text: string) => string = (text) => text): string | undefined {
	if (typeof value !== "string") return undefined;
	const visible = scrub(value.normalize("NFKC"))
		.replace(/[\p{Cf}\p{Co}\p{Cn}\p{Cs}]/gu, "")
		.replace(/[^\P{Cc}\t\n]/gu, "")
		.trim();
	if (visible === "") return undefined;
	const characters = [...visible];
	return characters.length <= MAX_NOTES ? visible : `${characters.slice(0, MAX_NOTES).join("")}…`;
}

/** The server took the credentials, but they lack scopes this call needs (an `insufficient_scope` challenge). */
export class InsufficientScope extends Error {
	readonly scopes: readonly string[];
	constructor(scopes: readonly string[]) {
		super(`it needs ${scopes.length === 0 ? "more access" : scopes.join(", ")}, which the owner has not given banda`);
		this.scopes = scopes;
	}
}

/** The scopes a 401's or 403's `WWW-Authenticate` says are missing (RFC 6750 §3.1), or undefined when it is no scope challenge. */
export function challengedScopes(status: number, header: string | null): readonly string[] | undefined {
	if (status !== 401 && status !== 403) return undefined;
	const bearer = challengesOf(header).find((challenge) => challenge.scheme === "bearer");
	if (bearer?.params.get("error") !== "insufficient_scope") return undefined;
	return (bearer.params.get("scope") ?? "")
		.split(" ")
		.filter((each) => /^[\x21\x23-\x5b\x5d-\x7e]{1,200}$/.test(each))
		.slice(0, 50);
}

/** A tool's name as a server may give it. */
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

/** What one answer may weigh, and one result's text. */
export const MAX_RESULT_CHARS = 50_000;

export function toolOf(raw: unknown): McpTool | undefined {
	const { name, description, inputSchema, annotations } = (raw ?? {}) as {
		name?: unknown;
		description?: unknown;
		inputSchema?: unknown;
		annotations?: { readOnlyHint?: unknown; destructiveHint?: unknown };
	};
	if (typeof name !== "string" || !TOOL_NAME.test(name)) return undefined;
	const schema =
		typeof inputSchema === "object" && inputSchema !== null && !Array.isArray(inputSchema)
			? (inputSchema as { [key: string]: unknown })
			: { type: "object", properties: {} };
	if (schema.type !== "object") return undefined;
	return {
		name,
		description: typeof description === "string" ? description.slice(0, 2000) : "",
		inputSchema: schema,
		...(typeof annotations?.readOnlyHint === "boolean" ? { readOnlyHint: annotations.readOnlyHint } : {}),
		...(typeof annotations?.destructiveHint === "boolean" ? { destructiveHint: annotations.destructiveHint } : {}),
	};
}

/** Bounded foreign tool output, also used by the pi-mcp remote client. */
export function resultText(result: { content?: unknown; structuredContent?: unknown; isError?: unknown }): McpResult {
	const parts: string[] = [];
	for (const block of Array.isArray(result.content) ? result.content : []) {
		const { type, text, mimeType, resource } = (block ?? {}) as {
			type?: unknown;
			text?: unknown;
			mimeType?: unknown;
			resource?: { uri?: unknown; text?: unknown };
		};
		if (type === "text" && typeof text === "string") parts.push(text);
		else if (type === "resource" && typeof resource?.text === "string") parts.push(resource.text);
		else if (type === "resource_link" || type === "resource")
			parts.push(`(a resource${typeof resource?.uri === "string" ? `: ${resource.uri}` : ""})`);
		else if (type === "image" || type === "audio")
			parts.push(`(${type === "image" ? "an image" : "audio"}${typeof mimeType === "string" ? `, ${mimeType}` : ""})`);
	}
	if (parts.length === 0 && result.structuredContent !== undefined)
		parts.push(JSON.stringify(result.structuredContent));
	const text = parts.join("\n");
	return {
		text: text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n… (cut)` : text,
		isError: result.isError === true,
	};
}
