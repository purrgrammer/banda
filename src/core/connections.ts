/**
 * Connections (DESIGN.md "Connections"): what an agent may use beyond its box. A connection is a definition banda ships
 * (`definitions.ts`, read from the release) or a server the owner added by address (a record in `Connected`), never a
 * file in the workspace. A remote server is called by the daemon outside the box, with the credentials it keeps in
 * `auth/`; its definition says which of its tools only read, every other tool is a write, a draft the owner approves,
 * and a tool it names under a floor class asks every time.
 *
 * The store holds what this home chose: the tools a server listed for a version of its definition, the accounts signed
 * in to each (an account is one sign-in, named by what the service calls the owner), and the owner's switches: per tool,
 * and per agent and account. Credentials never enter it: they live in `auth/connections/<connection>/<account>/`, bound
 * to the URL they were given for, so a changed URL never carries them along. The store is the truth of which accounts
 * exist: credentials it does not name are a sign-in that did not finish, or a sign-out that did, and are forgotten.
 */

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { defineDoc, type JsonObject, type Tx } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { Accepted, AGENT_NAME, type Agent, agentPath, frontmatter, LEAD, parseAgent } from "./agents.ts";
import { shippedDefinition, shippedDefinitions } from "./definitions.ts";
import { type DefinedFloor, FLOORS, type Floor } from "./floor.ts";
import { SHIPPED_AS_FILES } from "./format-connections-added.ts";
import { harnessToolsOf } from "./harness.ts";
import { CLIENTS, clientNamed, type OAuthClient, type OAuthServer, type Pending, type Tokens } from "./oauth.ts";
import { type ObjectKinds, parseObjects, plainLine } from "./objects.ts";
import { REST_APIS, type RestApi, type RestApiName, restApiNamed } from "./rest.ts";
import { DEFAULT_SEARCH, SEARCH_NAME } from "./search-names.ts";
import type { Said } from "./tool-kinds.ts";

/** What a definition banda ships may weigh. */
export const MAX_DEFINITION_BYTES = 64 * 1024;

/** How the daemon signs in to a remote server: not at all, with a key the owner types, or with OAuth. */
export type AuthKind = "none" | "key" | "oauth";

/**
 * A local server's command, as its record keeps it: what the daemon runs on this computer and the names of the
 * environment variables it is given. A secret's value is kept beside the credentials
 * (`auth/servers/<connection>/env.json`), never in the store; a value the owner said is not secret is `shown`, here.
 */
export type LocalCommand = {
	readonly command: string;
	readonly args: readonly string[];
	/** Every variable's name, sorted. */
	readonly env: readonly string[];
	/** The values of the variables that are not secret, by name; every other one of `env` is a secret. */
	readonly shown?: { readonly [name: string]: string };
};

/** A local command's copy, as a record or a connection holds it. */
export const localCommandOf = (local: LocalCommand) => ({
	command: local.command,
	args: [...local.args],
	env: [...local.env],
	...(local.shown === undefined || Object.keys(local.shown).length === 0 ? {} : { shown: { ...local.shown } }),
});

/**
 * A connection, as its definition or record says: a remote server, called at its `url`, or a local one the owner
 * gave by its command, run by the daemon (`local`). One or the other, never both.
 */
export type Connection = RemoteConnection | LocalConnection;

/** A connection whose server is elsewhere, at its address. */
export type RemoteConnection = ConnectionBase & {
	/** The server's URL, called by the daemon. */
	readonly url: string;
	/** A built-in daemon REST adapter, whose API does not speak MCP. */
	readonly api?: RestApiName;
	readonly local?: undefined;
};

/** A connection whose server is a command the daemon runs on this computer, with the owner's access. Never signed in to. */
export type LocalConnection = ConnectionBase & {
	readonly local: LocalCommand;
	readonly url?: undefined;
	readonly api?: undefined;
	readonly auth: "none";
};

type ConnectionBase = {
	readonly name: string;
	/** The service, as the owner calls it: "your calendar", "Linear". */
	readonly service: string;
	readonly auth: AuthKind;
	/** Uncurated remote tools ask every time; only owner-declared reads bypass approval. */
	readonly ask?: "always";
	/**
	 * The client the daemon signs in as, for a server that lets no app register itself (`auth: oauth` only). A public
	 * id: it names the app, proves nothing alone, and a sign-in with it is by code when the server offers that.
	 */
	readonly client?: string;
	/**
	 * The scopes a new account asks for unless the owner chooses others, as the file says: never what the server
	 * advertises it could grant. With every scope `needs` names, it is what an account may ask for (`ceilingOf`).
	 */
	readonly scopes?: readonly string[];
	/**
	 * The scope each tool always needs, as the file says (a ```json block, `{"needs": {tool: [scope, …]}}`): any one of
	 * those listed will do. The app shows a tool the sign-in was not given one for as needing it.
	 */
	readonly needs?: { readonly [tool: string]: readonly string[] };
	/**
	 * When a tool only reads for some arguments (one tool that runs many routes): a rule each, written in `reads` as
	 * `tool(arg=value)`. A call whose argument is exactly that string runs as a read; any other asks. No prefixes: a
	 * server may route `resolve-and-settle` or `resolve/../settle` elsewhere, which a prefix would let run unasked.
	 */
	readonly readsWhen?: { readonly [tool: string]: readonly ReadRule[] };
	/** The tools the agent says only read: they run when called. Every other tool of a remote server is a write. */
	readonly reads: readonly string[];
	/** Tools on the floor, by tool: they ask every time, whatever was allowed ahead. */
	readonly floors: { readonly [tool: string]: Floor };
	/**
	 * How the daemon learns whom a sign-in is for, once, right after it: a read tool of the server, called with no
	 * arguments, and the field of its JSON answer that names the owner there (`account: get_me.login`). Without it each
	 * sign-in is an account of its own, numbered.
	 */
	readonly account?: { readonly tool: string; readonly field: string };
	/** The things it names that the app draws as cards (DESIGN.md "Connections", objects), by kind. */
	readonly objects?: ObjectKinds;
	/** What it lets the band do, in a line for the owner: a definition banda ships says it. */
	readonly about?: string;
	/** Its tools in groups, in order, as a definition says: a tool in none goes by its name. */
	readonly groups?: { readonly [group: string]: readonly string[] };
	/** What its tools do, in the owner's words, as a definition says: a tool with none goes by its name. */
	readonly words?: { readonly [tool: string]: string };
	/** The access the owner chooses among before signing in, in words: a definition banda ships says them. */
	readonly access?: Access;
};

/**
 * The access an owner chooses for a connection before signing in: the words for the scopes every account asks for
 * (`required`, a built-in API's), each choice with the scopes it stands for, and what changing access means.
 */
export type Access = {
	readonly required?: string;
	readonly choices: readonly { readonly label: string; readonly note?: string; readonly scopes: readonly string[] }[];
	readonly note: string;
};

/** One argument and the one string it is: a call whose argument is exactly that only reads. */
export type ReadRule = { readonly arg: string; readonly value: string };

/** A rule in a `reads` list, `tool(arg=value)`: its value printable ASCII, no spaces or parentheses. */
const RULE = /^([A-Za-z0-9_.-]{1,64})\(([A-Za-z0-9_]{1,64})=([\x21-\x27\x2a-\x7e]{1,200})\)$/;

/** Whether `args` match one of `rules`: the named argument, at the top, is a string equal to the rule's value. */
export function readsFor(rules: readonly ReadRule[] | undefined, args: unknown): boolean {
	if (rules === undefined || typeof args !== "object" || args === null) return false;
	return rules.some((rule) => (args as { [arg: string]: unknown })[rule.arg] === rule.value);
}

