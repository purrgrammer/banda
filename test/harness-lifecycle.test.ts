import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyUpdate, type HarnessStep } from "../src/core/harness.ts";
import { backgroundOf, Lifecycle, SETTLE_MS } from "../src/core/harness-lifecycle.ts";
import { pbtRuns } from "./pbt.ts";

const ROOT = "root";
const term = (id: string) => ({ type: "terminal", terminalId: id });
const call = (id: string) => ({ type: "tool_call", toolCallId: id });

/**
 * Orders as the installed adapters send them (read in their source: claude-agent-acp 0.100.0 `dist/v2/prompt.js`,
 * `background.js`, `background-work.js`; codex-acp 2.5.0 `promptV2`, `AcpV2ForegroundState`): a prompt is answered
 * once taken in, before the `running` of the turn it starts; a list is a full snapshot on every state; a list change
 * repeats the current state without a stop reason; an item's final status comes before the list that drops it.
 */
describe("a v2 session's lifecycle", () => {
	it("stays open past end_turn while a background command runs, and ends quiet once the list drops it", () => {
		const life = new Lifecycle(2, ROOT);
		life.sent(1);
		life.accepted(1); // answered on insertion, before `running`
		expect(life.verdict(0)).toEqual({ kind: "open", why: "turn" });
		life.state(ROOT, "running", undefined, []);
		life.state(ROOT, "running", undefined, [term("bash-1")]);
		life.state(ROOT, "idle", "end_turn", [term("bash-1")]);
		expect(life.verdict(0)).toEqual({ kind: "open", why: "background" });
		life.final(ROOT, "terminal", "bash-1", "exited");
		life.state(ROOT, "idle", undefined, []);
		expect(life.verdict(0)).toEqual({ kind: "quiet", stopReason: "end_turn" });
		expect(life.ended).toEqual([{ type: "terminal", id: "bash-1", session: ROOT, status: "exited" }]);
	});

	it("never ends between a prompt's answer and the run it starts", () => {
		const life = new Lifecycle(2, ROOT);
		life.sent(1);
		life.state(ROOT, "running", undefined, []);
		life.accepted(1);
		life.state(ROOT, "idle", "end_turn", []);
		expect(life.verdict(0).kind).toBe("quiet");
		// a note, taken in while idle: answered before its `running`, and a repeated idle snapshot between
		life.sent(2);
		life.accepted(2);
		expect(life.verdict(0)).toEqual({ kind: "open", why: "turn" });
		life.state(ROOT, "idle", undefined, []);
		expect(life.verdict(0)).toEqual({ kind: "open", why: "turn" });
		life.state(ROOT, "running", undefined, []);
		life.state(ROOT, "idle", "end_turn", []);
		expect(life.verdict(0).kind).toBe("quiet");
	});

	it("a note queued behind the turn: the turn's own idle ends nothing it owes", () => {
		const life = new Lifecycle(2, ROOT);
		life.sent(1);
		life.accepted(1);
		life.state(ROOT, "running", undefined, []);
		life.sent(2); // mid-turn: queued until the turn ends
		life.state(ROOT, "idle", "end_turn", []);
		expect(life.verdict(0)).toEqual({ kind: "open", why: "prompt" });
		life.accepted(2);
		expect(life.verdict(0)).toEqual({ kind: "open", why: "turn" });
		life.state(ROOT, "running", undefined, []);
		life.state(ROOT, "idle", "end_turn", []);
		expect(life.verdict(0).kind).toBe("quiet");
	});

	it("a note taken into the running turn ends with it", () => {
		const life = new Lifecycle(2, ROOT);
		life.sent(1);
		life.accepted(1);
		life.state(ROOT, "running", undefined, []);
		life.sent(2);
		life.accepted(2); // steered in: no new `running`
		life.state(ROOT, "idle", "end_turn", []);
		expect(life.verdict(0).kind).toBe("quiet");
	});

	it("a permission from background work holds an idle session open", () => {
		const life = new Lifecycle(2, ROOT);
		life.sent(1);
		life.accepted(1);
		life.state(ROOT, "running", undefined, [{ type: "subagent", sessionId: "child" }]);
		life.state(ROOT, "idle", "end_turn", [{ type: "subagent", sessionId: "child" }]);
		life.state("child", "requires_action", undefined, [term("child-bash")]);
		expect(life.verdict(1)).toEqual({ kind: "open", why: "ask" });
		expect(life.background.map((item) => `${item.session}:${item.type}:${item.id}`)).toEqual([
			"child:terminal:child-bash",
			"root:subagent:child",
		]);
		life.state("child", "idle", "end_turn", []);
		life.state(ROOT, "idle", undefined, []);
		expect(life.verdict(0).kind).toBe("quiet");
	});

	it("an agent that never reports the list ends unreported, never quiet (codex-acp 2.5.0)", () => {
		const life = new Lifecycle(2, ROOT);
		life.sent(1);
		life.accepted(1);
		life.state(ROOT, "running", undefined, undefined);
		life.state(ROOT, "idle", "end_turn", null);
		expect(life.verdict(0)).toEqual({ kind: "unreported", stopReason: "end_turn" });
		expect(life.reported).toBe(false);
	});

	it("a list left out or malformed after one that named work: that list stands, so the work is not killed", () => {
		for (const missing of [undefined, null, [{ type: "terminal" }], [42], "[]"]) {
			const life = new Lifecycle(2, ROOT);
			life.sent(1);
			life.accepted(1);
			life.state(ROOT, "running", undefined, [term("t")]);
			life.state(ROOT, "idle", "end_turn", missing);
			expect(life.verdict(0)).toEqual({ kind: "open", why: "background" });
			expect(life.reported).toBe(false);
			// what it named is not taken for ended
			expect(life.ended).toEqual([]);
			life.state(ROOT, "idle", undefined, []);
			expect(life.verdict(0).kind).toBe("quiet");
		}
	});

	it("a list left out after an empty one is unknown again: unreported, never quiet", () => {
		const life = new Lifecycle(2, ROOT);
		life.sent(1);
		life.accepted(1);
		life.state(ROOT, "running", undefined, []);
		life.state(ROOT, "idle", "end_turn", undefined);
		expect(life.verdict(0).kind).toBe("unreported");
	});

	it("a prompt taken in with no run of its own is over at the next idle that ends work, not at a repeated one", () => {
		const life = new Lifecycle(2, ROOT);
		life.sent(1);
		life.accepted(1);
		life.state(ROOT, "idle", undefined, []);
		expect(life.verdict(0)).toEqual({ kind: "open", why: "turn" });
		life.state(ROOT, "idle", "end_turn", []);
		expect(life.verdict(0).kind).toBe("quiet");
	});

	it("counts a subagent once, and forgets a subagent's own list once the root no longer lists it", () => {
		const life = new Lifecycle(2, ROOT);
		life.state(ROOT, "idle", undefined, [{ type: "subagent", sessionId: "child" }]);
		life.state("child", "running", undefined, [term("c1")]);
		expect(life.running).toBe(1);
		expect(life.background.map((item) => item.id)).toEqual(["c1", "child"]);
		life.state(ROOT, "idle", undefined, []);
		expect(life.background).toEqual([]);
		expect(life.running).toBe(0);
	});

	it("an item dropped without a final status ended unsaid; a late final fills it in", () => {
		const life = new Lifecycle(2, ROOT);
		life.state(ROOT, "running", undefined, [call("monitor"), term("t")]);
		life.state(ROOT, "running", undefined, []);
		expect(life.ended).toEqual([
			{ type: "tool_call", id: "monitor", session: ROOT },
			{ type: "terminal", id: "t", session: ROOT },
		]);
		life.final(ROOT, "tool_call", "monitor", "cancelled");
		expect(life.ended[0]).toEqual({ type: "tool_call", id: "monitor", session: ROOT, status: "cancelled" });
		// a non-final status is no end
		life.final(ROOT, "tool_call", "x", "in_progress");
	});

	it("an unknown or future kind of work holds it open, and the state it names unknown is not idle", () => {
		const life = new Lifecycle(2, ROOT);
		life.sent(1);
		life.accepted(1);
		life.state(ROOT, "running", undefined, [{ type: "_claude/task", taskId: "t1", description: "watch" }]);
		life.state(ROOT, "idle", "end_turn", [{ type: "_claude/task", taskId: "t1" }]);
		expect(life.verdict(0)).toEqual({ kind: "open", why: "background" });
		life.state(ROOT, "_future", undefined, []);
		expect(life.verdict(0)).toEqual({ kind: "open", why: "foreground" });
	});

	it("a prompt Stop withdrew before it was taken in owes nothing", () => {
		const life = new Lifecycle(2, ROOT);
		life.sent(1);
		life.accepted(1);
		life.state(ROOT, "running", undefined, []);
		life.sent(2);
		life.state(ROOT, "idle", "cancelled", []);
		life.refused(2);
		expect(life.verdict(0)).toEqual({ kind: "quiet", stopReason: "cancelled" });
	});

	it("nothing is decided before the first prompt", () => {
		const life = new Lifecycle(2, ROOT);
		life.state(ROOT, "idle", undefined, []);
		expect(life.verdict(0)).toEqual({ kind: "open", why: "prompt" });
	});
});

