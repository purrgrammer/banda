/**
 * A fake MCP server over stdio, for tests of servers run by their command (`src/core/mcp-local.ts`): no network, no
 * dependency. Its tools: `read_env` answers the value of a variable it was given (or that it has none), `whoami`
 * its process id, `add_note` writes a note to `$NOTES` (a file), `crash` exits (with `silent`, at once, unanswered,
 * after saying `$SAY_ON_CRASH` and its `$TOKEN` on stderr). On start it writes to stderr the value of `$SAY_ON_START`,
 * so a test sees what it says reach the owner with its environment's values hidden.
 *
 * With `$PIDS`, it appends its process id to that file as it starts.
 *
 * argv: `--ignore-eof` keeps it running when stdin closes and ignores SIGTERM, as a server that misbehaves does;
 * `--die-at-start` exits before answering anything.
 */
import { appendFileSync } from "node:fs";

// every process of it, for a test that checks none outlives what should have stopped it
if (process.env.PIDS !== undefined) appendFileSync(process.env.PIDS, `${process.pid}\n`);

const ignoreEof = process.argv.includes("--ignore-eof");
if (process.argv.includes("--die-at-start")) {
	process.stderr.write(`cannot start: ${process.env.SAY_ON_START ?? "no reason"}\n`);
	process.exit(3);
}
if (process.env.SAY_ON_START !== undefined) process.stderr.write(`starting with ${process.env.SAY_ON_START}\n`);
if (ignoreEof) process.on("SIGTERM", () => {});

const tools = [
	{
		name: "read_env",
		description: "The value of an environment variable.",
		inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
	},
	{ name: "whoami", description: "This server's process id.", inputSchema: { type: "object", properties: {} } },
	{
		name: "add_note",
		description: "Add a note.",
		inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
	},
	{ name: "crash", description: "Stop.", inputSchema: { type: "object", properties: {} } },
];

const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`);
const text = (value: string) => ({ content: [{ type: "text", text: value }] });

function answer(method: string, params: { name?: string; arguments?: Record<string, unknown> }): unknown {
	if (method === "initialize")
		return {
			protocolVersion: "2025-06-18",
			capabilities: { tools: {} },
			serverInfo: { name: "fake-stdio", version: "1.0.0" },
			instructions: "A fake server run by its command.",
		};
	if (method === "tools/list") return { tools };
	if (method === "ping") return {};
	if (method === "tools/call") {
		const args = params.arguments ?? {};
		if (params.name === "read_env") {
			// "@argv" reads the arguments it was started with, as a reference in them was put in
			if (args.name === "@argv") return text(JSON.stringify(process.argv.slice(2)));
			const value = process.env[String(args.name)];
			return text(value === undefined ? "unset" : `value: ${value}`);
		}
		if (params.name === "whoami") return text(String(process.pid));
		if (params.name === "add_note") {
			appendFileSync(String(process.env.NOTES), `${String(args.text)}\n`);
			return text("noted");
		}
		if (params.name === "crash") {
			if (args.silent === true) {
				process.stderr.write(`${process.env.SAY_ON_CRASH ?? "crashing"} (token ${process.env.TOKEN})\n`);
				process.exit(1);
			}
			process.stderr.write("crashing as asked\n");
			setTimeout(() => process.exit(1), 5);
			return text("bye");
		}
	}
	throw new Error(`no method ${method}`);
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
	buffer += chunk;
	for (let newline = buffer.indexOf("\n"); newline >= 0; newline = buffer.indexOf("\n")) {
		const line = buffer.slice(0, newline).trim();
		buffer = buffer.slice(newline + 1);
		if (line === "") continue;
		const message = JSON.parse(line) as { id?: number | string; method?: string; params?: never };
		if (message.id === undefined || message.method === undefined) continue;
		try {
			send({ jsonrpc: "2.0", id: message.id, result: answer(message.method, message.params ?? {}) });
		} catch (error) {
			send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: (error as Error).message } });
		}
	}
});
process.stdin.on("end", () => {
	if (!ignoreEof) process.exit(0);
});
// stays up while stdin is closed, when it ignores that
if (ignoreEof) setInterval(() => {}, 60_000);
