import { type SourceLink, sourceLink } from "../../../src/core/source-link.ts";
/**
 * Where the app is, in the hash, so the daemon serves one page: `#/` the last chat (or the first agent's), `#/a/<id>` an
 * agent's chat, `#/g/<room>` a group's, `#/x/<a>/<b>` what two agents said to each other, `#/settings`,
 * `#/connections`, `#/specimen`. `?at=<entry>` opens a chat at an entry, as a search result does; `?call=<id>` opens
 * an exchange at the message a call sent. Pure, so the tests read and write it too.
 */
export type Where =
	| { readonly name: "home" }
	| { readonly name: "agent"; readonly id: string; readonly at?: number }
	| { readonly name: "group"; readonly room: number; readonly at?: number }
	/** The messages agents `a` and `b` sent each other, read only; `call`, the one it opens at. */
	| { readonly name: "exchange"; readonly a: string; readonly b: string; readonly call?: string }
	/** An artifact in the main pane; `v`, one of its versions (the newest when absent). */
	| { readonly name: "artifact"; readonly id: string; readonly v?: number }
	| { readonly name: "settings" }
	| {
			readonly name: "connections";
			readonly connection?: string;
			readonly add?: true;
			/**
			 * Adding, a server an earlier version had again: the form opens filled in with it; once it is added, beside
			 * `connection`, the same name, it says that connection is the one added again.
			 */
			readonly again?: string;
			/**
			 * Adding, the agents the earlier version's sign-in of the server added again was on for: chosen for its new one,
			 * kept here so a reload between the check and the sign-in keeps them. Only for the connection added again.
			 */
			readonly agents?: readonly string[];
	  }
	| { readonly name: "skills" }
	| { readonly name: "skill"; readonly id: string }
	| { readonly name: "specimen" };

const AGENT_ID = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";
const AGENT = new RegExp(`^\\/a\\/(${AGENT_ID})$`);
const EXCHANGE = new RegExp(`^\\/x\\/(${AGENT_ID})\\/(${AGENT_ID})$`);
/** A tool call's id as providers make them. */
const CALL = /^[\w.:-]{1,128}$/;
const GROUP = /^\/g\/(\d{1,12})$/;
const ARTIFACT = /^\/artifact\/([0-9a-z]{1,64})$/;

/** Agents named in a link, comma-separated, each an agent's id; undefined when they are not that. */
const agentsOf = (value: string | null): string[] | undefined => {
	const ids = value?.split(",") ?? [];
	return ids.length > 0 && ids.length <= 64 && ids.every((id) => new RegExp(`^${AGENT_ID}$`).test(id))
		? ids
		: undefined;
};

/** The hash as a place; anything else is home. */
export function parse(hash: string): Where {
	const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
	const at = Number(new URLSearchParams(query).get("at") ?? Number.NaN);
	const entry = Number.isSafeInteger(at) && at > 0 ? { at } : {};
	if (path === "/settings") return { name: "settings" };
	if (path === "/connections") {
		const params = new URLSearchParams(query);
		const connection = params.get("connection");
		return {
			name: "connections",
			...(connection !== null && /^[a-z][a-z0-9-]{0,63}$/.test(connection) ? { connection } : {}),
			...(params.get("add") === "true" ? { add: true as const } : {}),
			...(params.get("add") === "true" && /^[a-z][a-z0-9-]{0,63}$/.test(params.get("again") ?? "")
				? { again: params.get("again") as string }
				: {}),
			...(params.get("add") === "true" &&
			connection !== null &&
			connection === params.get("again") &&
			agentsOf(params.get("agents")) !== undefined
				? { agents: agentsOf(params.get("agents")) as string[] }
				: {}),
		};
	}
	if (path === "/skills") return { name: "skills" };
	const skill = /^\/skills\/([a-z0-9-]+)$/.exec(path)?.[1];
	if (skill !== undefined) return { name: "skill", id: skill };
	if (path === "/specimen") return { name: "specimen" };
	const agent = AGENT.exec(path)?.[1];
	if (agent !== undefined) return { name: "agent", id: agent, ...entry };
	const pair = EXCHANGE.exec(path);
	if (pair?.[1] !== undefined && pair[2] !== undefined && pair[1] !== pair[2]) {
		const call = new URLSearchParams(query).get("call");
		return { name: "exchange", a: pair[1], b: pair[2], ...(call !== null && CALL.test(call) ? { call } : {}) };
	}
	const artifact = ARTIFACT.exec(path)?.[1];
	if (artifact !== undefined) {
		const v = Number(new URLSearchParams(query).get("v") ?? Number.NaN);
		return { name: "artifact", id: artifact, ...(Number.isSafeInteger(v) && v > 0 ? { v } : {}) };
	}
	const room = GROUP.exec(path)?.[1];
	if (room !== undefined) return { name: "group", room: Number(room), ...entry };
	return { name: "home" };
}