/** Why the owner's record of a command a shipped name stands in front of is not added again: on its row, and to an add of its command. */
export const COMMAND_BEHIND = "To use it again, forget it, then add its command as a new server.";

/** Why an address is not one banda reaches: said wherever one is given. */
export const ADDRESS_REFUSED = "Use an HTTPS server address, or HTTP on localhost, without credentials or a fragment.";

/** Whether `url` may be a remote server's: https, or http on this machine. */

export function remoteUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname);
		return (
			!parsed.username &&
			!parsed.password &&
			!parsed.hash &&
			(parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback))
		);
	} catch {
		return false;
	}
}

type ParsedConnection = { readonly connection: Connection } | { readonly errors: readonly string[] };

const nameError = (name: string) =>
	`"${name}" is not a connection name: use lowercase letters, digits and dashes, such as "calendar"`;

/**
 * What a connection says, before the checks across its fields: from a definition banda ships (`definitions.ts`), whose
 * schema has checked each field's shape already, or from a server's record.
 */
export type ConnectionFields = {
	readonly words?: { readonly [tool: string]: string };
	readonly service: string | undefined;
	readonly url: string | undefined;
	/** A local server's command: given instead of a url, by the owner alone. */
	readonly local?: LocalCommand;
	readonly api?: string | undefined;
	readonly auth?: string | undefined;
	readonly ask?: string | undefined;
	readonly client?: string | undefined;
	readonly scopes?: readonly string[];
	/** The read and the field of its answer that name the account: `get_me.login`. */
	readonly account?: string | undefined;
	readonly reads: readonly string[];
	readonly floors: { readonly [floor in DefinedFloor]?: readonly string[] };
	readonly needs?: { readonly [tool: string]: readonly string[] };
	readonly objects?: unknown;
	readonly about?: string;
	readonly groups?: { readonly [group: string]: readonly string[] };
	readonly access?: Access;
};

/**
 * The connection `fields` say, or every problem with them, each saying what to write instead: the checks a schema
 * cannot say (a built-in's client and scopes within its registry's ceiling, a read that is not also on a floor, the
 * kinds' templates and paths, an access choice within what an account may ask for).
 */
export function connectionOf(name: string, fields: ConnectionFields): ParsedConnection {
	const errors: string[] = [];
	if (!AGENT_NAME.test(name)) errors.push(nameError(name));
	const service = fields.service ?? "";
	if (service === "") errors.push(`add "service:", the service as the owner calls it, such as "your calendar"`);
	const { url, client, scopes } = fields;
	const apiName = fields.api;
	const api = apiName === undefined ? undefined : restApiNamed(apiName);
	const builtIn: RestApi | undefined = api === undefined ? undefined : REST_APIS[api];
	const local = fields.local;
	if (local !== undefined) {
		if (url !== undefined) errors.push("a server is reached at its url or run by its command, not both");
		if (fields.objects !== undefined || fields.account !== undefined || apiName !== undefined)
			errors.push("a server run by its command has no objects, account or built-in API");
		if ((fields.auth ?? "none") !== "none") errors.push("a server run by its command is never signed in to");
		if (local.command.trim() === "") errors.push("give the command that runs the server");
		if (Object.keys(local.shown ?? {}).some((variable) => !local.env.includes(variable)))
			errors.push("a shown value is of a variable the command is given");
	} else if (url === undefined) errors.push('add "url:", the server\'s address');
	else if (!remoteUrl(url)) errors.push(`"url: ${url}" is not an https address`);
	if (apiName !== undefined && (builtIn === undefined || url !== builtIn.url))
		errors.push(
			`a built-in API is one of ${Object.entries(REST_APIS)
				.map(([name, { url }]) => `"${name}" at ${url}`)
				.join(", ")}`,
		);
	const auth = fields.auth ?? "none";
	if (auth !== "none" && auth !== "key" && auth !== "oauth")
		errors.push(`"auth: ${auth}": use none, key (the owner types one in) or oauth (the owner signs in)`);
	const ask = fields.ask;
	if (ask !== undefined && ask !== "always")
		errors.push('"ask: always" is for a remote connection whose non-read tools must ask every time');
	if (builtIn?.auth === "key" && (auth !== "key" || fields.account !== undefined))
		errors.push(`${builtIn.service} takes a key the owner types in: write "auth: key", and no "account"`);
	// the setting names a search provider by its connection: the default's name is no connection's, and a provider's
	// fits what the setting can hold
	if (name === DEFAULT_SEARCH)
		errors.push(`"${DEFAULT_SEARCH}" is web search's default engine, never a connection: give it another name`);
	else if (builtIn?.auth === "key" && !new RegExp(SEARCH_NAME).test(name))
		errors.push(
			`a search provider is named in at most 41 characters, so web search can be set to it: use a shorter name`,
		);
	if (
		builtIn?.auth === "oauth" &&
		(auth !== "oauth" ||
			client !== builtIn.client ||
			scopes === undefined ||
			!builtIn.required.every((scope) => scopes.includes(scope)) ||
			!scopes.every((scope) => (builtIn.scopes as readonly string[]).includes(scope)) ||
			new Set(scopes).size !== scopes.length)
	)
		errors.push(
			`${builtIn.service} uses OAuth client "${builtIn.client}", asks for ${builtIn.required.join(" and ")}, and may add ${builtIn.scopes
				.filter((scope) => !(builtIn.required as readonly string[]).includes(scope))
				.join(" or ")}`,
		);
	if (auth !== "oauth" && (client !== undefined || scopes !== undefined))
		errors.push(`"client" and "scopes" are for a server the owner signs in to: add "auth: oauth" or drop them`);
	if (client !== undefined && clientNamed(client) === undefined && !/^[\w.-]{1,200}$/.test(client))
		errors.push(`"client: ${client}" is not a client id: letters, digits, dots, dashes and underscores`);
	for (const scope of scopes ?? [])
		if (!/^[\x21\x23-\x5b\x5d-\x7e]{1,200}$/.test(scope)) errors.push(`"${scope}" is not a scope`);
	const accountRead = fields.account;
	const accountParts =
		accountRead === undefined ? undefined : /^([A-Za-z0-9_.-]{1,64})\.([A-Za-z0-9_]{1,64})$/.exec(accountRead);
	if (accountRead !== undefined && (accountParts === null || accountParts === undefined))
		errors.push(
			`"account: ${accountRead}" is a read tool and the field naming you in its answer, such as get_me.login`,
		);
	if (accountRead !== undefined && auth === "none")
		errors.push(`"account" is for a server the owner signs in to: drop it`);
	const reads: string[] = [];
	const readsWhen: { [tool: string]: ReadRule[] } = {};
	for (const item of fields.reads) {
		const rule = RULE.exec(item);
		if (rule === null) {
			if (/[()=]/.test(item))
				errors.push(
					`"${item}" is not a read: write a tool's name, or tool(arg=value) with the exact value it reads for`,
				);
			else reads.push(item);
			continue;
		}
		const [, tool = "", arg = "", value = ""] = rule;
		if (value.endsWith("*")) {
			errors.push(`"${item}": a rule names the exact value it reads for, not a prefix`);
			continue;
		}
		readsWhen[tool] = [...(readsWhen[tool] ?? []), { arg, value }];
	}
	for (const tool of Object.keys(readsWhen))
		if (reads.includes(tool)) errors.push(`"${tool}" is a read already: drop its rules, or its name`);
	const floors: { [tool: string]: Floor } = {};
	for (const floor of FLOORS)
		for (const tool of fields.floors[floor] ?? []) {
			if (floors[tool] !== undefined) errors.push(`"${tool}" is under two floors`);
			floors[tool] = floor;
			if (reads.includes(tool)) errors.push(`"${tool}" is a read and on the floor: a read sends nothing, so drop one`);
			if (readsWhen[tool] !== undefined)
				errors.push(`"${tool}" reads for some arguments and is on the floor: it asks every time, so drop its rules`);
		}
	const grouped = Object.values(fields.groups ?? {}).flat();
	for (const tool of new Set(grouped.filter((tool, index) => grouped.indexOf(tool) !== index)))
		errors.push(`"${tool}" is in two groups: keep it in one`);
	const needs = fields.needs;
	let objects: ObjectKinds | undefined;
	if (fields.objects !== undefined) {
		const isRead = (tool: string, args: { readonly [arg: string]: unknown }) =>
			reads.includes(tool) || readsFor(readsWhen[tool], args);
		const found = parseObjects(fields.objects, isRead);
		if ("errors" in found) errors.push(...found.errors);
		else objects = found.objects;
		if (url === undefined) errors.push(`"objects" are for a server elsewhere, read with its "url"`);
	}
	if (needs !== undefined && auth !== "oauth") errors.push(`"needs" is for a server the owner signs in to`);
	if (needs !== undefined && builtIn?.auth === "oauth") {
		const allowed: readonly string[] = builtIn.scopes;
		const beyond = [...new Set(Object.values(needs).flat())].filter((scope) => !allowed.includes(scope));
		if (beyond.length > 0)
			errors.push(`${builtIn.service}'s tools may need only ${allowed.join(", ")}: drop ${beyond.join(", ")}`);
	}
	const access = fields.access;
	if (access !== undefined) {
		const ceiling = ceilingOf({
			...(scopes === undefined ? {} : { scopes }),
			...(needs === undefined ? {} : { needs }),
		});
		for (const choice of access.choices)
			for (const scope of choice.scopes)
				if (ceiling === undefined || !ceiling.includes(scope))
					errors.push(`the access choice "${choice.label}" asks for ${scope}, which no account of it may ask for`);
		if (access.required !== undefined && builtIn === undefined)
			errors.push("a required access is the scopes every account asks for, which only a built-in API has");
	}
	if (errors.length > 0 || (url === undefined && local === undefined)) return { errors };
	const reached =
		local !== undefined
			? { local: localCommandOf(local), auth: "none" as const }
			: { url: url as string, ...(api === undefined ? {} : { api }), auth: auth as AuthKind };
	return {
		connection: {
			name,
			service,
			...reached,
			...(ask === "always" ? { ask: "always" as const } : {}),
			...(client === undefined ? {} : { client }),
			...(scopes === undefined ? {} : { scopes }),
			...(needs === undefined ? {} : { needs }),
			...(fields.groups === undefined ? {} : { groups: fields.groups }),
			...(fields.words === undefined ? {} : { words: fields.words }),
			...(objects === undefined ? {} : { objects }),
			...(Object.keys(readsWhen).length === 0 ? {} : { readsWhen }),
			reads,
			floors,
			...(accountParts === null || accountParts === undefined
				? {}
				: { account: { tool: accountParts[1] ?? "", field: accountParts[2] ?? "" } }),
			...(fields.about === undefined ? {} : { about: fields.about }),
			...(access === undefined ? {} : { access }),
		},
	};
}