describe("a v1 session's lifecycle", () => {
	it("ends unreported once every prompt's turn ended: v1 says nothing of what runs on, and holds no ask past it", () => {
		const life = new Lifecycle(1, ROOT);
		life.sent(1);
		life.sent(2);
		life.answered(1, "end_turn");
		expect(life.verdict(0)).toEqual({ kind: "open", why: "turn" });
		life.answered(2, "max_tokens");
		expect(life.verdict(0)).toEqual({ kind: "unreported", stopReason: "max_tokens" });
		expect(life.verdict(1).kind).toBe("unreported");
		// a v2 state on a v1 connection is not trusted for a list
		expect(life.reported).toBe(false);
	});
});

describe("a background list", () => {
	it("reads each known kind by its id, and a well-formed empty list as nothing running", () => {
		expect(backgroundOf("s", [])).toEqual([]);
		expect(backgroundOf("s", [term("a"), call("b"), { type: "subagent", sessionId: "c" }])).toEqual([
			{ type: "terminal", id: "a", session: "s" },
			{ type: "tool_call", id: "b", session: "s" },
			{ type: "subagent", id: "c", session: "s" },
		]);
		expect(backgroundOf("s", undefined)).toBeUndefined();
		expect(backgroundOf("s", null)).toBeUndefined();
		expect(backgroundOf("s", [{ type: "tool_call" }])).toBeUndefined();
	});
});

