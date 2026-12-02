/**
 * Record a real harness's ACP session, every frame both ways with its time, for test/fixtures/acp/ (replayed by
 * test/harness-lifecycle.test.ts). It drives the harness as banda does (the same `initialize`, its mode, one-time
 * answers to its asks) from a plan, in a scratch project, and never touches a banda home. What it starts dies with it:
 * the harness runs in its own process group with banda's marker in its environment, both killed at the end, and a
 * hard clock ends the whole run.
 *
 *   node scripts/acp-record.ts <plan.json> <raw.jsonl> [<fixture.jsonl>]
 *
 * The raw file keeps everything; the fixture is scrubbed by scripts/acp-scrub.ts. A plan:
 *   { "harness": "claude-code" | "codex" | "pi", "protocol": 1 | 2, "cwd": "/tmp/…", "prompt": "…",
 *     "config"?: { "<configId>": "<value>" }, "answer"?: "allow" | "reject", "lingerMs"?: 20000, "maxMs"?: 240000,
 *     "on"?: [{ "when": "background" | "quiet" | "turn", "do": "note" | "cancel" | "close" | "cancel-items",
 *               "text"?: "…", "afterMs"?: 0 }] }
 * `background`: the root's list first names work; `turn`: a turn ends (v1's answer, v2's idle with a stop reason);
 * `quiet`: nothing runs by the lifecycle's verdict. After the last prompt is over and nothing runs, it lingers
 * `lingerMs` for work of the harness's own (a follow-up), then closes the session and watches the processes die.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { jsonLines } from "../src/core/acp.ts";
import { resolveHarness, SHIPPED_HARNESSES, shippedHarnesses } from "../src/core/harness-files.ts";
import { Lifecycle } from "../src/core/harness-lifecycle.ts";
import { killMarked, MARKER, marked } from "../src/core/processes.ts";
import { scrubbed } from "./acp-scrub.ts";

type Trigger = { when: "background" | "quiet" | "turn"; do: string; text?: string; afterMs?: number };
type Plan = {
	harness: string;
	protocol: 1 | 2;
	cwd: string;
	prompt: string;
	config?: { [id: string]: string };
	answer?: "allow" | "reject";
	lingerMs?: number;
	maxMs?: number;
	on?: Trigger[];
	/** Processes to follow by their command (a regular expression), marked or not: whether each carries the marker. */
	watch?: string;
};

const [planFile, rawFile, fixtureFile] = process.argv.slice(2);
if (planFile === undefined || rawFile === undefined) {
	console.error("usage: node scripts/acp-record.ts <plan.json> <raw.jsonl> [<fixture.jsonl>]");
	process.exit(2);
}
const plan = JSON.parse(readFileSync(planFile, "utf8")) as Plan;
const file = shippedHarnesses(SHIPPED_HARNESSES, console.error).find((one) => one.name === plan.harness);
const definition = file === undefined ? undefined : resolveHarness(file);
if (definition === undefined) throw new Error(`${plan.harness} is not installed here`);

const started = Date.now();
const at = () => Date.now() - started;
const frames: object[] = [];
const note = (entry: object) => frames.push({ t: at(), ...entry });
const marker = `record-${randomUUID()}`;
const child: ChildProcess = spawn(definition.command, [...(definition.args ?? [])], {
	cwd: plan.cwd,
	env: { ...process.env, [MARKER]: marker },
	stdio: ["pipe", "pipe", "pipe"],
	detached: true,
});
const write = (message: object) => {
	const full = { jsonrpc: "2.0", ...message };
	note({ dir: "out", msg: full });
	child.stdin?.write(`${JSON.stringify(full)}\n`);
};
let next = 1;
const pending = new Map<number, (message: { result?: unknown; error?: unknown }) => void>();
const request = (method: string, params: unknown) =>
	new Promise<{ result?: unknown; error?: unknown }>((resolve) => {
		const id = next++;
		pending.set(id, resolve);
		write({ id, method, params });
	});