/** A connection's `reads` as written: its tools' names, then its rules. */
export const readItems = (connection: Connection): string[] => [
	...connection.reads,
	...Object.entries(connection.readsWhen ?? {}).flatMap(([tool, rules]) =>
		rules.map((rule) => `${tool}(${rule.arg}=${rule.value})`),
	),
];

/** A tool as a server listed it when it was connected: what the model is offered, fixed until it is listed again. */
export type Listed = {
	/**
	 * Which listing of the tool this is, from `versions`: what a draft and a permission are bound to. A listing kept
	 * from before listings were numbered has none, and stays so while the same definition lists it again: read it
	 * through `listingOf`.
	 */
	generation?: number;
	description: string;
	schema: JsonObject;
	/** The server's own word that it only reads, shown, never trusted. */
	readOnlyHint?: boolean;
	/** The server's own word that it can destroy something: it is at least a write. */
	destructiveHint?: boolean;
};

/** An account: one sign-in to a connection, as the store knows it. */
export type Account = {
	/** What the service calls the owner, as read once after sign-in ("bandarra"); numbered when it says nothing. */
	id: string;
	/** The name of an account its server did not name: from its host until the owner chooses another. */
	label?: string;
	/** Each completed sign-in is a distinct generation, even when the same ID returns at the same time. */
	generation?: string;
	/** When it was signed in, and last signed in again. */
	at: number;
};

/**
 * A server the owner added by address: what the daemon stores in the commit that takes the owner's choice, and all of
 * what connects to it. Its reads are an overlay (`OwnerReads`), as on any connection; its credentials stay with its
 * accounts. `version` moves with each change to it.
 */
export type Server = RemoteServer | LocalServer;

/** A server the owner added by its address. */
export type RemoteServer = {
	service: string;
	url: string;
	auth: AuthKind;
	client?: string;
	scopes?: string[];
	version: number;
	at: number;
};

/**
 * A server the owner added by its command: run by the daemon on this computer, never signed in to. Its environment's
 * names, and the values the owner said are not secret: a secret's value is kept as credentials are (`keepServerEnv`).
 */
export type LocalServer = {
	service: string;
	auth: "none";
	local: { command: string; args: string[]; env: string[]; shown?: { [name: string]: string } };
	version: number;
	at: number;
};

/** The tools the owner said only read, on top of what the connection's definition says; its version is its own. */
export type OwnerReads = { tools: string[]; version: number };

/**
 * What the connections hold: for each, the tools its server listed and for which version of its definition, and when;
 * the tools the owner switched off, by the name the model knows them by; the accounts signed in, by connection and by
 * key (the folder their credentials are in); and which accounts each agent may use, by agent and connection.
 */
export type ConnectedValue = {
	/** Monotonic revocation generation: an in-flight read cannot survive revoke/regrant (ABA). */
	epoch: number;
	connections: {
		[name: string]: {
			version: string;
			tools: { [tool: string]: Listed };
			/** The server's own notes about its tools, as it gave them when first listed for this file. */
			notes?: string;
			/** The tool whose description carries them, chosen then: they never move to another. */
			notesOn?: string;
			/**
			 * Carried over from an earlier build's definition. Its next listing accepts the current shapes and notes;
			 * a newly listed tool waits for the owner.
			 */
			due?: true;
			at: number;
		};
	};
	/**
	 * Tools off, by the model's name for them, and why: `owner`, the owner switched it off, kept by name across versions;
	 * `waiting`, a tool the server listed alone, waiting for the owner. A definition that comes to name a waiting tool
	 * switches it on; the owner switching it, on or off, settles it.
	 */
	off: { [tool: string]: "owner" | "waiting" };
	accounts: { [connection: string]: { [account: string]: Account } };
	on: { [agent: string]: { [connection: string]: string[] } };
	/** Owner-managed anonymous connections have explicit agent switches, not invented accounts. */
	public: { [connection: string]: string[] };
	/** The connections banda ships that the owner added in this home, and when: its definition is banda's. */
	added: { [connection: string]: { at: number } };
	/** The servers the owner added by address, one record each; never a file, never written by anything in the box. */
	servers: { [connection: string]: Server };
	/** The owner's reads over a connection's definition; they outlive its versions and go when the connection does. */
	reads: { [connection: string]: OwnerReads };
	/** The last version given to a record, overlay or listed tool: never reused after removal. */
	versions: number;
};

/** What a home's connections are before anything is connected. */
export const emptyConnected = (): ConnectedValue => ({
	epoch: 0,
	connections: {},
	off: {},
	accounts: {},
	on: {},
	public: {},
	added: {},
	servers: {},
	reads: {},
	versions: 0,
});