/**
 * A spec-conforming v2 agent with its truth hidden: prompts it holds, whether its foreground runs, the background work
 * it runs, the asks it waits on. It answers a prompt taken in while idle before reporting the run (as both adapters
 * do), may take a note into a running turn or queue it, repeats states on list changes, sends a final status before a
 * list drops an item, and may start a run of its own once idle. Whenever the client says quiet, the truth must be
 * quiet; and once the agent has nothing left, the client must not still be waiting.
 */
describe("the lifecycle against a simulated v2 agent", () => {
	type Truth = {
		queued: number[];
		/** taken in, not yet run to the end of a turn */
		held: number[];
		/** answered while idle: its `running` still to come */
		starting: boolean;
		running: boolean;
		background: string[];
		asks: number;
		next: number;
		sent: number;
	};

	it("says quiet only when nothing runs, and never waits once nothing does", () => {
		fc.assert(
			fc.property(fc.array(fc.nat(), { minLength: 1, maxLength: 120 }), fc.boolean(), (choices, steers) => {
				const life = new Lifecycle(2, ROOT);
				const truth: Truth = {
					queued: [],
					held: [],
					starting: false,
					running: false,
					background: [],
					asks: 0,
					next: 0,
					sent: 0,
				};
				const list = () => truth.background.map(term);
				const state = (s: string, stopReason?: string) => life.state(ROOT, s, stopReason, list());
				const quietTruth = () =>
					truth.queued.length === 0 &&
					truth.held.length === 0 &&
					!truth.starting &&
					!truth.running &&
					truth.background.length === 0 &&
					truth.asks === 0;
				const send = () => {
					const id = ++truth.sent;
					truth.queued.push(id);
					life.sent(id);
				};
				send();
				const actions: (() => boolean)[] = [
					// the client sends a note
					() => {
						if (truth.sent >= 4) return false;
						send();
						return true;
					},
					// the agent takes the next prompt in
					() => {
						const id = truth.queued[0];
						if (id === undefined || truth.starting) return false;
						if (truth.running && !steers) return false;
						truth.queued.shift();
						truth.held.push(id);
						if (!truth.running) truth.starting = true;
						life.accepted(id);
						return true;
					},
					// the run it owes starts
					() => {
						if (!truth.starting) return false;
						truth.starting = false;
						truth.running = true;
						state("running");
						return true;
					},
					// it starts a background command
					() => {
						if (!truth.running || truth.background.length > 2) return false;
						truth.background.push(`t${++truth.next}`);
						state("running");
						return true;
					},
					// a background command ends: its final status, then the list without it
					() => {
						const id = truth.background[0];
						if (id === undefined) return false;
						life.final(ROOT, "terminal", id, "exited");
						truth.background.shift();
						state(truth.running ? "running" : "idle");
						return true;
					},
					// background work asks, and is answered
					() => {
						if (truth.background.length === 0 || truth.asks > 0) return false;
						truth.asks = 1;
						return true;
					},
					() => {
						if (truth.asks === 0) return false;
						truth.asks = 0;
						return true;
					},
					// the turn ends: everything it held is done
					() => {
						if (!truth.running || truth.asks > 0) return false;
						truth.running = false;
						truth.held = [];
						state("idle", "end_turn");
						return true;
					},
					// a repeated snapshot
					() => {
						state(truth.running ? "running" : "idle");
						return true;
					},
					// a run of its own, once idle with nothing owed (a follow-up on a finished task)
					() => {
						if (truth.running || truth.starting || truth.held.length > 0) return false;
						truth.running = true;
						state("running");
						return true;
					},
				];
				const check = () => {
					const verdict = life.verdict(truth.asks);
					if (verdict.kind === "quiet") expect(quietTruth()).toBe(true);
					expect(verdict.kind).not.toBe("unreported");
				};
				for (const choice of choices) {
					// the chosen action, else the next one that can happen now
					for (let offset = 0; offset < actions.length; offset++)
						if (actions[(choice + offset) % actions.length]?.()) break;
					check();
				}
				// drain: the agent finishes all it has, as it must
				for (let guard = 0; guard < 50 && !quietTruth(); guard++) {
					if (truth.asks > 0) truth.asks = 0;
					else if (truth.queued.length > 0 && !truth.starting && !truth.running) actions[1]?.();
					else if (truth.starting) actions[2]?.();
					else if (truth.queued.length > 0 && truth.running && steers) actions[1]?.();
					else if (truth.running) actions[7]?.();
					else if (truth.background.length > 0) actions[4]?.();
					check();
				}
				expect(quietTruth()).toBe(true);
				expect(life.verdict(0).kind).toBe("quiet");
			}),
			{ numRuns: pbtRuns(300) },
		);
	});
});

