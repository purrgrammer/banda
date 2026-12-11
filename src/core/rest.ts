/**
 * The built-in daemon REST adapters: first-party APIs that do not speak MCP. One the owner signs in to is signed in to
 * as its shipped client; one that takes a key (a search provider) is given the key the owner typed.
 */
import { BRAVE_GAP_MS, BRAVE_HOST, BRAVE_URL, braveCheck, braveSearch } from "./brave-rest.ts";
import {
	CALENDAR_TOOLS,
	CALENDAR_WRITES,
	calendarCall,
	calendarDraft,
	calendarEditable,
	calendarExpand,
	calendarWriteCall,
} from "./calendar-rest.ts";
import {
	CONTACTS_IDEMPOTENT,
	CONTACTS_TOOLS,
	contactsCall,
	contactsDraft,
	contactsEditable,
	contactsExpand,
	contactsWriteCall,
} from "./contacts-rest.ts";
import {
	DRIVE_IDEMPOTENT,
	DRIVE_TOOLS,
	driveCall,
	driveDraft,
	driveEditable,
	driveExpand,
	driveWriteCall,
} from "./drive-rest.ts";
import { GMAIL_TOOLS, gmailCall, gmailWriteCall } from "./gmail-rest.ts";
import type { McpResult, McpTool } from "./mcp.ts";
import type { ClientName } from "./oauth.ts";
import {
	SLACK_IDEMPOTENT,
	SLACK_TOOLS,
	slackBinds,
	slackCall,
	slackDraft,
	slackEditable,
	slackExpand,
	slackResolve,
	slackWriteCall,
} from "./slack-rest.ts";
import type { Searched, SearchQuery } from "./web-search.ts";

/** A file the owner approved to send, held by the chat; its bytes were checked against `sha` before they leave. */
export type ApprovedFile = {
	readonly sha: string;
	readonly name: string;
	readonly mimeType: string;
	readonly bytes: Uint8Array;
};

/** A built-in API: one the owner signs in to, or one that takes a key. */
export type RestApi = OAuthRestApi | KeyRestApi;

/** A built-in API the owner signs in to, as its shipped client. */
export type OAuthRestApi = RestApiBase & {
	readonly auth: "oauth";
	/** The shipped OAuth client its connection file names, and the server that signs in to it. */
	readonly client: ClientName;
	/**
	 * The scopes every sign-in asks for, whatever the owner picks: what reads, and what names the account (Contacts
	 * reads its address under its own scope). The others in `scopes` are added by choice.
	 */
	readonly required: readonly string[];
	readonly scopes: readonly string[];
	/** The read and the field of its answer that name the account, when the file's `account:` does not. */
	readonly account: { readonly tool: string; readonly field: string };
};

/**
 * A built-in API that takes a key: a search provider (docs/web.md). It offers the model no tools of its own: its
 * connection keeps the key, and `web_search` searches with it when the owner chose it in Settings.
 */
export type KeyRestApi = RestApiBase & {
	readonly auth: "key";
	/** What its one account is called: the service names nobody, and a key given again replaces the one kept. */
	readonly account: string;
	/** The host every search reaches, for the activity's line. */
	readonly host: string;
	/** The pause it wants between two searches. */
	readonly gapMs: number;
	/**
	 * Whether it takes `key`: undefined when it does, else why not: `words`, a clause for the owner ("it does not know
	 * that key"), and `detail`, what the service answered (its status), for the log.
	 */
	readonly check: (
		key: string,
		signal?: AbortSignal,
		fetcher?: typeof fetch,
	) => Promise<{ readonly words: string; readonly detail: string } | undefined>;
	readonly search: (key: string, asked: SearchQuery, signal?: AbortSignal, fetcher?: typeof fetch) => Promise<Searched>;
};

type RestApiBase = {
	readonly service: string;
	/** The one address a connection file naming this API must give. */
	readonly url: string;
	readonly tools: readonly McpTool[];
	readonly read: (
		token: string,
		tool: string,
		args: Record<string, unknown>,
		signal?: AbortSignal,
		fetcher?: typeof fetch,
	) => Promise<McpResult>;
	/**
	 * Run an approved change. `key` is the approved effect's own, the same when a crash cut its run short and it runs
	 * again: what an idempotent write uses to make a repeat change nothing.
	 */
	readonly write: (
		token: string,
		tool: string,
		args: Record<string, unknown>,
		signal?: AbortSignal,
		fetcher?: typeof fetch,
		files?: readonly ApprovedFile[],
		key?: string,
	) => Promise<McpResult>;
	/** The writes that are the same change when run again with the same key, so a crash's repeat runs unasked. */
	readonly idempotent?: readonly string[];
	/** A write's draft in the owner's words: what it does, its button, what they may edit, and the draft they see. */
	readonly drafts?: {
		/** `permit`: what a permission from the draft covers, when it binds fewer arguments than the call (`binds`). */
		readonly words: (
			tool: string,
			args: Record<string, unknown>,
		) => { what: string; verb: string; permit?: string } | undefined;
		readonly editable: (tool: string) => readonly string[];
		/** The arguments a permission from a write's draft binds, when not every one: a reaction's channel. */
		readonly binds?: (tool: string) => readonly string[] | undefined;
		readonly expand: (tool: string, args: Record<string, unknown>) => Record<string, unknown>;
		/**
		 * What the draft shows that the call does not say, read from the service once, as the account it acts as, when it
		 * is drafted (a channel's name for its id): added to the draft under `_` names, which the write never reads. A
		 * refusal refuses the draft.
		 */
		readonly resolve?: (
			token: string,
			tool: string,
			args: Record<string, unknown>,
			signal?: AbortSignal,
			fetcher?: typeof fetch,
		) => Promise<Record<string, unknown>>;
	};
};