/** A version 1 to 3 doc as any build wrote it: what came later may be missing, and the shapes `connectedBefore4` names. */
type OldConnected = Partial<Omit<ConnectedValue, "connections" | "off">> & {
	connections?: { [name: string]: ConnectedValue["connections"][string] | OldListing };
	off?: { [tool: string]: ConnectedValue["off"][string] | true };
};

/** A listing 0.1.0-alpha.8 or earlier kept: bound to the hash of the connection's accepted file, as `version` is now. */
type OldListing = Omit<ConnectedValue["connections"][string], "version"> & { sha: string };

/**
 * A doc any earlier version holds, in version 4: each field it lacks as `initial` has it, a listing's `sha` as its
 * `version` (the definition it was listed for; it differs from every definition now, so it is listed again), and a tool
 * switched off as `true`, which only the owner could do then, as the owner's.
 */
export function connectedBefore4(old: OldConnected): ConnectedValue {
	const connections: ConnectedValue["connections"] = {};
	for (const [name, listing] of Object.entries(old.connections ?? {})) {
		if ("sha" in listing) {
			const { sha, ...rest } = listing;
			connections[name] = { ...rest, version: sha };
		} else connections[name] = listing;
	}
	const off: ConnectedValue["off"] = {};
	for (const [tool, why] of Object.entries(old.off ?? {})) off[tool] = why === true ? "owner" : why;
	return { ...emptyConnected(), ...old, connections, off };
}

/** What is connected and who may use it. */
export const Connected = defineDoc<ConnectedValue>({
	kind: "banda.connections",
	// 2: owner-managed anonymous connections keep their agent switches in `public`; a version 1 doc had none
	// 3: a server may be a command run on this computer (`LocalServer`); a version 2 doc holds only addresses, as they are
	// 4: every field `initial` has; a doc 0.1.0-alpha.8 or earlier wrote (version 2, or 3 once a later start failed on
	// it) lacks `added`, `servers`, `reads` and `versions`, binds a listing to its file's hash as `sha`, and switches a
	// tool off as `true`
	version: 4,
	scope: "session",
	initial: emptyConnected,
	migrate: (value) => connectedBefore4(value as unknown as OldConnected),
	checkpointWhen: () => true,
});

/**
 * What the owner set each connection's tool to, by the model's name for it, beside its switch (`off` in `Connected`).
 * Only what narrows: Ask, or Always ask. A tool with none is as its kind says; Allow is the absence of one, so nothing
 * here can ever widen what a definition says. Kept by name across versions, like a switch, and gone with the connection.
 */
export type ToolSettingsValue = { set: { [tool: string]: "ask" | "always" } };

export const ToolSettings = defineDoc<ToolSettingsValue>({
	kind: "banda.tool-settings",
	version: 1,
	scope: "session",
	initial: () => ({ set: {} }),
	checkpointWhen: () => true,
});

/** An account's key, the folder its credentials are in: its id, lowercase, or a hash of it when it is not a name. */
export function accountKey(id: string): string {
	const lower = id.normalize("NFC").toLowerCase().trim().replace(/\s+/g, "-");
	return /^[a-z0-9][a-z0-9._@+-]{0,99}$/.test(lower) && !lower.includes("..")
		? lower
		: `a-${createHash("sha256").update(id).digest("hex").slice(0, 16)}`;
}

/** The id of a sign-in whose server did not say whom it is for: a handle for banda's keys, never a name. */
export const numberedAccount = (n: number) => `account ${n}`;

/** Whether a name reads as such a number, which says nothing about the account. */
export const readsNumbered = (name: string) => /^account \d+$/i.test(name);

type Named = Pick<Account, "id" | "label">;

/** An account as the owner and the model read it: its name when it has one, "@bandarra", or an address as it is. */
export const accountLabel = (account: Named) =>
	account.label ?? (/[@\s]/.test(account.id) ? account.id : `@${account.id}`);

/** A name as names are compared: "@Work", "work" and " WORK " are one name. */
export const nameForm = (name: string) => plainLine(name).replace(/^@/, "").toLowerCase();

/**
 * Which of `keys` goes by `asked`: what the model or the owner reads it as, or the id a watch's file keeps because a
 * rename does not change it. Never its key: that is banda's own, and an owner's name may spell one.
 */
export function accountNamed(
	known: { readonly [key: string]: Named },
	keys: readonly string[],
	asked: string,
): string | undefined {
	const wanted = nameForm(asked);
	return keys.find((key) => {
		const account = known[key];
		return account !== undefined && (nameForm(accountLabel(account)) === wanted || nameForm(account.id) === wanted);
	});
}

/**
 * The name a new account of the server at `url` goes by when its server does not say whose it is: the server's host,
 * then "host 2", "host 3", the first that none of `accounts` is called, so accounts can always be told apart.
 */
export function defaultAccountLabel(url: string, accounts: readonly Named[]): string {
	const host = new URL(url).hostname;
	const taken = new Set(accounts.map((account) => nameForm(accountLabel(account))));
	let label = host;
	for (let n = 2; taken.has(nameForm(label)); n++) label = `${host} ${n}`;
	return label;
}

/** Whether connection `connection` is signed in to: its tools act as one of its accounts. */
export const signsIn = (connection: Pick<Connection, "auth">) => connection.auth !== "none";

/** Whether agent `agent`'s file lets it use connection `name`: it names it, or it is the lead, which may use any. */
export const mayUse = (agent: Pick<Agent, "id" | "connections">, name: string) =>
	agent.id === LEAD || (agent.connections ?? []).includes(name);

/** An optional owner-managed restriction on anonymous access, in addition to the agent's file. */
export async function publicOn(tx: Tx, agent: string, name: string): Promise<boolean> {
	const entries = (await tx.doc(Connected)).public;
	const allowed = Object.hasOwn(entries, name) ? entries[name] : undefined;
	return allowed === undefined || allowed.includes(agent);
}

/** The accounts of connection `name` agent `agent` may use now: switched on, and still signed in. Reads only. */
export async function accountsOn(tx: Tx, agent: string, name: string): Promise<string[]> {
	const doc = await tx.doc(Connected);
	const known = doc.accounts?.[name] ?? {};
	return [...new Set(doc.on?.[agent]?.[name] ?? [])].filter((key) => known[key] !== undefined).sort();
}

/**
 * The connections whose tools need an `account` argument to tell their accounts apart, with what a model calls them: a
 * connection some active agent has more than one account of. One tool set per connection serves every agent, so the
 * argument is offered to each once one of them needs it; an agent with one account may leave it out. Reads only.
 */
export async function multiAccount(tx: Tx): Promise<{ [connection: string]: string[] }> {
	const doc = await tx.doc(Connected);
	const found: { [connection: string]: string[] } = {};
	for (const [agent, connections] of Object.entries(doc.on ?? {})) {
		if (!(await activeAgent(tx, agent))) continue;
		for (const name of Object.keys(connections))
			if ((await accountsOn(tx, agent, name)).length > 1)
				found[name] = Object.values(doc.accounts?.[name] ?? {})
					.map(accountLabel)
					.sort();
	}
	return found;
}

/** Whether agent `id`'s accepted file says it is active. Reads only. */
async function activeAgent(tx: Tx, id: string): Promise<boolean> {
	const file = (await tx.doc(Accepted)).files[agentPath(id)];
	if (file === undefined) return false;
	const parsed = parseAgent(id, file.text);
	return "agent" in parsed && parsed.agent.state === "active";
}

/** The version a definition or record has before the owner's overlay: what an allowed read does not move. */
export function definitionVersion(version: string): string;
export function definitionVersion(version: string | undefined): string | undefined;
export function definitionVersion(version: string | undefined): string | undefined {
	return version?.replace(/\.r\d+$/, "");
}