/**
 * Real sessions, recorded (scripts/acp-record.ts) from the harnesses installed on the owner's computer and cut to what
 * a client's lifecycle reads (scripts/acp-scrub.ts): claude-agent-acp 0.100.0, codex-acp 2.5.0 and pi 1.5.0 through
 * banda's adapter, on 2026-12-02. Each is replayed frame by frame into a Lifecycle, as harness.ts feeds it, and the
 * verdict is read after every frame: the orders R1–R8 of the ACP v2 spike, observed rather than read in the source.
 */
describe("recorded sessions, replayed", () => {
	type Frame = {
		t: number;
		dir: "in" | "out" | "act" | "ps";
		do?: string;
		count?: number;
		watched?: { marked: boolean }[];
		msg?: {
			id?: number;
			method?: string;
			params?: {
				sessionId?: string;
				update?: { sessionUpdate: string; [field: string]: unknown };
				toolCall?: { toolCallId?: string };
				[field: string]: unknown;
			};
			result?: { [field: string]: unknown } | null;
			error?: { code?: number };
		};
	};
	type Seen = {
		t: number;
		kind: string;
		why?: string;
		awaitsFollowUp: boolean;
		background: number;
		foreground: string;
		method?: string;
		update?: string;
	};

	const read = (name: string): Frame[] =>
		readFileSync(join(import.meta.dirname, "fixtures/acp", `${name}.jsonl`), "utf8")
			.split("\n")
			.filter((line) => line !== "")
			.map((line) => JSON.parse(line) as Frame);

	/** The verdict after every frame, and what the recording says besides. */
	function replay(name: string) {
		const frames = read(name);
		let life: Lifecycle | undefined;
		let protocol: 1 | 2 = 1;
		const ours = new Map<number, string>();
		const prompts = new Map<number, number>();
		let promptsSent = 0;
		const asks = new Set<number>();
		const seen: Seen[] = [];
		for (const frame of frames) {
			const msg = frame.msg;
			if (frame.dir === "out" && msg?.method !== undefined && msg.id !== undefined) ours.set(msg.id, msg.method);
			if (frame.dir === "in" && msg !== undefined && msg.method === undefined && msg.id !== undefined) {
				const method = ours.get(msg.id);
				const result = msg.result ?? {};
				if (method === "initialize")
					// by its shape, as banda reads it (acp.ts): 2 with `info`, else 1
					protocol = result.protocolVersion === 2 && typeof result.info === "object" ? 2 : 1;
				if (method === "session/new" && typeof result.sessionId === "string")
					life = new Lifecycle(protocol, result.sessionId);
				const prompt = prompts.get(msg.id);
				if (method === "session/prompt" && prompt !== undefined && life !== undefined) {
					if (msg.error !== undefined) life.refused(prompt);
					else if (protocol === 1) life.answered(prompt, String(result.stopReason));
					else life.accepted(prompt);
				}
			}
			if (frame.dir === "out" && msg?.method === "session/prompt" && msg.id !== undefined && life !== undefined) {
				const id = ++promptsSent;
				prompts.set(msg.id, id);
				life.sent(id);
			}
			if (frame.dir === "in" && msg?.method === "session/request_permission" && msg.id !== undefined) asks.add(msg.id);
			if (frame.dir === "out" && msg?.method === undefined && msg?.id !== undefined) asks.delete(msg.id);
			const update = msg?.method === "session/update" ? msg.params?.update : undefined;
			const from = msg?.params?.sessionId;
			if (update !== undefined && from !== undefined && life !== undefined) {
				if (update.sessionUpdate === "state_update")
					life.state(from, String(update.state), update.stopReason, update.background);
				if (update.sessionUpdate === "tool_call_update" && typeof update.status === "string")
					life.final(from, "tool_call", String(update.toolCallId), update.status);
				if (update.sessionUpdate === "terminal_update" && update.exitStatus !== undefined)
					life.final(from, "terminal", String(update.terminalId), "exited");
			}
			if (life === undefined) continue;
			const verdict = life.verdict(asks.size);
			seen.push({
				t: frame.t,
				kind: verdict.kind,
				...(verdict.kind === "open" ? { why: verdict.why } : {}),
				awaitsFollowUp: life.awaitsFollowUp,
				background: life.background.length,
				foreground: life.foreground,
				...(msg?.method === undefined ? {} : { method: msg.method }),
				...(update === undefined ? {} : { update: update.sessionUpdate }),
			});
		}
		return { frames, seen, life: life as Lifecycle, protocol };
	}

	/** When the session was last not open before `t`, and when it next opened after that. */
	const quietRuns = (seen: readonly Seen[]) => {
		const runs: { from: Seen; reopened?: Seen }[] = [];
		for (const one of seen) {
			const last = runs.at(-1);
			if (one.kind !== "open" && (last === undefined || last.reopened !== undefined)) runs.push({ from: one });
			else if (one.kind === "open" && last !== undefined && last.reopened === undefined) last.reopened = one;
		}
		return runs;
	};
	const acted = (frames: readonly Frame[], what: string) =>
		frames.find((frame) => frame.dir === "act" && frame.do === what);

	for (const name of ["claude-code-background", "claude-code-background-default-model"])
		it(`R1 (${name}): open past end_turn while the background command is listed; Claude's follow-up comes within SETTLE_MS of quiet`, () => {
			const { frames, seen, life, protocol } = replay(name);
			expect(protocol).toBe(2);
			// the turn ended with the command still listed: open on background, never quiet
			const turnEnd = seen.find((one) => one.foreground === "idle" && one.background > 0);
			expect(turnEnd).toMatchObject({ kind: "open", why: "background" });
			const [first, ...rest] = quietRuns(seen);
			// the first quiet is the list emptying under idle, after work ended while the turn was over: it awaits a follow-up
			expect(first?.from).toMatchObject({ kind: "quiet", awaitsFollowUp: true, background: 0 });
			expect(first?.reopened).toMatchObject({ foreground: "running" });
			const gap = (first?.reopened?.t ?? Infinity) - (first?.from.t ?? 0);
			expect(gap).toBeGreaterThan(0);
			expect(gap).toBeLessThan(SETTLE_MS);
			// the follow-up ran and ended: quiet, nothing more awaited
			expect(rest.at(-1)?.from).toMatchObject({ kind: "quiet", awaitsFollowUp: false });
			expect(seen.some((one) => one.kind === "unreported")).toBe(false);
			expect(life.ended).toEqual([expect.objectContaining({ type: "terminal", status: "exited" })]);
			// the steps the session keeps, in the recorded order (each message's words stand in as its id): the follow-up
			// is a step of its own after the turn's last words, never glued to them, and it is the last thing said
			const steps: HarnessStep[] = [];
			for (const frame of frames) {
				const update = frame.msg?.params?.update;
				if (update === undefined || frame.msg?.params?.sessionId !== life.root) continue;
				if (update.sessionUpdate === "agent_message_chunk")
					applyUpdate(steps, { ...update, content: { type: "text", text: String(update.messageId) } });
				else if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update")
					applyUpdate(steps, update);
			}
			const said = steps.flatMap((step) => (step.kind === "said" ? [step.text] : []));
			const messages = [
				...new Set(
					frames.flatMap((frame) =>
						frame.msg?.params?.sessionId === life.root &&
						frame.msg.params.update?.sessionUpdate === "agent_message_chunk"
							? [String(frame.msg.params.update.messageId)]
							: [],
					),
				),
			];
			expect(messages.length).toBeGreaterThanOrEqual(2);
			expect(said).toEqual(messages);
			expect(said.at(-1)).toBe(messages.at(-1));
		});

	it("R3, R5 (claude-code-subagent): a subagent is listed with its own session; its ask holds the idle root; a note waits behind the turn", () => {
		const { frames, seen } = replay("claude-code-subagent");
		// the note went mid-turn, and the turn's own end left it owed: open on the prompt, not quiet
		const note = acted(frames, "note");
		expect(note).toBeDefined();
		const owed = seen.find(
			(one) => one.t > (note?.t ?? 0) && one.foreground === "idle" && one.update === "state_update",
		);
		expect(owed).toMatchObject({ kind: "open", why: "prompt" });
		// the child's ask came while the root was idle and the subagent listed: open on the ask
		const ask = seen.find((one) => one.method === "session/request_permission");
		expect(ask).toMatchObject({ kind: "open", why: "ask", foreground: "idle" });
		expect(ask?.background).toBeGreaterThan(0);
		// the subagent's end, then Claude's follow-up, inside the window
		const [first] = quietRuns(seen);
		expect(first?.from).toMatchObject({ kind: "quiet", awaitsFollowUp: true });
		expect((first?.reopened?.t ?? Infinity) - (first?.from.t ?? 0)).toBeLessThan(SETTLE_MS);
		expect(seen.at(-1)).toMatchObject({ kind: "quiet", awaitsFollowUp: false });
	});

	it("R4 (claude-code-cancel-close): session/cancel leaves the background command listed; session/close ends it before it answers", () => {
		const { frames, seen } = replay("claude-code-cancel-close");
		const cancelled = acted(frames, "cancel");
		const closed = acted(frames, "close");
		expect(cancelled !== undefined && closed !== undefined).toBe(true);
		// between the cancel and the close the list still names the command: Stop by cancel alone would leave it
		const between = seen.filter((one) => one.t > (cancelled?.t ?? 0) && one.t < (closed?.t ?? 0));
		expect(seen.filter((one) => one.t <= (closed?.t ?? 0)).at(-1)).toMatchObject({ why: "background" });
		expect(between.every((one) => one.background > 0)).toBe(true);
		// the close's answer comes after the list emptied
		const closeAnswer = frames.find(
			(frame) => frame.dir === "in" && frame.t >= (closed?.t ?? 0) && frame.msg?.method === undefined,
		);
		const emptied = seen.find((one) => one.t >= (closed?.t ?? 0) && one.background === 0);
		expect(emptied?.t).toBeLessThanOrEqual(closeAnswer?.t ?? 0);
		expect(emptied?.kind).toBe("quiet");
	});

	it("R2 (claude-code-terminal-cancel): terminal/cancel ends the listed command, its exit first, within milliseconds", () => {
		const { frames, seen, life } = replay("claude-code-terminal-cancel");
		const cancelled = frames.find((frame) => frame.msg?.method === "terminal/cancel");
		const emptied = seen.find((one) => one.t >= (cancelled?.t ?? 0) && one.background === 0);
		expect((emptied?.t ?? Infinity) - (cancelled?.t ?? 0)).toBeLessThan(1000);
		expect(life.ended).toEqual([expect.objectContaining({ type: "terminal", status: "exited" })]);
	});

	it("Merlín (claude-code-v1-subagent): over v1 the turn's answer waits for the async subagent's work, so banda's close comes after it", () => {
		const { frames, seen, protocol } = replay("claude-code-v1-subagent");
		expect(protocol).toBe(1);
		const answer = seen.find((one) => one.kind === "unreported");
		// the subagent's command ran its 25 s and ended before the turn's answer, and its process carried banda's marker
		const watched = frames.filter((frame) => frame.dir === "ps" && (frame.watched?.length ?? 0) > 0);
		expect(watched.length).toBeGreaterThan(0);
		expect(watched.at(-1)?.t).toBeLessThan(answer?.t ?? 0);
		expect(watched.some((frame) => frame.watched?.some((one) => one.marked))).toBe(true);
		const lastChildCall = frames.filter((frame) => frame.msg?.params?.update?.status === "completed").at(-1);
		expect(lastChildCall?.t).toBeLessThan(answer?.t ?? 0);
		// banda closes only at its end: after the answer, with nothing of the subagent's still running
		expect(acted(frames, "close")?.t).toBeGreaterThan(answer?.t ?? 0);
		expect(
			frames.filter((frame) => frame.dir === "ps" && frame.t > (answer?.t ?? 0)).every((frame) => !frame.watched),
		).toBe(true);
	});

	it("R8 (codex-command): codex-acp never reports the list; its run starts before the prompt's answer; it ends unreported, never quiet", () => {
		const { frames, seen, protocol, life } = replay("codex-command");
		expect(protocol).toBe(2);
		const states = frames.filter((frame) => frame.msg?.params?.update?.sessionUpdate === "state_update");
		expect(states.length).toBeGreaterThan(0);
		expect(
			states.every(
				(frame) =>
					frame.msg?.params?.update?.background === null || !("background" in (frame.msg?.params?.update ?? {})),
			),
		).toBe(true);
		const answered = frames.findIndex((frame) => frame.dir === "in" && frame.msg?.result?.messageId !== undefined);
		const running = frames.findIndex((frame) => frame.msg?.params?.update?.state === "running");
		expect(running).toBeLessThan(answered);
		expect(seen.some((one) => one.kind === "quiet")).toBe(false);
		expect(seen.at(-1)?.kind).toBe("unreported");
		expect(life.reported).toBe(false);
	});

	it("pi (pi-v1): banda's adapter speaks v1 and ends unreported with its turn", () => {
		const { seen, protocol } = replay("pi-v1");
		expect(protocol).toBe(1);
		expect(seen.at(-1)?.kind).toBe("unreported");
	});
});
