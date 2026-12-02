/**
 * A recorded ACP session (scripts/acp-record.ts) cut to what a client's lifecycle reads, fit to commit: an allowlist,
 * not a scrub. Each frame keeps its time, its direction, the JSON-RPC id and method, and of its content only the fields
 * the lifecycle and Stop act on (protocol version and shape, session ids, prompt answers, states, stop reasons,
 * background lists, tool call and terminal ids with their kind and status, permission option ids and kinds, cancel and
 * close targets), its ids as pseudonyms. Words, commands, paths, titles, usage, account status, offered commands and options, and stderr are
 * left out; a process sample keeps only how many processes the harness's tree has and whether each watched one
 * carries banda's marker.
 *
 *   node scripts/acp-scrub.ts <raw.jsonl> <fixture.jsonl>
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

type Json = { [field: string]: unknown };
const object = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});
/** Only the named fields that are there. */
const pick = (from: unknown, fields: readonly string[]): Json => {
	const source = object(from);
	const out: Json = {};
	for (const field of fields) if (source[field] !== undefined) out[field] = source[field];
	return out;
};
/** A background list as the lifecycle reads it: each entry's kind and id, nothing it describes. */
const list = (background: unknown) =>
	Array.isArray(background)
		? background.map((entry) => pick(entry, ["type", "terminalId", "toolCallId", "sessionId", "taskId"]))
		: background;

const UPDATE = ["sessionUpdate", "state", "stopReason", "toolCallId", "status", "kind", "terminalId", "messageId"];
const REQUESTS = new Set([
	"initialize",
	"session/new",
	"session/prompt",
	"session/cancel",
	"session/close",
	"session/set_mode",
	"session/set_config_option",
	"terminal/cancel",
	"tool_call/cancel",
	"session/request_permission",
	"session/update",
]);

function update(raw: unknown): Json {
	const one = object(raw);
	const out = pick(one, UPDATE);
	if ("background" in one) out.background = list(one.background);
	if (one.sessionUpdate === "terminal_update" && one.exitStatus !== undefined)
		out.exitStatus = pick(one.exitStatus, ["exitCode", "signal"]);
	if (one.sessionUpdate === "subagent_update") {
		out.sessionId = one.sessionId;
		if (one.state !== undefined) {
			const state = object(one.state);
			out.state = {
				...pick(state, ["state", "stopReason"]),
				...("background" in state ? { background: list(state.background) } : {}),
			};
		}
	}
	return out;
}

function params(method: string, raw: unknown): Json {
	const one = object(raw);
	switch (method) {
		case "initialize":
			return pick(one, ["protocolVersion"]);
		case "session/new":
			return {};
		case "session/prompt":
			return { sessionId: one.sessionId };
		case "session/set_mode":
			return pick(one, ["sessionId", "modeId"]);
		case "session/set_config_option":
			// the mode and the model banda or the recording set; any other option's value is left out
			return one.configId === "mode" || one.configId === "model" || one.configId === "effort"
				? pick(one, ["sessionId", "configId", "value"])
				: pick(one, ["sessionId", "configId"]);
		case "session/request_permission": {
			const call = object(one.toolCall ?? object(one.subject).toolCall);
			return {
				sessionId: one.sessionId,
				toolCall: pick(call, ["toolCallId", "kind"]),
				options: Array.isArray(one.options) ? one.options.map((option) => pick(option, ["optionId", "kind"])) : [],
			};
		}
		case "session/update":
			return { sessionId: one.sessionId, update: update(one.update) };
		default:
			return pick(one, ["sessionId", "terminalId", "toolCallId"]);
	}
}

/** An answer: initialize's version and shape, a session's id, a prompt's message id or stop reason, an ask's outcome. */
function result(raw: unknown): unknown {
	if (raw === null || typeof raw !== "object") return raw;
	const one = raw as Json;
	const out = pick(one, ["protocolVersion", "sessionId", "messageId", "stopReason"]);
	if (one.info !== undefined) out.info = pick(one.info, ["name", "version"]);
	if (one.agentInfo !== undefined) out.agentInfo = pick(one.agentInfo, ["name", "version"]);
	if (one.agentCapabilities !== undefined) {
		const capabilities = object(one.agentCapabilities);
		out.agentCapabilities = {
			...pick(capabilities, ["loadSession"]),
			sessionCapabilities: Object.fromEntries(
				Object.keys(object(capabilities.sessionCapabilities)).map((name) => [name, {}]),
			),
		};
	}
	if (one.outcome !== undefined) out.outcome = pick(one.outcome, ["outcome", "optionId"]);
	return out;
}