// what the process tree runs, sampled: written only when it changes
let lastTree = "";
const sample = () => {
	const pids = marked(marker);
	let commands: string[] = [];
	if (pids.length > 0)
		try {
			commands = execFileSync("ps", ["-o", "command=", "-p", pids.join(",")], { encoding: "utf8" })
				.split("\n")
				.map((line) => line.trim())
				.filter((line) => line !== "")
				.map((line) => line.slice(0, 160))
				.sort();
		} catch {
			// gone between the two reads
		}
	if (plan.watch !== undefined)
		try {
			const pattern = new RegExp(plan.watch);
			const listing = execFileSync("ps", ["-E", "-ww", "-A", "-o", "pid=,ppid=,pgid=,command="], {
				encoding: "utf8",
				maxBuffer: 64 * 1024 * 1024,
			});
			for (const line of listing.split("\n")) {
				const [pid, ppid, pgid, ...rest] = line.trim().split(/\s+/);
				const command = rest.join(" ");
				const shown = command.split(/ [A-Z_][A-Z0-9_]*=/)[0] ?? command;
				if (pattern.test(shown) && !shown.includes("acp-record"))
					commands.push(
						`watched pid=${pid} ppid=${ppid} pgid=${pgid} marked=${command.includes(`${MARKER}=${marker}`)} ${shown.slice(0, 80)}`,
					);
			}
		} catch {
			// the listing failed: this sample says nothing of them
		}
	const tree = JSON.stringify(commands);
	if (tree !== lastTree) {
		lastTree = tree;
		note({ dir: "ps", processes: commands });
	}
};
const sampler = setInterval(sample, 300);

let life: Lifecycle | undefined;
let sessionId: string | undefined;
let asks = 0;
let prompts = 0;
const fired = new Set<Trigger>();
const fire = (when: Trigger["when"]) => {
	for (const trigger of plan.on ?? [])
		if (trigger.when === when && !fired.has(trigger)) {
			fired.add(trigger);
			setTimeout(() => act(trigger), trigger.afterMs ?? 0);
		}
};
const act = (trigger: Trigger) => {
	if (sessionId === undefined || life === undefined) return;
	note({ dir: "act", do: trigger.do });
	if (trigger.do === "note") send(trigger.text ?? "");
	else if (trigger.do === "cancel") write({ method: "session/cancel", params: { sessionId } });
	else if (trigger.do === "close") void request("session/close", { sessionId });
	else if (trigger.do === "cancel-items")
		for (const item of life.background) {
			if (item.type === "subagent") write({ method: "session/cancel", params: { sessionId: item.id } });
			else if (item.type === "terminal")
				void request("terminal/cancel", { sessionId: item.session, terminalId: item.id });
			else if (item.type === "tool_call")
				void request("tool_call/cancel", { sessionId: item.session, toolCallId: item.id });
		}
};
const send = (text: string) => {
	if (sessionId === undefined || life === undefined) return;
	const id = ++prompts;
	const lifecycle = life;
	lifecycle.sent(id);
	void request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }).then((answer) => {
		const result = (answer.result ?? {}) as { stopReason?: string };
		if (answer.error !== undefined) lifecycle.refused(id);
		else if (lifecycle.protocol === 1) {
			lifecycle.answered(id, result.stopReason);
			fire("turn");
		} else lifecycle.accepted(id);
		judge();
	});
};
let quietSince: number | undefined;
const judge = () => {
	if (life === undefined) return;
	const verdict = life.verdict(asks);
	if (life.background.length > 0) fire("background");
	if (verdict.kind === "open") {
		quietSince = undefined;
		return;
	}
	quietSince ??= at();
	fire("quiet");
};