/** A search provider has no tool of its own to call. */
const noTools = async (): Promise<McpResult> => ({ text: "It has no tools: web_search uses it.", isError: true });

export const REST_APIS = {
	gmail: {
		service: "Gmail",
		auth: "oauth",
		client: "google",
		url: "https://gmail.googleapis.com/gmail/v1/users/me",
		required: ["https://www.googleapis.com/auth/gmail.readonly"],
		scopes: [
			"https://www.googleapis.com/auth/gmail.readonly",
			"https://www.googleapis.com/auth/gmail.send",
			"https://www.googleapis.com/auth/gmail.modify",
		],
		tools: GMAIL_TOOLS,
		account: { tool: "get_profile", field: "emailAddress" },
		read: gmailCall,
		write: gmailWriteCall,
	},
	calendar: {
		service: "Google Calendar",
		auth: "oauth",
		client: "google",
		url: "https://www.googleapis.com/calendar/v3",
		required: ["https://www.googleapis.com/auth/calendar.readonly"],
		scopes: ["https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar.events"],
		tools: CALENDAR_TOOLS,
		account: { tool: "get_profile", field: "email" },
		read: (token, tool, args, signal, fetcher) => calendarCall(token, tool, args, signal, fetcher),
		write: (token, tool, args, signal, fetcher, _files, key) =>
			calendarWriteCall(token, tool, args, signal, fetcher, key),
		idempotent: CALENDAR_WRITES,
		drafts: { words: calendarDraft, editable: calendarEditable, expand: calendarExpand },
	},
	contacts: {
		service: "Google Contacts",
		auth: "oauth",
		client: "google",
		url: "https://people.googleapis.com/v1",
		required: ["https://www.googleapis.com/auth/contacts.readonly", "https://www.googleapis.com/auth/userinfo.email"],
		scopes: [
			"https://www.googleapis.com/auth/contacts.readonly",
			"https://www.googleapis.com/auth/contacts.other.readonly",
			"https://www.googleapis.com/auth/contacts",
			"https://www.googleapis.com/auth/userinfo.email",
		],
		tools: CONTACTS_TOOLS,
		account: { tool: "get_profile", field: "email" },
		read: (token, tool, args, signal, fetcher) => contactsCall(token, tool, args, signal, fetcher),
		write: (token, tool, args, signal, fetcher) => contactsWriteCall(token, tool, args, signal, fetcher),
		idempotent: CONTACTS_IDEMPOTENT,
		drafts: { words: contactsDraft, editable: contactsEditable, expand: contactsExpand },
	},
	drive: {
		service: "Google Drive",
		auth: "oauth",
		client: "google",
		url: "https://www.googleapis.com/drive/v3",
		required: ["https://www.googleapis.com/auth/drive.readonly"],
		scopes: [
			"https://www.googleapis.com/auth/drive.readonly",
			"https://www.googleapis.com/auth/drive.file",
			"https://www.googleapis.com/auth/spreadsheets",
			"https://www.googleapis.com/auth/documents",
			"https://www.googleapis.com/auth/drive",
		],
		tools: DRIVE_TOOLS,
		account: { tool: "get_profile", field: "email" },
		read: driveCall,
		write: (token, tool, args, signal, fetcher, _files, key) => driveWriteCall(token, tool, args, signal, fetcher, key),
		idempotent: DRIVE_IDEMPOTENT,
		drafts: { words: driveDraft, editable: driveEditable, expand: driveExpand },
	},
	slack: {
		service: "Slack",
		auth: "oauth",
		client: "slack",
		url: "https://slack.com/api",
		required: ["channels:read", "groups:read", "channels:history", "groups:history", "users:read"],
		scopes: [
			"channels:read",
			"groups:read",
			"channels:history",
			"groups:history",
			"users:read",
			"im:read",
			"mpim:read",
			"im:history",
			"mpim:history",
			"search:read",
			"chat:write",
			"reactions:write",
			"files:read",
		],
		tools: SLACK_TOOLS,
		account: { tool: "whoami", field: "handle" },
		read: (token, tool, args, signal, fetcher) => slackCall(token, tool, args, signal, fetcher),
		write: (token, tool, args, signal, fetcher) => slackWriteCall(token, tool, args, signal, fetcher),
		idempotent: SLACK_IDEMPOTENT,
		drafts: {
			words: slackDraft,
			editable: slackEditable,
			binds: slackBinds,
			expand: slackExpand,
			resolve: (token, tool, args, signal, fetcher) => slackResolve(token, tool, args, signal, fetcher),
		},
	},
	brave: {
		service: "Brave Search",
		auth: "key",
		url: BRAVE_URL,
		host: BRAVE_HOST,
		gapMs: BRAVE_GAP_MS,
		account: "API key",
		tools: [],
		check: braveCheck,
		search: braveSearch,
		read: noTools,
		write: noTools,
	},
} as const satisfies Record<string, RestApi>;

export type RestApiName = keyof typeof REST_APIS;

export function restApiNamed(name: string): RestApiName | undefined {
	return Object.hasOwn(REST_APIS, name) ? (name as RestApiName) : undefined;
}

/** The built-in API `name` when it is a search provider: one that takes a key and searches with it. */
export function searchApiNamed(name: string | undefined): KeyRestApi | undefined {
	const api = name === undefined ? undefined : restApiNamed(name);
	const found: RestApi | undefined = api === undefined ? undefined : REST_APIS[api];
	return found?.auth === "key" ? found : undefined;
}