/**
 * The name the model knows a connection's tool by: stable, `<connection>__<tool>`, within a model's 64 characters. A name
 * that had to be cut or cleaned ends in a short hash of the whole, so two tools never come to share one.
 */
export function toolName(connection: string, tool: string): string {
	const cleaned = tool.replace(/[^A-Za-z0-9_-]/g, "_");
	const whole = `${connection}__${cleaned}`;
	if (cleaned === tool && whole.length <= 64) return whole;
	const hash = `_${createHash("sha256").update(`${connection}__${tool}`).digest("hex").slice(0, 8)}`;
	return `${whole.slice(0, 64 - hash.length)}${hash}`;
}

/** The connection a server's record is: every tool asks until the owner says it reads; its version is the record's. */
export function serverConnection(name: string, server: Server): Connection & { version: string } {
	if ("local" in server)
		return {
			name,
			service: server.service,
			local: localCommandOf(server.local),
			auth: "none",
			ask: "always",
			reads: [],
			floors: {},
			version: `s${server.version}`,
		};
	return {
		name,
		service: server.service,
		url: server.url,
		auth: server.auth,
		ask: "always",
		...(server.client === undefined ? {} : { client: server.client }),
		...(server.scopes === undefined ? {} : { scopes: [...server.scopes] }),
		reads: [],
		floors: {},
		version: `s${server.version}`,
	};
}

/**
 * `connection` with the owner's reads laid over it, in no way the definition's: a floor it names still asks, and a tool
 * a later definition names and does not read is a write it says it is, whatever the owner allowed before. Kept in the
 * store by name, so it returns if the definition stops naming it.
 */
function withOwnerReads(
	connection: Connection & { version: string },
	overlay: OwnerReads | undefined,
): Connection & { version: string } {
	if (overlay === undefined) return connection;
	const named = namedTools(connection);
	const reads = overlay.tools.filter(
		(tool) => connection.floors[tool] === undefined && (!named.has(tool) || connection.reads.includes(tool)),
	);
	const readsWhen = Object.fromEntries(
		Object.entries(connection.readsWhen ?? {}).filter(([tool]) => !reads.includes(tool)),
	);
	return {
		...connection,
		reads: [...new Set([...connection.reads, ...reads])],
		...(Object.keys(readsWhen).length === 0 ? {} : { readsWhen }),
		version: `${connection.version}.r${overlay.version}`,
	};
}

/**
 * What connection `name`'s definition says of its tools, as `classOf` needs it: a server the owner added says nothing
 * and asks every time; else as banda ships it.
 */
export function saidOf(name: string, connection: Connection, server: boolean): Said {
	if (server) return { reads: [], floors: {}, named: new Set(), ask: "always" };
	const base = shippedDefinition(name) ?? connection;
	return {
		reads: base.reads,
		...(base.readsWhen === undefined ? {} : { readsWhen: base.readsWhen }),
		floors: base.floors,
		named: namedTools(base),
		...(base.ask === undefined ? {} : { ask: base.ask }),
	};
}

/**
 * The connection `name` in effect: one banda ships, as this banda ships it, while the owner has it added; or a server
 * the owner added, from its record. Its `version` is a definition's hash or a record's counter, with the
 * owner's reads' own counter when they laid any over it. Reads only.
 */
export async function acceptedConnection(
	tx: Tx,
	name: string,
): Promise<(Connection & { version: string }) | undefined> {
	return connectionIn(await tx.doc(Connected), name);
}

/** Connection `name` in effect, as `doc` (`Connected`, from a commit or a snapshot) holds it; none when it is not. */
export function connectionIn(
	doc: Pick<ConnectedValue, "added" | "servers" | "reads">,
	name: string,
): (Connection & { version: string }) | undefined {
	const shipped = shippedDefinition(name);
	if (shipped !== undefined)
		return doc.added[name] === undefined ? undefined : withOwnerReads(shipped, doc.reads[name]);
	const server = doc.servers[name];
	return server === undefined ? undefined : withOwnerReads(serverConnection(name, server), doc.reads[name]);
}

/** The names of the connections in effect, sorted: the shipped ones added in this home and the servers the owner added. Reads only. */
export async function acceptedNames(tx: Tx): Promise<string[]> {
	return namesIn(await tx.doc(Connected));
}

/** `acceptedNames`, as `doc` (`Connected`, from a commit or a snapshot) holds them. */
export function namesIn(doc: Pick<ConnectedValue, "added" | "servers">): string[] {
	const shipped = shippedDefinitions();
	const added = Object.keys(doc.added).filter((name) => shipped.has(name));
	return [...added, ...Object.keys(doc.servers)].sort();
}

/**
 * A server an earlier version had and this one did not carry over: up to 0.1.0-alpha.8 a server was an accepted file,
 * `connections/<name>.md`, by its address (`url:`) or by a command the agent wrote (`command:`); since then a server is
 * only a record the owner added. `where` is the host the file's address reaches, as a server's is shown; `url` that
 * address, only when the add form would take it, else `refused` says why in the form's words; with no address it was
 * the agent's own server, which banda no longer runs. `service` is what the file called it, when it did; `signedIn`,
 * that accounts of it are kept; `agents`, the agents they were on for.
 */
export type EarlierServer = {
	readonly name: string;
	readonly where?: string;
	readonly url?: string;
	readonly refused?: string;
	readonly service?: string;
	readonly signedIn?: true;
	readonly agents?: readonly string[];
	/** Not a file: a server the owner added, under a name banda now ships as `behind` (its service). */
	readonly behind?: string;
};

const EARLIER_PATH = /^connections\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\.md$/;

/** Where an earlier version kept server `name`'s accepted file. */
export const earlierPath = (name: string) => `connections/${name}.md`;

/**
 * The servers an earlier version had that are not carried over, by name: an accepted `connections/<name>.md` of a
 * name that is none of a connection in use, by what the store holds alone: not one banda shipped as a file (each was
 * converted), not a shipped one the owner added, not a server record. Whether a definition loads today never enters,
 * so a connection in use is never one. Derived, never stored: one goes when its file does. What is true today only
 * says whether one can be added again: not under a name banda now ships (`today.shipped`, its service: whatever the
 * file held, connecting that one ends this server, and `refused` says so), nor at an address a connection already
 * has (`today.at`, its service). With them, the owner's records under a name banda now ships and the home has not
 * added (`behind`): no file, but shown and ended the same way.
 */
export function earlierServers(
	files: { readonly [path: string]: { readonly text?: unknown } },
	connected: Pick<ConnectedValue, "added" | "servers" | "accounts" | "on" | "public">,
	today: {
		readonly shipped: (name: string) => string | undefined;
		readonly at: (url: string) => string | undefined;
	} = { shipped: () => undefined, at: () => undefined },
): EarlierServer[] {
	const found: EarlierServer[] = [];
	for (const [path, file] of Object.entries(files)) {
		const name = EARLIER_PATH.exec(path)?.[1];
		if (
			name === undefined ||
			SHIPPED_AS_FILES.has(name) ||
			Object.hasOwn(connected.added ?? {}, name) ||
			Object.hasOwn(connected.servers ?? {}, name)
		)
			continue;
		const values = typeof file?.text === "string" ? frontmatter(file.text, [])?.values : undefined;
		const [url, service] = [values?.get("url"), values?.get("service")];
		const where = typeof url === "string" && url !== "" ? hostOf(url) : undefined;
		const held = heldUnder(connected, name);
		const named = typeof service === "string" && service.trim() !== "" ? service.trim().slice(0, 80) : undefined;
		const shipped = today.shipped(name);
		found.push({
			name,
			...(where === undefined ? {} : { where }),
			...(shipped !== undefined
				? { refused: endedByShipped(shipped, { service: named ?? shipped, own: false, ...held }) }
				: typeof url === "string" && url !== ""
					? refusedOrUrl(url, today)
					: {}),
			...(named === undefined ? {} : { service: named }),
			...held,
		});
	}
	// a definition banda ships stands in front of a record under its name: the record stays, shown as earlier, until the
	// owner forgets it or adds it again
	for (const [name, server] of Object.entries(connected.servers ?? {})) {
		const behind = today.shipped(name);
		if (behind === undefined || Object.hasOwn(connected.added ?? {}, name)) continue;
		found.push({
			name,
			...("url" in server
				? {
						...(hostOf(server.url) === undefined ? {} : { where: hostOf(server.url) as string }),
						...refusedOrUrl(server.url, today),
					}
				: { refused: COMMAND_BEHIND }),
			service: server.service,
			...heldUnder(connected, name),
			behind,
		});
	}
	return found.sort((a, b) => a.name.localeCompare(b.name));
}