/** A place as its hash. */
export function hrefOf(where: Where): string {
	const at = "at" in where && where.at !== undefined ? `?at=${where.at}` : "";
	switch (where.name) {
		case "home":
			return "#/";
		case "agent":
			return `#/a/${where.id}${at}`;
		case "group":
			return `#/g/${where.room}${at}`;
		case "exchange":
			return `#/x/${where.a}/${where.b}${where.call === undefined ? "" : `?call=${encodeURIComponent(where.call)}`}`;
		case "connections": {
			const query = [
				where.connection ? `connection=${where.connection}` : "",
				where.add ? "add=true" : "",
				where.add && where.again ? `again=${where.again}` : "",
				where.add && where.agents?.length ? `agents=${where.agents.join(",")}` : "",
			]
				.filter((part) => part !== "")
				.join("&");
			return `#/connections${query === "" ? "" : `?${query}`}`;
		}
		case "artifact":
			return `#/artifact/${where.id}${where.v === undefined ? "" : `?v=${where.v}`}`;
		case "skill":
			return `#/skills/${where.id}`;
		default:
			return `#/${where.name}`;
	}
}

/** The chat the app last showed, kept on this device so `#/` opens there again. */
export type Last = { readonly name: "agent"; readonly id: string } | { readonly name: "group"; readonly room: number };

export function lastOf(stored: string | null): Last | undefined {
	const where = parse(stored ?? "");
	if (where.name === "agent") return { name: "agent", id: where.id };
	if (where.name === "group") return { name: "group", room: where.room };
	return undefined;
}

/** Only canonical source references from search navigate inside the current app. */
export function isSourceHref(href: string | undefined): boolean {
	return sourceLink(href) !== undefined;
}

/**
 * The agent whose main chat a chat is, from the chat list. The app opens an agent's main chat alone, so a link into any
 * other chat (a routine run's own, say) opens nowhere rather than at an entry of a chat it is not in.
 */
export function mainChatAgent(
	rows: readonly { readonly chat: number; readonly agent?: string; readonly main?: true }[],
): (chat: number) => string | undefined {
	return (chat) => rows.find((row) => row.chat === chat && row.main === true)?.agent;
}

/**
 * Where a source link opens in the app: a chat's entry in the agent's main chat it is (`agentOf` says which, from the
 * chat list, see `mainChatAgent`), a group's at its entry, an artifact; nowhere for any other chat.
 */
export function placeOf(source: SourceLink, agentOf: (chat: number) => string | undefined): Where | undefined {
	if (source.kind === "artifact")
		return { name: "artifact", id: source.id, ...("version" in source ? { v: source.version } : {}) };
	const at = source.entry === undefined ? {} : { at: source.entry };
	if (source.kind === "group") return { name: "group", room: source.room, ...at };
	const agent = "agent" in source ? source.agent : agentOf(source.chat);
	return agent === undefined ? undefined : { name: "agent", id: agent, ...at };
}