if (child.stdout !== null)
	jsonLines(child.stdout, (line) => {
		let message: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: unknown };
		try {
			message = JSON.parse(line) as typeof message;
		} catch {
			note({ dir: "in-text", line: line.slice(0, 500) });
			return;
		}
		note({ dir: "in", msg: message });
		if (message.method === undefined) {
			const waiting = typeof message.id === "number" ? pending.get(message.id) : undefined;
			pending.delete(message.id as number);
			waiting?.(message);
			return;
		}
		if (message.method === "session/update") {
			const { sessionId: from, update } = message.params as {
				sessionId: string;
				update: { sessionUpdate: string; [field: string]: unknown };
			};
			if (life === undefined) return;
			if (update.sessionUpdate === "state_update") {
				life.state(from, String(update.state), update.stopReason, update.background);
				if (from === life.root && update.state === "idle" && typeof update.stopReason === "string") fire("turn");
			}
			if (update.sessionUpdate === "tool_call_update" && typeof update.status === "string")
				life.final(from, "tool_call", String(update.toolCallId), update.status);
			judge();
			return;
		}
		if (message.method === "session/request_permission" && message.id !== undefined) {
			const { options } = message.params as { options?: { optionId: string; kind: string }[] };
			const wanted = plan.answer === "reject" ? "reject_once" : "allow_once";
			const option = (options ?? []).find((one) => one.kind === wanted);
			asks++;
			judge();
			const id = message.id;
			setTimeout(() => {
				asks--;
				write({
					id,
					result: {
						outcome:
							option === undefined ? { outcome: "cancelled" } : { outcome: "selected", optionId: option.optionId },
					},
				});
				judge();
			}, 500);
			return;
		}
		if (message.id !== undefined)
			write({ id: message.id, error: { code: -32601, message: `${message.method} is not offered` } });
	});
child.stderr?.on("data", (chunk: Buffer) => note({ dir: "err", text: chunk.toString("utf8").slice(0, 2000) }));
const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));

const killAll = () => {
	try {
		if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
	} catch {
		// gone
	}
	killMarked(marker);
};
const hard = setTimeout(() => {
	note({ dir: "act", do: "hard-timeout" });
	void finish();
}, plan.maxMs ?? 240_000);

let finishing = false;
async function finish() {
	if (finishing) return;
	finishing = true;
	clearTimeout(hard);
	if (sessionId !== undefined) {
		note({ dir: "act", do: "close" });
		await Promise.race([request("session/close", { sessionId }), new Promise((resolve) => setTimeout(resolve, 3000))]);
	}
	// what the close left alive, watched for a few seconds before the group goes
	for (let i = 0; i < 10; i++) {
		sample();
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	note({ dir: "act", do: "kill" });
	child.stdin?.end();
	killAll();
	await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))]);
	sample();
	clearInterval(sampler);
	killAll();
	save();
	process.exit(0);
}

function save() {
	mkdirSync(dirname(rawFile as string), { recursive: true });
	writeFileSync(rawFile as string, `${frames.map((one) => JSON.stringify(one)).join("\n")}\n`);
	if (fixtureFile === undefined) return;
	mkdirSync(dirname(fixtureFile), { recursive: true });
	writeFileSync(fixtureFile, `${scrubbed(frames).join("\n")}\n`);
}

async function main() {
	const info = { name: "banda", version: "0" };
	const init = await request("initialize", {
		protocolVersion: plan.protocol,
		info,
		capabilities: {},
		clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
		clientInfo: info,
	});
	const answer = (init.result ?? {}) as { protocolVersion?: number; info?: unknown };
	const protocol = answer.protocolVersion === 2 && typeof answer.info === "object" ? 2 : 1;
	const made = await request("session/new", { cwd: plan.cwd, mcpServers: [] });
	const opened = (made.result ?? {}) as { sessionId?: string };
	if (typeof opened.sessionId !== "string") throw new Error(`no session: ${JSON.stringify(made)}`);
	for (const [configId, value] of Object.entries(plan.config ?? {}))
		if (protocol === 1 && configId === "mode")
			await request("session/set_mode", { sessionId: opened.sessionId, modeId: value });
		else await request("session/set_config_option", { sessionId: opened.sessionId, configId, type: "id", value });
	sessionId = opened.sessionId;
	life = new Lifecycle(protocol, opened.sessionId);
	if (plan.prompt === "") return finish();
	send(plan.prompt);
	// over once it has been quiet (or v1's turns all ended) for the linger, nothing pending of the plan's own
	const linger = plan.lingerMs ?? 20_000;
	const tick = setInterval(() => {
		const pendingActs = (plan.on ?? []).some((trigger) => !fired.has(trigger) && trigger.when !== "background");
		if (quietSince !== undefined && at() - quietSince >= linger && !pendingActs) {
			clearInterval(tick);
			void finish();
		}
	}, 200);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void finish());
main().catch((error: unknown) => {
	note({ dir: "act", do: "error", text: String((error as Error).message ?? error) });
	void finish();
});