/** What is kept under connection `name`: that it is signed in (by a sign-in or a key), and the agents it is on for. */
function heldUnder(
	connected: Pick<ConnectedValue, "accounts" | "on" | "public">,
	name: string,
): { signedIn?: true; agents?: string[] } {
	const signedIn = Object.keys(connected.accounts?.[name] ?? {}).length > 0;
	const agents = [
		...Object.entries(connected.on ?? {})
			.filter(([, on]) => (on[name]?.length ?? 0) > 0)
			.map(([agent]) => agent),
		...(connected.public?.[name] ?? []),
	];
	return {
		...(signedIn ? { signedIn: true as const } : {}),
		...(agents.length > 0 ? { agents: [...new Set(agents)].sort() } : {}),
	};
}

const refusedOrUrl = (...args: Parameters<typeof refusedAgain>): { url: string } | { refused: string } => {
	const refused = refusedAgain(...args);
	return refused === undefined ? { url: args[0] } : { refused };
};

/**
 * What connecting `service`, which banda now ships, does to what its name held before, in banda's words: an earlier
 * version's server, or a server the owner added themselves before banda shipped the name. Said wherever the add is
 * still ahead: on the row or the tile, in the dialog whose button adds the shipped one, and where a link to add the
 * earlier one again lands. `held`: what it was called, whether it was the owner's own record (`own`), and whether it
 * is signed in (by a sign-in or a key: an earlier version's file never said which, so the words hold for both).
 */
export const endedByShipped = (
	service: string,
	held: { readonly service: string; readonly own: boolean; readonly signedIn?: true },
) =>
	`${service} now comes with banda. Connecting it removes the ${held.own ? `${held.service} you added` : `earlier ${held.service}`}${held.signedIn === undefined ? "" : " and signs you out of it"}.`;

/** Why a server at `url` from an earlier version cannot be added again, in banda's words; undefined when it can. */
function refusedAgain(
	url: string,
	today: { readonly shipped: (name: string) => string | undefined; readonly at: (url: string) => string | undefined },
): string | undefined {
	if (!remoteUrl(url.trim())) return ADDRESS_REFUSED;
	const connected = today.at(new URL(url.trim()).toString());
	return connected === undefined ? undefined : `That address is already connected as ${connected}.`;
}

const hostOf = (url: string) => {
	try {
		return new URL(url.trim()).host;
	} catch {
		return undefined;
	}
};

/**
 * The tools connection `connection` names, so they come with its version, switched on: its reads and their rules, the
 * scopes' tools, the floors, the account's read, its kinds' reads and writes, and a built-in API's own tools. A tool a
 * server lists that its definition does not name waits for the owner.
 */
export function namedTools(connection: Connection): Set<string> {
	const named = new Set<string>([
		...connection.reads,
		...Object.keys(connection.readsWhen ?? {}),
		...Object.keys(connection.needs ?? {}),
		...Object.keys(connection.floors),
		...(connection.account === undefined ? [] : [connection.account.tool]),
		...(connection.api === undefined ? [] : REST_APIS[connection.api].tools.map((tool) => tool.name)),
	]);
	for (const kind of Object.values(connection.objects ?? {})) {
		for (const read of Object.values(kind.reads)) named.add(read.tool);
		for (const write of kind.writes ?? []) named.add(write.tool);
		for (const create of kind.creates ?? []) named.add(create.tool);
	}
	return named;
}

/** A connection's tool in effect: whose, its server's name for it, and whether it is a read or on the floor. */
export type InEffect = {
	readonly name: string;
	readonly connection: Connection & { version: string };
	readonly tool: string;
	readonly listed: Listed;
	readonly read: boolean;
	/** For a tool that only reads for some arguments: its rules (a call matching one runs as a read). */
	readonly readsWhen?: readonly ReadRule[];
	readonly floor?: Floor;
	/** The server's notes, carried by the one tool chosen when it was listed, so they reach the model once. */
	readonly notes?: string;
};

export const accountArg = (schema: JsonObject) =>
	(schema.properties as { [key: string]: unknown } | undefined)?.account === undefined ? "account" : "as_account";

export type ToolAuthority = {
	readonly connection: string;
	readonly tool: string;
	readonly version: string;
	readonly listing: number;
	readonly accountArg?: "account" | "as_account";
};

/** A listed tool's number. One never numbered is 0, which `versions` gives to none: listed anew, it takes a number. */
export const listingOf = (listed: Listed): number => listed.generation ?? 0;

export const toolAuthority = (tool: InEffect): ToolAuthority => ({
	connection: tool.connection.name,
	tool: tool.tool,
	version: definitionVersion(tool.connection.version),
	listing: listingOf(tool.listed),
	...(signsIn(tool.connection) ? { accountArg: accountArg(tool.listed.schema) } : {}),
});

export function sameToolAuthority(left: ToolAuthority | undefined, right: ToolAuthority | undefined): boolean {
	return left === undefined || right === undefined
		? left === right
		: left.connection === right.connection &&
				left.tool === right.tool &&
				left.version === right.version &&
				left.listing === right.listing &&
				left.accountArg === right.accountArg;
}

export async function validToolAuthority(tx: Tx, name: string, authority: ToolAuthority | undefined): Promise<boolean> {
	if (authority === undefined) return true;
	if (toolName(authority.connection, authority.tool) !== name) return false;
	const connection = await acceptedConnection(tx, authority.connection);
	const listed = (await tx.doc(Connected)).connections[authority.connection]?.tools[authority.tool];
	return (
		connection !== undefined &&
		listed !== undefined &&
		definitionVersion(connection.version) === authority.version &&
		listingOf(listed) === authority.listing &&
		(signsIn(connection) ? accountArg(listed.schema) : undefined) === authority.accountArg
	);
}

/**
 * Every connection tool in effect now: its connection on, listed for that very version, and not switched
 * off. Reads only.
 */