/** The fields that carry an agent's own ids: sessions, tool calls, terminals, messages, tasks. */
const IDS = new Set(["sessionId", "toolCallId", "terminalId", "messageId", "taskId"]);

/**
 * Each agent id as a stable pseudonym (`id1`, `id2`, …), one map for all of them: a terminal and its tool call share an
 * id in claude-agent-acp, and the lifecycle only compares ids for equality. The ids were the API's own (message and
 * tool use ids, session UUIDs): not secrets, but nothing a test needs.
 */
function pseudonymous(lines: readonly string[]): string[] {
	const names = new Map<string, string>();
	const walk = (value: unknown): unknown => {
		if (Array.isArray(value)) return value.map(walk);
		if (typeof value !== "object" || value === null) return value;
		return Object.fromEntries(
			Object.entries(value).map(([field, inner]) => {
				if (!IDS.has(field) || typeof inner !== "string") return [field, walk(inner)];
				if (!names.has(inner)) names.set(inner, `id${names.size + 1}`);
				return [field, names.get(inner)];
			}),
		);
	};
	return lines.map((line) => JSON.stringify(walk(JSON.parse(line))));
}

/** Each frame of a recording as a line of the fixture, or none when it is left out. */
export function scrubbed(frames: readonly object[]): string[] {
	return pseudonymous(cut(frames));
}

function cut(frames: readonly object[]): string[] {
	// the method each request id asked, so an answer is cut by what it answers
	const asked = new Map<string, string>();
	return frames.flatMap((frame) => {
		const one = frame as Json;
		const t = one.t;
		if (one.dir === "act") return [JSON.stringify({ t, dir: "act", do: one.do })];
		if (one.dir === "ps") {
			const processes = Array.isArray(one.processes) ? (one.processes as string[]) : [];
			const watched = processes.filter((line) => line.startsWith("watched "));
			return [
				JSON.stringify({
					t,
					dir: "ps",
					count: processes.length - watched.length,
					...(watched.length === 0
						? {}
						: { watched: watched.map((line) => ({ marked: line.includes("marked=true") })) }),
				}),
			];
		}
		if (one.dir !== "in" && one.dir !== "out") return [];
		const msg = object(one.msg);
		const method = typeof msg.method === "string" ? msg.method : undefined;
		const id = msg.id === undefined ? undefined : `${one.dir === "in" ? "theirs" : "ours"}:${String(msg.id)}`;
		if (method !== undefined) {
			if (!REQUESTS.has(method)) return [];
			if (id !== undefined) asked.set(id, method);
			return [JSON.stringify({ t, dir: one.dir, msg: { id: msg.id, method, params: params(method, msg.params) } })];
		}
		// an answer to the other side's request: theirs answers ours, ours answers theirs
		const answers =
			msg.id === undefined ? undefined : asked.get(`${one.dir === "in" ? "ours" : "theirs"}:${String(msg.id)}`);
		if (answers === undefined) return [];
		const error = msg.error === undefined || msg.error === null ? undefined : pick(msg.error, ["code"]);
		return [
			JSON.stringify({
				t,
				dir: one.dir,
				msg: { id: msg.id, ...(error === undefined ? { result: result(msg.result) } : { error }) },
			}),
		];
	});
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const [rawFile, fixtureFile] = process.argv.slice(2);
	if (rawFile === undefined || fixtureFile === undefined) {
		console.error("usage: node scripts/acp-scrub.ts <raw.jsonl> <fixture.jsonl>");
		process.exit(2);
	}
	const frames = readFileSync(rawFile, "utf8")
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => JSON.parse(line) as object);
	mkdirSync(dirname(fixtureFile), { recursive: true });
	writeFileSync(fixtureFile, `${scrubbed(frames).join("\n")}\n`);
}