export async function connectionTools(tx: Tx): Promise<InEffect[]> {
	const { connections, off } = await tx.doc(Connected);
	const { set } = await tx.doc(ToolSettings);
	const found: InEffect[] = [];
	for (const name of await acceptedNames(tx)) {
		const connection = await acceptedConnection(tx, name);
		const listed = connections[name];
		if (connection === undefined || listed === undefined || listed.version !== connection.version) continue;
		for (const [tool, shape] of Object.entries(listed.tools).sort(([a], [b]) => a.localeCompare(b))) {
			const model = toolName(name, tool);
			if (off[model] !== undefined || found.some((other) => other.name === model)) continue;
			const reads = connection.reads.includes(tool) || connection.readsWhen?.[tool] !== undefined;
			// the owner's Ask on a read, or Always ask on anything, puts it on the floor; a definition's own floor stays
			const narrowed = set[model] === "always" || (set[model] === "ask" && reads);
			const floor = Object.hasOwn(connection.floors, tool)
				? connection.floors[tool]
				: narrowed
					? "owner"
					: connection.ask === "always" && !connection.reads.includes(tool)
						? "private"
						: undefined;
			const carried = tool === listed.notesOn ? listed.notes : undefined;
			found.push({
				name: model,
				connection,
				tool,
				listed: JSON.parse(JSON.stringify(shape)) as Listed,
				read: connection.reads.includes(tool) && !narrowed,
				...(connection.readsWhen?.[tool] !== undefined && !narrowed ? { readsWhen: connection.readsWhen[tool] } : {}),
				...(floor === undefined ? {} : { floor }),
				...(carried === undefined ? {} : { notes: carried }),
			});
		}
	}
	return found;
}

/** Tool `name` of the connection tools in effect now, if it is one. Reads only. */
export async function connectionTool(tx: Tx, name: string): Promise<InEffect | undefined> {
	if (!name.includes("__")) return undefined;
	return (await connectionTools(tx)).find((tool) => tool.name === name);
}

/** Whether the tool the model knows as `name` is in effect now, checked in the commit that starts a call. */
export async function inEffect(tx: Tx, name: string): Promise<boolean> {
	return (await connectionTools(tx)).some((tool) => tool.name === name);
}

/**
 * The tools an agent's file gives it beyond its own named ones: those of the connections it names (the lead: every
 * connection's), in effect now, and, for a connection signed in to, only while the owner switched at least one of its
 * accounts on for it. Reads only.
 */
export async function connectionToolsOf(tx: Tx, agent: Pick<Agent, "id" | "connections">): Promise<string[]> {
	const tools = await connectionTools(tx);
	const found: string[] = [];
	const has = new Map<string, boolean>();
	for (const tool of tools) {
		const name = tool.connection.name;
		if (!mayUse(agent, name)) continue;
		if (!signsIn(tool.connection) && !(await publicOn(tx, agent.id, name))) continue;
		if (signsIn(tool.connection)) {
			if (!has.has(name)) has.set(name, (await accountsOn(tx, agent.id, name)).length > 0);
			if (has.get(name) !== true) continue;
		}
		found.push(tool.name);
	}
	return [...found, ...(await harnessToolsOf(tx, agent.id))];
}

// Credentials, in `auth/connections/<connection>/<account>/`: the daemon's alone, owner-only files, written whole (a
// temp file, renamed).

/** An account's credentials, bound to the URL they were given for. */
export type Credentials = (
	| { readonly url: string; readonly key: string }
	| {
			readonly url: string;
			readonly oauth: { readonly server: OAuthServer; readonly client: OAuthClient; readonly tokens: Tokens };
	  }
) & { readonly revision?: string; readonly generation?: string };

const credentialsDir = (home: string) => join(home, "auth", "connections");
const accountDir = (home: string, name: string, account: string) => join(credentialsDir(home), name, account);
const pendingDir = (home: string) => join(home, "auth", "oauth");

async function writePrivate(path: string, value: unknown): Promise<void> {
	await mkdir(join(path, ".."), { recursive: true, mode: 0o700 });
	const temp = `${path}.${randomBytes(6).toString("hex")}`;
	await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
	await rename(temp, path);
}

async function readPrivate<T>(path: string): Promise<T | undefined> {
	try {
		return JSON.parse(await readFile(path, "utf8")) as T;
	} catch {
		return undefined;
	}
}

/**
 * What an account of `connection` may ask for: the scopes its file asks for by default and every scope its tools
 * `needs`. Undefined for a file that names no scopes: its sign-in asks for what the server offers, and takes no choice.
 */
export function ceilingOf(connection: Pick<Connection, "scopes" | "needs">): readonly string[] | undefined {
	if (connection.scopes === undefined) return undefined;
	return [...new Set([...connection.scopes, ...Object.values(connection.needs ?? {}).flat()])];
}

/** The scopes every account of `connection` asks for: a built-in API's required ones; none otherwise. */
export const requiredOf = (connection: Pick<Connection, "api">): readonly string[] => {
	const builtIn: RestApi | undefined = connection.api === undefined ? undefined : REST_APIS[connection.api];
	return builtIn?.auth === "oauth" ? builtIn.required : [];
};

/**
 * Whether `credentials` were given for `connection` as its definition says it now: the same URL, and for a sign-in,
 * the client it names, the scope every account asks for, and nothing beyond what the file lets an account ask for.
 * Each account asks for its own scopes: changing the definition's default leaves them be, while narrowing what may be asked
 * or changing the client needs a new sign-in; the old token is never stretched to cover it.
 */
export function fits(credentials: Credentials | undefined, connection: Connection): credentials is Credentials {
	if (credentials === undefined || credentials.url !== connection.url) return false;
	if (!("oauth" in credentials)) return connection.auth === "key";
	if (connection.auth !== "oauth") return false;
	const shipped = clientNamed(connection.client);
	if (shipped !== undefined) {
		if (credentials.oauth.client.id !== CLIENTS[shipped].client().id) return false;
	} else if (connection.client !== undefined && credentials.oauth.client.id !== connection.client) return false;
	// what was asked, not what was granted: a scope the owner left out at the consent screen is theirs to add again
	const asked = credentials.oauth.server.scopes ?? [];
	const ceiling = ceilingOf(connection);
	// a sign-in that asked for nothing was given the server's default, which a file naming scopes does not allow
	if (ceiling !== undefined && (asked.length === 0 || !asked.every((scope) => ceiling.includes(scope)))) return false;
	return requiredOf(connection).every((scope) => asked.includes(scope));
}

/**
 * Whether a sign-in has run out at `at` with nothing to renew it: its access token's time, as the server said, is past
 * and the server gave no refresh token. Only the owner signing in again brings it back; the daemon never does it alone.
 */
export function expiredAt(credentials: Credentials | undefined, at: number): boolean {
	if (credentials === undefined || !("oauth" in credentials)) return false;
	const { refresh, expires } = credentials.oauth.tokens;
	return refresh === undefined && expires !== undefined && expires <= at;
}

/**
 * Whether an account must sign in again at `at`: its credentials no longer fit the connection's definition, they are
 * not the sign-in the store knows (`generation`), or they ran out with nothing to renew them. The one fact Connections,
 * a watch, an object's card and the chat say; nothing keeps a copy of it.
 */
export const staleAt = (
	credentials: Credentials | undefined,
	connection: Connection,
	generation: string | undefined,
	at: number,
): boolean => !fits(credentials, connection) || credentials.generation !== generation || expiredAt(credentials, at);

/** The scopes a sign-in was given: as the server said when it granted them, else as they were asked for. */
export const grantedScopes = (credentials: Credentials): readonly string[] =>
	"oauth" in credentials ? (credentials.oauth.tokens.scopes ?? credentials.oauth.server.scopes ?? []) : [];

/**
 * Whether `credentials` may call `tool` of `connection`, as far as the daemon can tell: the tool needs no scope, the
 * sign-in records none, or it was given one of those the tool needs. The service's token stays what enforces it.
 */
export function givenFor(credentials: Credentials, connection: Pick<Connection, "needs">, tool: string): boolean {
	const anyOf = connection.needs?.[tool];
	if (anyOf === undefined || !("oauth" in credentials)) return true;
	const { tokens, server } = credentials.oauth;
	if (tokens.scopes === undefined && server.scopes === undefined) return true;
	const given = grantedScopes(credentials);
	return anyOf.some((scope) => given.includes(scope));
}

/** Account `account` of connection `name`: its credentials, if any. */
export const credentialsOf = (home: string, name: string, account: string) =>
	readPrivate<Credentials>(join(accountDir(home, name, account), "credentials.json"));

/** An account's credentials.json is there but could not be read: whether it holds a key is not known. */
export class CredentialsUnreadable extends Error {}

/**
 * Account `account` of connection `name`: its credentials, undefined only when there is no file for them. A file that
 * cannot be read (a permission, too many open files, not JSON) throws `CredentialsUnreadable`, saying why in banda's
 * words, never the file's: what reads it must not take "unreadable" for "no key".
 */
export async function credentialsKnown(home: string, name: string, account: string): Promise<Credentials | undefined> {
	let text: string;
	try {
		text = await readFile(join(accountDir(home, name, account), "credentials.json"), "utf8");
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "ENOENT") return undefined;
		throw new CredentialsUnreadable(`${name}'s credentials could not be read (${code ?? "unknown error"})`);
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new CredentialsUnreadable(`${name}'s credentials are not JSON`);
	}
	// a file there that is not credentials is not "no key": what it holds is not known
	if (!Value.Check(CredentialsShape, parsed))
		throw new CredentialsUnreadable(`${name}'s credentials are not in the shape banda writes`);
	return parsed as Credentials;
}

/**
 * The shape of an account's credentials, as far as reading them for a search needs: a URL and a key, or a URL and a
 * sign-in's server, client and tokens. Other fields are let be.
 */
const CredentialsShape = Type.Union([
	Type.Object({ url: Type.String(), key: Type.String() }),
	Type.Object({
		url: Type.String(),
		oauth: Type.Object({ server: Type.Object({}), client: Type.Object({}), tokens: Type.Object({}) }),
	}),
]);

// One FIFO per connection, shared by every capabilities instance and every credential writer/remover.
// As with BlobStore.exclusive, hold it across both filesystem effects and their store admission.
const credentialLocks = new Map<string, Promise<unknown>>();
export function withCredentials<T>(
	home: string,
	name: string,
	step: (locked: {
		readonly read: (account: string) => Promise<Credentials | undefined>;
		readonly keep: (account: string, credentials: Credentials) => Promise<Credentials>;
		readonly forget: (account?: string) => Promise<void>;
	}) => Promise<T>,
): Promise<T> {
	const key = JSON.stringify([resolve(home), name]);
	const run = (credentialLocks.get(key) ?? Promise.resolve()).then(() =>
		step({
			read: (account) => credentialsOf(home, name, account),
			keep: async (account, credentials) => {
				const kept = { ...credentials, revision: randomBytes(24).toString("hex") };
				await writePrivate(join(accountDir(home, name, account), "credentials.json"), kept);
				return kept;
			},
			forget: (account) =>
				rm(account === undefined ? join(credentialsDir(home), name) : accountDir(home, name, account), {
					recursive: true,
					force: true,
				}),
		}),
	);
	const settled = run.catch(() => undefined);
	credentialLocks.set(key, settled);
	void settled.then(() => {
		if (credentialLocks.get(key) === settled) credentialLocks.delete(key);
	});
	return run;
}

export const keepCredentials = (home: string, name: string, account: string, credentials: Credentials) =>
	withCredentials(home, name, (locked) => locked.keep(account, credentials));

/** Forget account `account`'s credentials; with none named, every account's of connection `name`. */
export const forgetCredentials = (home: string, name: string, account?: string) =>
	withCredentials(home, name, (locked) => locked.forget(account));

/** The accounts there are credentials for, by connection. */
export async function credentialed(home: string): Promise<{ readonly [name: string]: readonly string[] }> {
	const found: { [name: string]: string[] } = {};
	for (const name of await readdir(credentialsDir(home)).catch(() => [] as string[])) {
		const accounts = await readdir(join(credentialsDir(home), name)).catch(() => [] as string[]);
		found[name] = accounts.filter((account) => !account.startsWith("."));
	}
	return found;
}

/** Every secret the daemon keeps for connections: what must never appear anywhere else. */
export async function secrets(home: string): Promise<string[]> {
	const found: string[] = [];
	for (const [name, accounts] of Object.entries(await credentialed(home)))
		for (const account of accounts) {
			const credentials = await credentialsOf(home, name, account);
			if (credentials === undefined) continue;
			if ("key" in credentials) found.push(credentials.key);
			else {
				found.push(credentials.oauth.tokens.access);
				if (credentials.oauth.tokens.refresh !== undefined) found.push(credentials.oauth.tokens.refresh);
				if (credentials.oauth.client.secret !== undefined) found.push(credentials.oauth.client.secret);
			}
		}
	for (const name of await serversWithEnv(home)) found.push(...Object.values((await serverEnvOf(home, name)) ?? {}));
	// every one, however short: `scrub` decides how each is looked for
	return found;
}

// A local server's environment, in `auth/servers/<connection>/env.json`: the values the owner gave its variables, kept
// as credentials are, written whole before the commit that adds its record and removed with it.

const serversDir = (home: string) => join(home, "auth", "servers");
const envPath = (home: string, name: string) => join(serversDir(home), name, "env.json");

/** Keep the values of local server `name`'s environment, owner-only, whole. */
export const keepServerEnv = (home: string, name: string, env: { readonly [variable: string]: string }) =>
	writePrivate(envPath(home, name), env);

/** The values of local server `name`'s environment, as kept; undefined when none are. */
export async function serverEnvOf(
	home: string,
	name: string,
): Promise<{ readonly [variable: string]: string } | undefined> {
	const env = await readPrivate<unknown>(envPath(home, name));
	if (typeof env !== "object" || env === null || Array.isArray(env)) return undefined;
	return Object.fromEntries(
		Object.entries(env as { [variable: string]: unknown }).filter(
			(entry): entry is [string, string] => typeof entry[1] === "string",
		),
	);
}

/** Forget local server `name`'s environment. */
export const forgetServerEnv = (home: string, name: string) =>
	rm(join(serversDir(home), name), { recursive: true, force: true });

/** The connections an environment is kept for. */
export const serversWithEnv = (home: string): Promise<string[]> =>
	readdir(serversDir(home))
		.catch(() => [] as string[])
		.then((names) => names.filter((name) => !name.startsWith(".")));

/** A sign-in in progress, by its state: written before the owner's browser leaves, taken (once) at the callback. */
export const keepPending = (home: string, pending: Pending) =>
	writePrivate(join(pendingDir(home), `${pending.state}.json`), pending);

/** Take the sign-in `state` names: it is gone after, so a callback that comes twice finishes it once. */
export async function takePending(home: string, state: string): Promise<Pending | undefined> {
	if (!/^[\w-]{20,100}$/.test(state)) return undefined;
	const path = join(pendingDir(home), `${state}.json`);
	const pending = await readPrivate<Pending>(path);
	if (pending === undefined) return undefined;
	await rm(path, { force: true });
	return pending;
}

/** Forget sign-ins older than an hour, which no browser comes back from. */
export async function prunePending(home: string, now: number): Promise<void> {
	for (const file of await readdir(pendingDir(home)).catch(() => [] as string[])) {
		const pending = await readPrivate<Pending>(join(pendingDir(home), file));
		if (pending === undefined || now - pending.at > 60 * 60_000)
			await rm(join(pendingDir(home), file), { force: true });
	}
}

/** A connection whose server listed no tools, in the owner's words: the listing failed, or came back with none. */
export const notListed = (service: string): string => `${service} didn't list its tools.`;

/** Why a look found nothing to read with: `service` listed no tools, which banda asks for again on its own. */
export const listedNoTools = (service: string): string =>
	`${notListed(service)} banda asks it again on its own; try again in a few minutes.`;
