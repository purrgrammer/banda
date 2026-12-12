/**
 * What the web reads (DESIGN.md "Clients"): chats from the routes, transcripts paged from the entries, live
 * events from the chat's conversation view as it changes. All derived from the store; nothing here writes.
 */

import type { Context } from "@earendil-works/chord/context";
import type { Op } from "@earendil-works/chord/delta";
import {
	type AssistantMessage,
	getCurrentSystemPrompt,
	getCurrentTools,
	type Message,
	type Models,
	type ToolResultMessage,
	type Usage,
} from "@earendil-works/pi-ai";
import {
	AgentDoc,
	CompactionEntry,
	type ConversationId,
	type ConversationView,
	type EntryId,
	type EntryRecord,
	type Harness,
	InboxDoc,
	LiveDoc,
	type LiveState,
	type SubmissionId,
	type SubmissionRecord,
	type TaskGraph,
	type TaskGraphNode,
	type ToolSlot,
	UsageDoc,
} from "@earendil-works/pi-durable";
import type { AgentBrowserView } from "../box/browsers.ts";
import { ActivityLog } from "../core/activity.ts";
import { Accepted, AgentChats, ChatTier } from "../core/agents.ts";
import { ARTIFACT_EDIT } from "../core/artifacts.ts";
import { EFFECT, type EffectRan } from "../core/ask.ts";
import { readBandReceipt } from "../core/band-tools.ts";
import type { Attachment } from "../core/blobs.ts";
import { ChatReads } from "../core/chat-reads.ts";
import { readCitations } from "../core/citations.ts";
import { budgetPolicy } from "../core/compaction.ts";
import { Companion } from "../core/companion.ts";
import { Connected } from "../core/connections.ts";
import { isAgentMain, type Origin, type Outbound, OWNER } from "../core/gateway.ts";
import { Groups } from "../core/groups.ts";
import { HARNESS_ENDED } from "../core/harness.ts";
import { GREETING, INBOUND, isInputKind } from "../core/inputs.ts";
import { answerWords, modelWords, NO_MODEL, signInOutage } from "../core/model-failure.ts";
import { failureWords } from "../core/model-words.ts";
import { Permissions } from "../core/permissions.ts";
import {
	PROPOSAL_DECIDED,
	PROPOSAL_ENTRY,
	PROPOSAL_RESULT,
	PROPOSAL_TEXT,
	type Proposal,
	type ProposalEdits,
} from "../core/proposals.ts";
import { ranWords } from "../core/ran-failure.ts";
import { RELEASED } from "../core/release.ts";
import { endedWords, routineTitle } from "../core/routine-title.ts";
import {
	Control,
	type EndedData,
	ROUTINE_ENDED,
	ROUTINE_SAID,
	ROUTINE_TASK,
	RoutineRuns,
	type RoutineSaidData,
	Routines,
	TROUBLE,
	type TroubleData,
	WAKE,
	type WakeData,
	wakeAsk,
} from "../core/routines.ts";
import { type RunEntry, startsRun } from "../core/runs.ts";
import { localTime } from "../core/schedule.ts";
import { SignInTrouble } from "../core/sign-in-trouble.ts";
import { signInWait } from "../core/sign-in-waits.ts";
import { openWaits, status } from "../core/status.ts";
import { context } from "../core/store.ts";
import { thinkingMs, thinkingTimes } from "../core/timing.ts";
import { isMessageTool, MESSAGE_GROUP, messageArgs } from "../core/toolsets.ts";
import {
	AGENT_MESSAGE,
	goesOn,
	Routes,
	type Unanswered,
	type Undelivered,
	unansweredText,
	undeliveredText,
} from "../core/turn.ts";
import { type Ask, WAIT, type WaitEnded } from "../core/wait.ts";
import {
	WATCH_TASK,
	TELL as WATCH_TELL,
	TROUBLE as WATCH_TROUBLE,
	WAKE as WATCH_WAKE,
	type WatchTroubleData,
	type WatchWakeData,
} from "../core/watches.ts";
import type {
	AgentView,
	Block,
	CapabilitiesView,
	ChatContext,
	ChatPrompt,
	ChatRow,
	ComputerView,
	ControlView,
	Item,
	ItemPage,
	LiveEvent,
	MemoryView,
	Queued,
	Receipt,
	RunningTool,
	ShellEvent,
	ShownWait,
	ToolCall,
	ToolNote,
	TurnUsage,
} from "./api.ts";
import { API } from "./api.ts";
import { companion } from "./companion.ts";
import { approvalLabel, doing } from "./doing.ts";
import { proposalView } from "./proposals.ts";
import type { Area } from "./routes/area.ts";
import { markOf, rowState } from "./row-state.ts";

/** Entries scanned per step of a page; bookkeeping entries show nothing. */
export const PAGE = 50;
/**
 * Messages (the owner's and the agent's words) a page back in time holds, scanning on past tool steps, which fold into
 * one line each run: a page of entries could otherwise be all steps and show next to nothing.
 */
export const PAGE_MESSAGES = 10;
/** Entries a page scans at most, however few messages they hold. */
export const PAGE_SCAN = 2000;

const textOf = (content: string | readonly { type: string; text?: string }[]) =>
	typeof content === "string"
		? content
		: content.flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : [])).join("");

const blockOf = (block: AssistantMessage["content"][number]): Block =>
	block.type === "text"
		? { type: "text", text: block.text }
		: block.type === "thinking"
			? { type: "thinking", text: block.thinking }
			: { type: "tool", text: "", call: { id: block.id, name: block.name, args: block.arguments } };

/**
 * pi-durable appends diagnostics as a separate final text block. They show as notes here, while every byte of the
 * tool's own blocks stays intact, including trailing newlines and diagnostic-looking text.
 */
function withoutRemarks(
	content: Readonly<ToolResultMessage["content"]>,
	diagnostics: readonly { severity?: unknown; message?: unknown }[],
): string {
	if (diagnostics.length === 0) return textOf(content);
	const block = `<harness>\n${diagnostics.map((d) => `[${String(d.severity)}] ${String(d.message)}`).join("\n")}\n</harness>`;
	const last = content.at(-1);
	return textOf(last?.type === "text" && last.text === block ? content.slice(0, -1) : content);
}

/** The daemon's tools that name their subject in a receipt (`Receipt`), by the kind each names. */
const RECEIPTS: { readonly [tool: string]: Receipt["kind"] } = {
	remember: "fact",
	forget: "fact",
	schedule: "routine",
	watch: "watch",
	propose_avatar: "avatar",
	message_user: "artifacts",
	message_group: "artifacts",
	skill: "skill",
	create_agent: "agent",
	update_agent: "agent",
	create_group: "group",
};

/**
 * The receipt a successful call of one of the daemon's tools put in its result's details; none for any other tool, so
 * nothing a connection or the box returns can pose as one.
 */
export function receiptOf(tool: string, isError: boolean, details: unknown): Receipt | undefined {
	const kind = RECEIPTS[tool];
	if (kind === undefined || isError) return undefined;
	const receipt = (details as { receipt?: unknown } | undefined)?.receipt as Record<string, unknown> | undefined;
	if (typeof receipt !== "object" || receipt === null || receipt.kind !== kind) return undefined;
	if (kind === "agent" || kind === "group") return readBandReceipt(receipt);
	if (
		kind === "avatar" &&
		Number.isSafeInteger(receipt.assistant) &&
		Number(receipt.assistant) > 0 &&
		Number.isSafeInteger(receipt.index) &&
		Number(receipt.index) >= 0 &&
		typeof receipt.definition === "object" &&
		receipt.definition !== null &&
		!Array.isArray(receipt.definition)
	)
		return {
			kind,
			assistant: receipt.assistant as number,
			index: receipt.index as number,
			definition: receipt.definition as Extract<Receipt, { kind: "avatar" }>["definition"],
		};
	if (
		kind === "skill" &&
		typeof receipt.name === "string" &&
		/^[0-9a-f]{64}$/.test(String(receipt.sha)) &&
		(receipt.by === "agent" || receipt.by === "owner") &&
		typeof receipt.description === "string" &&
		Array.isArray(receipt.files) &&
		receipt.files.every((path) => typeof path === "string")
	)
		return {
			kind,
			name: receipt.name,
			sha: receipt.sha as string,
			by: receipt.by,
			description: receipt.description,
			files: receipt.files as string[],
			...(typeof receipt.invocation === "object" &&
			receipt.invocation !== null &&
			typeof (receipt.invocation as { gateway?: unknown }).gateway === "string" &&
			typeof (receipt.invocation as { message?: unknown }).message === "string"
				? { invocation: receipt.invocation as { gateway: string; message: string } }
				: {}),
		};
	if (
		kind === "artifacts" &&
		Array.isArray(receipt.artifacts) &&
		receipt.artifacts.every(
			(shown) =>
				typeof shown === "object" &&
				shown !== null &&
				/^[0-9a-f]{16}$/.test(String((shown as { id?: unknown }).id)) &&
				Number.isSafeInteger((shown as { n?: unknown }).n) &&
				Number((shown as { n?: unknown }).n) > 0,
		)
	)
		return { kind, artifacts: (receipt.artifacts as { id: string; n: number }[]).map(({ id, n }) => ({ id, n })) };
	if (kind === "fact" && typeof receipt.id === "string" && typeof receipt.text === "string")
		return { kind, id: receipt.id, text: receipt.text };
	if (
		(kind === "routine" || kind === "watch") &&
		typeof receipt.name === "string" &&
		typeof receipt.sha === "string" &&
		(receipt.change === "added" || receipt.change === "changed" || receipt.change === "same")
	) {
		const { name, sha, change } = receipt;
		// a receipt with no id is from before agents had folders, when every file a call wrote was a shared one
		const id = typeof receipt.id === "string" ? receipt.id : name;
		return { kind, id, name, sha, change };
	}
	return undefined;
}

/** The summary a compaction entry holds, without the frame pi-durable gives it for the model. */
function summaryOf(text: string): string {
	return /<summary>\n?([\s\S]*?)\n?<\/summary>\s*$/.exec(text)?.[1] ?? text;
}

export function turnUsage(usage: Usage | undefined): TurnUsage {
	return {
		input: usage?.input ?? 0,
		output: usage?.output ?? 0,
		cacheRead: usage?.cacheRead ?? 0,
		cacheWrite: usage?.cacheWrite ?? 0,
		...(usage?.reasoning === undefined ? {} : { reasoning: usage.reasoning }),
		cost: usage?.cost?.total ?? 0,
	};
}

/** What an entry of a chat says of its runs, as the app draws it: an item that starts one (`startsRun`), its calls. */
export function chatRunEntry(entry: EntryRecord): RunEntry | undefined {
	const item = itemOf(entry);
	if (item === undefined) return undefined;
	return { starts: startsRun(item), calls: item.role === "assistant" ? (item.calls ?? []).map((call) => call.id) : [] };
}

/**
 * `entry` as the app reads it: a routine's trouble that a run failed says how in banda's words, read from the Turn that
 * wrote it (`ranWords`), never the words it kept, which a release before this one wrote as the provider said them.
 */
async function told(harness: Harness, entry: EntryRecord, ctx: Context): Promise<EntryRecord> {
	const data = entry.data as unknown as TroubleData | undefined;
	if (entry.kind !== TROUBLE || data?.trouble !== "failed") return entry;
	const why = await harness.commit((tx) => ranWords(tx, entry.byTaskId), ctx);
	return { ...entry, data: { ...data, why } as unknown as NonNullable<EntryRecord["data"]> };
}

export function itemOf(entry: EntryRecord): Item | undefined {
	const id = Number(entry.id);
	if (entry.kind === WAIT) {
		const ended = entry.data as unknown as WaitEnded;
		return {
			id,
			role: "wait",
			...ended,
			...(ended.ask.type === "approval"
				? { label: ended.ask.label ?? approvalLabel(ended.ask.tool, ended.ask.args) }
				: {}),
		};
	}
	if (entry.kind === EFFECT) {
		const ran = entry.data as unknown as EffectRan;
		return {
			id,
			role: "effect",
			label: ran.label ?? approvalLabel(ran.tool, undefined),
			permission: ran.permission,
			at: ran.at,
		};
	}
	if (entry.kind === PROPOSAL_RESULT) {
		const data = entry.data as { proposal?: unknown; state?: unknown; edited?: unknown } | undefined;
		if (typeof data?.proposal !== "string" || (data.state !== "accepted" && data.state !== "declined"))
			return undefined;
		const edited = proposalEdits(data.edited);
		return {
			id,
			role: "proposalResult",
			proposal: data.proposal,
			state: data.state,
			...(edited === undefined ? {} : { edited }),
		};
	}
	if (entry.kind === PROPOSAL_ENTRY) {
		const proposal = proposalView(entry.data as unknown as Proposal);
		return proposal === undefined
			? { id, role: "notice", text: "Couldn't show this agent change: its recorded definition is invalid." }
			: { id, role: "proposal", proposal };
	}
	// a harness's end wakes its agent; the session's card already says how it ended
	if (entry.kind === HARNESS_ENDED) return undefined;
	// the greeting's input is nobody's words: what the lead sent is the chat's first message
	if (entry.kind === GREETING) return undefined;
	// a held request's end wakes its agent; its approval's card and the activity already say how it ended
	if (entry.kind === RELEASED) return undefined;
	if (entry.kind === AGENT_MESSAGE) {
		const data = entry.data as { from?: unknown; text?: unknown; at?: unknown; call?: unknown } | undefined;
		if (typeof data?.from !== "string" || typeof data.text !== "string") return undefined;
		return {
			id,
			role: "agentMessage",
			from: data.from,
			text: data.text,
			...(typeof data.at === "number" ? { at: data.at } : {}),
			...(typeof data.call === "string" ? { call: data.call } : {}),
		};
	}
	if (entry.kind === "banda.notice") {
		const data = entry.data as { undelivered?: Undelivered; unanswered?: Unanswered } | undefined;
		if (data?.unanswered !== undefined) return { id, role: "notice", text: unansweredText(data.unanswered) };
		return data?.undelivered === undefined
			? undefined
			: { id, role: "notice", text: undeliveredText(data.undelivered) };
	}
	const message: Message | undefined = entry.kind === "banda.skill-load" ? entry.model?.[1] : entry.model?.[0];
	if (entry.kind === CompactionEntry.kind) {
		const reason = (entry.data as { reason?: unknown } | undefined)?.reason;
		return {
			id,
			role: "compaction",
			reason: typeof reason === "string" ? reason : "threshold",
			summary: summaryOf(message === undefined ? "" : textOf(message.content as Parameters<typeof textOf>[0])),
			...(message === undefined ? {} : { at: message.timestamp }),
		};
	}
	// the daemon's words to a nudged run, or its word that the owner decided a proposal (the card shows the decision)
	if (goesOn(entry.kind) || entry.kind === PROPOSAL_DECIDED)
		return {
			id,
			role: "instruction",
			text: message ? textOf(message.content) : "",
			...(message ? { at: message.timestamp } : {}),
		};
	if (entry.kind === WAKE) {
		const data = entry.data as unknown as WakeData;
		const ask = message === undefined ? undefined : wakeAsk(textOf(message.content));
		return {
			id,
			role: "wake",
			routine: data.routine,
			text: data.description,
			...(data.owner === true ? { owner: true as const } : {}),
			// in its run's own conversation the wake is what the model read: the routine's words are in it
			...(ask === undefined ? {} : { ask }),
			...(message === undefined ? {} : { worked: true as const }),
			// a run apart from the chat draws its line with no model message: it says when it was due
			at: message ? message.timestamp : data.due,
		};
	}
	// what a routine's run sent, drawn as the agent's message
	if (entry.kind === ROUTINE_SAID) {
		const data = entry.data as unknown as RoutineSaidData;
		return {
			id,
			role: "assistant",
			text: "",
			calls: [{ id: data.call, name: "message_user", args: { text: data.text } }],
			at: data.at,
		};
	}
	if (entry.kind === TROUBLE) {
		const data = entry.data as unknown as TroubleData;
		return { id, role: "notice", text: troubleText(data), routine: data, at: data.at };
	}
	if (entry.kind === ROUTINE_ENDED) {
		const data = entry.data as unknown as EndedData;
		return {
			id,
			role: "ended",
			routine: data.routine,
			name: data.name,
			text: data.description,
			why: data.why,
			at: data.at,
		};
	}
	if (entry.kind === WATCH_TROUBLE) {
		const data = entry.data as unknown as WatchTroubleData;
		return { id, role: "notice", text: watchTroubleText(data), watch: data, at: data.at };
	}
	if (entry.kind === WATCH_WAKE || entry.kind === WATCH_TELL) {
		const data = entry.data as unknown as WatchWakeData;
		return {
			id,
			role: "watch",
			watch: data.watch,
			object: data.object,
			changes: data.changes,
			text: `${data.object.name}: ${data.changes.join(", ")}`,
			...(entry.kind === WATCH_TELL ? { tell: true as const } : {}),
			...(data.ended === undefined ? {} : { ended: data.ended }),
			...(data.resumed === true ? { resumed: true as const } : {}),
			...(data.gap === true ? { gap: true as const } : {}),
			...(data.burst === undefined ? {} : { burst: data.burst }),
			at: data.at,
		};
	}
	if (message?.role === "user") {
		const data = entry.data as { origin?: Origin; message?: string; files?: Attachment[]; said?: string } | undefined;
		const images = typeof message.content === "string" ? 0 : message.content.filter((p) => p.type === "image").length;
		return {
			id,
			role: "user",
			// what the sender wrote: the model's text also names the attachments, which show as files
			text: data?.said ?? textOf(message.content),
			...(images === 0 ? {} : { images }),
			at: message.timestamp,
			...(data?.origin === undefined ? {} : { origin: data.origin }),
			...(data?.message === undefined ? {} : { message: data.message }),
			...(data?.files === undefined ? {} : { files: data.files }),
			...(entry.kind === ARTIFACT_EDIT
				? {
						artifact: { id: String((entry.data as { id?: unknown }).id), n: Number((entry.data as { n?: unknown }).n) },
					}
				: {}),
		};
	}
	if (message?.role === "assistant") {
		const thought = thinkingMs(message);
		const thinking = message.content
			.flatMap((block) => (block.type === "thinking" ? [block.thinking] : []))
			.join("\n\n");
		const error =
			message.stopReason === "error"
				? answerWords(message)
				: message.stopReason === "aborted"
					? "interrupted"
					: undefined;
		const outage = message.stopReason === "error" ? signInOutage(message) : undefined;
		const calls = message.content.flatMap((block): ToolCall[] =>
			block.type === "toolCall" ? [{ id: block.id, name: block.name, args: block.arguments }] : [],
		);
		return {
			id,
			role: "assistant",
			stop: message.stopReason,
			text: textOf(message.content),
			...(thinking === "" ? {} : { thinking }),
			at: message.timestamp,
			...(thought === undefined ? {} : { thinkingMs: thought }),
			...(error === undefined ? {} : { error }),
			...(outage === undefined ? {} : { signIn: outage }),
			...(calls.length === 0 ? {} : { calls }),
			model: `${message.provider}/${message.model}`,
			usage: turnUsage(message.usage),
		};
	}
	if (message?.role === "toolResult") {
		const diagnostics = (entry.data as { diagnostics?: unknown } | undefined)?.diagnostics;
		const notes = (Array.isArray(diagnostics) ? diagnostics : []).flatMap((d): ToolNote[] =>
			typeof d === "object" && d !== null && typeof d.message === "string"
				? [{ severity: d.severity ?? "info", code: typeof d.code === "string" ? d.code : "", text: d.message }]
				: [],
		);
		const patch = (message.details as { patch?: unknown } | undefined)?.patch;
		const images = message.content.filter((p) => p.type === "image").length;
		const receipt = receiptOf(message.toolName, message.isError, message.details);
		// only a message tool's result carries citations, and only once its message was sent (a question that then
		// expired or was cancelled is an error of the call, not of the message): no other tool's result can pose as one
		const citations = isMessageTool(message.toolName) ? readCitations(message.details) : undefined;
		return {
			id,
			role: "tool",
			call: message.toolCallId,
			name: message.toolName,
			text: withoutRemarks(message.content, Array.isArray(diagnostics) ? diagnostics : []),
			error: message.isError,
			at: message.timestamp,
			...(typeof message.durationMs === "number" ? { durationMs: message.durationMs } : {}),
			...(notes.length === 0 ? {} : { notes }),
			...(typeof patch === "string" ? { patch } : {}),
			...(images === 0 ? {} : { images }),
			...(receipt === undefined ? {} : { receipt }),
			...(citations === undefined ? {} : { citations }),
		};
	}
	return undefined;
}

/**
 * Every routed chat, most recently addressed first. `name` says a provider as the owner knows it ("Anthropic"): with it,
 * a chat whose provider's sign-in fails to renew says so (`ChatRow.waits`), derived from `SignInTrouble` alone.
 */
export async function chats(
	harness: Harness,
	ctx: Context = context,
	name?: (provider: string) => string,
): Promise<ChatRow[]> {
	// the newest admission is the newest message, whichever route it came by
	const homes = (await harness.snapshot(Routes, ctx))?.chats ?? {};
	const latest = new Map(Object.entries(homes).map(([id, home]) => [Number(id), home.lastAdmit ?? 0]));
	const now = await status(harness, ctx);
	const tiers = (await harness.snapshot(ChatTier, ctx))?.chats ?? {};
	const reads = (await harness.snapshot(ChatReads, ctx))?.chats ?? {};
	// a routine fails while its runs keep failing: one that answered since says nothing of a failure it told before
	const failing = new Set(
		Object.entries((await harness.snapshot(Routines, ctx))?.routines ?? {}).flatMap(([id, record]) =>
			record.failing !== undefined && record.gone === undefined ? [id] : [],
		),
	);
	// a routine's run's task shows in the chat the run speaks in, as its approvals do
	const parked = new Set(now.parked.map((task) => task.displayChat ?? task.chat));
	const signIns = name === undefined ? {} : ((await harness.snapshot(SignInTrouble, ctx))?.providers ?? {});
	/** What chat `chat` waits for: the provider it thinks with, while that one's renewal fails. */
	const waitsIn = async (chat: number) => {
		if (name === undefined || Object.keys(signIns).length === 0) return undefined;
		const provider = (await harness.snapshot(AgentDoc, chat as ConversationId, ctx))?.model?.provider;
		const failing = provider === undefined ? undefined : signIns[provider];
		return provider === undefined || failing === undefined ? undefined : signInWait(provider, failing, name);
	};
	const rows = await Promise.all(
		now.chats.map(async (row) => {
			const at = await lastSaid(harness, row.chat, ctx);
			const tier = tiers[row.chat];
			const wait = now.waits.find((open) => (open.displayChat ?? open.chat) === row.chat);
			const conversation = await harness.conversation(row.chat as ConversationId, ctx);
			const newest = await Promise.all(
				((await conversation?.entries({ order: "descending" }, 200, undefined, ctx))?.items ?? []).map((entry) =>
					told(harness, entry, ctx),
				),
			);
			// each reader stops at what answers it, most often among the newest few: an entry is read once, when first asked
			const read = new Map<number, Item | undefined>();
			const itemAt = (index: number) => {
				if (!read.has(index)) read.set(index, itemOf(newest[index] as EntryRecord));
				return read.get(index);
			};
			const items = function* () {
				for (let index = 0; index < newest.length; index++) yield itemAt(index);
			};
			const marks = function* () {
				for (let index = 0; index < newest.length; index++) {
					const mark = markOf(newest[index] as EntryRecord, itemAt(index));
					if (mark !== undefined) yield mark;
				}
			};
			const last = lastWords(items(), wait === undefined ? undefined : { call: wait.call, words: askWords(wait.ask) });
			const waits = await waitsIn(row.chat);
			const face = parked.has(row.chat)
				? ("failed" as const)
				: rowState(marks(), reads[row.chat] ?? 0, (routine) => failing.has(routine));
			return {
				...row,
				...(isAgentMain(row.origin) ? { main: true as const } : {}),
				...(await unread(harness, row.chat, reads[row.chat] ?? 0, ctx)),
				read: reads[row.chat] ?? 0,
				...(last === undefined
					? {}
					: { excerpt: last.text, by: last.by, ...(last.at === undefined ? {} : { said: last.at }) }),
				...(wait === undefined ? {} : askOf(wait.ask)),
				...(face === undefined ? {} : { look: face }),
				...(tier === undefined ? {} : { tier: tier.tier, ...(tier.custom === true ? { custom: true as const } : {}) }),
				...(waits === undefined ? {} : { waits }),
				title: await title(harness, row.chat, ctx),
				...(at === undefined ? {} : { at }),
			};
		}),
	);
	return rows.sort((a, b) => (latest.get(b.chat) ?? 0) - (latest.get(a.chat) ?? 0));
}

/** A routine's trouble in the daemon's words, as the raw transcript and a chat's excerpt say it. */
export function troubleText(data: TroubleData): string {
	const what = `Routine "${data.description}"`;
	if (data.trouble === "failed") return `${what} failed: ${data.why}`;
	if (data.trouble === "stalled") return `${what} skipped its ${localTime(data.due)} run: its last run is still going`;
	return `${what} paused: it ran ${data.runsADay} times today, the most it may`;
}

/** A routine a run ended, as its line says it: its title, as its row says it, and why. */
export function endedText(item: { readonly name: string; readonly text: string; readonly why: string }): string {
	return endedWords(routineTitle(item.name, item.text), item.why);
}

/**
 * A watch unable to look for an hour, paused alone at its wakes a day, or reading nothing since its connection cannot
 * read its kind, in the daemon's words.
 */
export function watchTroubleText(data: WatchTroubleData): string {
	if (data.wakesADay !== undefined)
		return `${data.name}: paused: it woke ${data.wakesADay} times today, the most it may`;
	if (data.unreadable === true) return `${data.name}: ${data.why}`;
	return `${data.name}: can't reach ${data.service ?? "it"} since ${localTime(data.since)}: ${data.why}`;
}

/**
 * Count what reached the owner after entry `after`: as `unread`, speaking calls that show words, files or a browser, a
 * routine's trouble and a watch's, a routine a run ended, never a question (its ask says it), the model's notes or tool
 * results; as `reactions`, emoji on the owner's messages, which are never unread.
 */
async function unread(
	harness: Harness,
	id: number,
	after: number,
	ctx: Context,
): Promise<{ unread: number; reactions: number }> {
	const chat = await harness.conversation(id as ConversationId, ctx);
	if (chat === undefined) return { unread: 0, reactions: 0 };
	const calls: ToolCall[] = [];
	const results = new Map<string, Extract<Item, { role: "tool" }>>();
	let troubles = 0;
	let cursor: Parameters<typeof chat.entries>[2];
	do {
		const page = await chat.entries({ minEntryId: (after + 1) as EntryId, order: "ascending" }, PAGE, cursor, ctx);
		for (const entry of page.items) {
			const item = itemOf(entry);
			// a routine a run ended is news too, though no trouble: something the owner allowed stopped
			if (
				(item?.role === "notice" && (item.routine !== undefined || item.watch !== undefined)) ||
				item?.role === "ended"
			)
				troubles++;
			if (item?.role === "tool") results.set(item.call, item);
			if (item?.role === "assistant")
				calls.push(
					...(item.calls ?? [])
						.filter((call) => call.name !== MESSAGE_GROUP && isMessageTool(call.name))
						.map((call) => ({ ...call, args: messageArgs(call.name, call.args) })),
				);
		}
		cursor = page.next;
	} while (cursor !== undefined);
	const words = (part: unknown) => typeof part === "string" && part.trim() !== "";
	const replies = calls.filter((call) => {
		const args = call.args;
		// a message that asks is never unread, open or answered, its words with it: its ask says it while open, and
		// answered (a notification will do) the owner has acted on it
		if (words(args.question)) return false;
		return (
			words(args.text) ||
			(Array.isArray(args.files) && args.files.some((path) => typeof path === "string")) ||
			args.view === "browser"
		);
	}).length;
	const reactions = calls.filter((call) => words(call.args.reaction) && results.get(call.id)?.error !== true).length;
	return { unread: replies + troubles, reactions };
}

/**
 * The newest thing that reached the owner in chat `id`, as the band's row shows it and orders by: the owner's own
 * message, an agent's message (its words, else its question, its files, its browser), or the open ask
 * `ask` names by its call; one plain line, who it came from and when. A run's own steps never count: a row moves only
 * when something reaches the owner. Undefined before anything did.
 */
function lastWords(
	newest: Iterable<Item | undefined>,
	ask?: { readonly call?: string | undefined; readonly words: string },
): { text: string; by: "owner" | "agent"; at?: number } | undefined {
	const line = (text: string) => plain(text).slice(0, 160);
	const name = (path: unknown) => (typeof path === "string" ? (path.split("/").at(-1) ?? path) : "");
	for (const item of newest) {
		// a routine in trouble reached the owner: its line is news, as a reply is
		if (item?.role === "notice" && item.routine !== undefined)
			return { text: line(item.text), by: "agent", ...(item.at === undefined ? {} : { at: item.at }) };
		if (item?.role === "ended") return { text: line(endedText(item)), by: "agent", at: item.at };
		// an ask the owner answered is the owner's newest act in the chat: it orders the row as a message does, and its
		// words say it is done, so an answered question never reads as the open one it was
		if (item?.role === "wait" && item.outcome === "answered")
			return {
				text: line(
					item.ask.type === "approval"
						? `${item.answer === "approve" ? "Approved" : "Declined"}: ${item.label ?? askWords(item.ask)}`
						: `Answered: ${askWords(item.ask)}`,
				),
				by: "owner",
				at: item.at,
			};
		if (item?.role === "user") {
			const files = (item.files ?? []).map((file) => file.name);
			const words = typeof item.text === "string" ? item.text.trim() : "";
			if (words !== "" || files.length > 0)
				return {
					text: words !== "" ? line(words) : `Sent ${files.join(", ")}`,
					by: "owner",
					...(item.at === undefined ? {} : { at: item.at }),
				};
			continue;
		}
		if (item?.role !== "assistant") continue;
		const at = item.at === undefined ? {} : { at: item.at };
		for (const call of [...(item.calls ?? [])].reverse()) {
			if (ask?.call !== undefined && call.id === ask.call) return { text: line(ask.words), by: "agent", ...at };
			if (call.name === MESSAGE_GROUP || !isMessageTool(call.name)) continue;
			// a reaction is never news: the row keeps the words before it, and its place
			const { text, question, files, view } = messageArgs(call.name, call.args);
			const words = [text, question].find((part) => typeof part === "string" && part.trim() !== "");
			if (typeof words === "string") return { text: line(words), by: "agent", ...at };
			if (Array.isArray(files) && files.length > 0)
				return { text: `Sent ${files.map(name).filter(Boolean).join(", ")}`, by: "agent", ...at };
			if (view === "browser") return { text: "Shared what it sees in its browser", by: "agent", ...at };
		}
	}
	return undefined;
}

/** An open ask in a few words, for the row: the question, or what the approval would do. */
/** What a row says of the ask open in it: its few words, and whether it is a question for the owner. */
export function askOf(ask: Ask): { readonly ask: string; readonly question?: true } {
	return ask.type === "question" ? { ask: askWords(ask), question: true } : { ask: askWords(ask) };
}

export function askWords(ask: Ask): string {
	const words = ask.type === "question" ? ask.question : (ask.label ?? ask.tool);
	return plain(words).slice(0, 120);
}

async function title(harness: Harness, id: number, ctx: Context): Promise<string> {
	const chat = await harness.conversation(id as ConversationId, ctx);
	const page = await chat?.entries({ order: "ascending" }, 10, undefined, ctx);
	for (const entry of page?.items ?? []) {
		const item = itemOf(entry);
		if (item?.role === "user" || item?.role === "wake" || (item?.role === "watch" && item.tell === undefined))
			return plain(item.text).slice(0, 120);
	}
	return `chat ${id}`;
}

/** When the chat's newest message was written, from its newest few entries; undefined when none says. */
async function lastSaid(harness: Harness, id: number, ctx: Context): Promise<number | undefined> {
	const chat = await harness.conversation(id as ConversationId, ctx);
	const page = await chat?.entries({ order: "descending" }, 20, undefined, ctx);
	for (const entry of page?.items ?? []) {
		const at = entry.model?.[0]?.timestamp;
		if (typeof at === "number") return at;
	}
	return undefined;
}

/** A message's text as one plain line: markdown's markup dropped, for a title. */
export function plain(markdown: string): string {
	return (
		markdown
			.replace(/```[^\n]*\n?/g, "")
			.replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, "")
			.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
			.replace(/(\*\*|~~|`)(\S(?:.*?\S)?)\1/g, "$2")
			// single `*` or `_` emphasis only between non-word characters, so snake_case stays
			.replace(/(^|\W)(__|\*|_)(\S(?:.*?\S)?)\2(?=\W|$)/g, "$1$3")
			.replace(/\s+/g, " ")
			.trim()
	);
}

/** The `n`th image of a transcript item (an entry id), or undefined. */
/**
 * The `n`th file of the message `message_user` call `call` sent in chat `id`, as it was sent; undefined when
 * there is none.
 */
export async function messageFile(
	harness: Harness,
	id: number,
	call: string,
	n: number,
	ctx: Context = context,
): Promise<Attachment | undefined> {
	return harness.commit(async (tx) => {
		let cursor: Parameters<typeof tx.scanTasks>[2];
		do {
			const page = await tx.scanTasks({ kind: "banda.message", conversationId: id as ConversationId }, 100, cursor);
			const found = page.items.find((task) => (task.input as { call?: string }).call === call);
			if (found === undefined) {
				cursor = page.next;
				continue;
			}
			const file = (found.input as unknown as { out: Outbound }).out.files?.[n];
			// a file is known by its blob; anything else is not one this daemon can serve
			return typeof file?.sha === "string" && /^[0-9a-f]{64}$/.test(file.sha) ? file : undefined;
		} while (cursor !== undefined);
		return undefined;
	}, ctx);
}

/** One item of chat `id`'s transcript, by its entry id; undefined when there is none. */
export async function item(
	harness: Harness,
	id: number,
	entry: number,
	ctx: Context = context,
): Promise<Item | undefined> {
	const chat = await harness.conversation(id as ConversationId, ctx);
	const page = await chat?.entries({ minEntryId: entry as EntryId, maxEntryId: entry as EntryId }, 1, undefined, ctx);
	const found = page?.items[0];
	return found === undefined ? undefined : itemOf(await told(harness, found, ctx));
}

export async function image(
	harness: Harness,
	id: number,
	item: number,
	n: number,
	ctx: Context = context,
): Promise<{ data: Buffer; mimeType: string } | undefined> {
	const chat = await harness.conversation(id as ConversationId, ctx);
	const page = await chat?.entries({ minEntryId: item as EntryId, maxEntryId: item as EntryId }, 1, undefined, ctx);
	const content = page?.items[0]?.model?.[0]?.content;
	if (content === undefined || typeof content === "string") return undefined;
	const found = content.filter((part) => part.type === "image")[n];
	return found === undefined ? undefined : { data: Buffer.from(found.data, "base64"), mimeType: found.mimeType };
}

/** The tasks that are timers over their own docs: their waking and sleeping is no news, what they did is in the docs. */
const TIMERS: ReadonlySet<string> = new Set([ROUTINE_TASK, WATCH_TASK]);

/**
 * Whether a task graph frame is news to the shell: a routine's or a watch's task waking, sleeping or ending is not
 * (their docs say what they did, and those push what reads them); any other task's change is, as is one of theirs
 * blocked, a change to a task's conversations, or the graph replaced whole. `before` is the graph the frame moved from,
 * which names a task the frame deleted.
 */
export function graphNews(ops: readonly Op[], before: TaskGraph | undefined): boolean {
	return ops.some((op) => {
		if (op[0] === "r") return true;
		const path = op[1];
		if (path.length !== 2 || path[0] !== "tasks") return true;
		const node = op[0] === "s" ? (op[2] as TaskGraphNode | null) : before?.tasks[String(path[1])];
		return node === undefined || node === null || !TIMERS.has(node.kind) || node.blocked !== undefined;
	});
}

/** What the shell stream pushes besides the chats and the companion. */
export type ShellSources = {
	readonly agents: () => Promise<AgentView[]>;
	readonly memory: () => Promise<MemoryView>;
	readonly control: () => Promise<ControlView>;
	/** The companion's computer as it is now. */
	readonly computer?: () => ComputerView;
	/** Its connections and the tools it made, with the changes waiting. */
	readonly capabilities?: () => Promise<CapabilitiesView>;
	/** Each agent's browser as it is now: open, whose, who holds it. */
	readonly browsers?: () => readonly AgentBrowserView[];
	/** The areas' own events and the docs they watch (`routes/area.ts`). */
	readonly areas?: readonly Area[];
	/** The API the stream's client speaks (`x-banda-api`), whose form the areas' events take; this build's when absent. */
	readonly api?: number;
	/** A provider as the owner knows it, so a chat says what it waits for (`chats`). */
	readonly name?: (provider: string) => string;
};

export type ShellChange = "all" | "computer" | "browsers";
type RuntimeShellPart = Exclude<ShellChange, "all">;

/**
 * Write the shell to `write`: the chat list, the companion, the control room, the agents, memory, the computer, the
 * capabilities, the browsers and each area's events, each when it changed since last written; then again whenever the
 * task graph (a task that is not a timer), the docs the shell reads or `subscribe` (tool and owner changes) say something
 * changed, until `signal` aborts. Runtime notifications read only their computer or browsers source. A change to a doc
 * an area owns (`Area.own`) writes that area's events alone. Changes in a burst are written once.
 */
export async function shell(
	harness: Harness,
	{ agents, control, memory, computer, capabilities, browsers, areas = [], api = API, name }: ShellSources,
	subscribe: (listener: (change: ShellChange) => void) => () => void,
	write: (event: ShellEvent) => void,
	signal: AbortSignal,
	ctx: Context = context,
): Promise<void> {
	let timer: NodeJS.Timeout | undefined;
	/** The push a permission's expiry owes, armed by the push that saw the permission. */
	let expiry: NodeJS.Timeout | undefined;
	let listed = "";
	let said = "";
	let room = "";
	let staff = "";
	let known = "";
	let offered = "";
	let machine = "";
	let browsing = "";
	// each area event as last written, by its type: written again only when it changed
	const told = new Map<string, string>();
	const tell = async () => {
		const now = await companion(harness, ctx);
		// written when it changed, so a busy task graph does not repeat it
		if (JSON.stringify(now) !== said) {
			said = JSON.stringify(now);
			write({ type: "companion", companion: now });
		}
	};
	/** `area`'s events, each written when it changed since last written. */
	const pushArea = async (area: Area) => {
		if (area.shell === undefined) return;
		try {
			for (const event of await area.shell(api)) {
				const now = JSON.stringify(event);
				if (told.get(event.type) === now) continue;
				told.set(event.type, now);
				write(event);
			}
		} catch {
			// the store closed, or what the area reads is not up: a later change tries again
		}
	};
	const pushComputer = () => {
		if (computer === undefined) return;
		const now = computer();
		if (JSON.stringify(now) !== machine) {
			machine = JSON.stringify(now);
			write({ type: "computer", computer: now });
		}
	};
	const pushBrowsers = () => {
		if (browsers === undefined) return;
		const now = browsers();
		if (JSON.stringify(now) !== browsing) {
			browsing = JSON.stringify(now);
			write({ type: "browsers", browsers: now });
		}
	};
	const pushPart = async (part: Area | RuntimeShellPart) => {
		if (part === "computer") pushComputer();
		else if (part === "browsers") pushBrowsers();
		else await pushArea(part);
	};
	/** The whole shell, each part written when it changed. */
	const push = async () => {
		try {
			const rows = await chats(harness, ctx, name);
			if (JSON.stringify(rows) !== listed) {
				listed = JSON.stringify(rows);
				write({ type: "chats", rows });
			}
		} catch {
			// the store closed under the stream, which ends with it
			return;
		}
		pushComputer();
		pushBrowsers();
		try {
			const now = await control();
			if (JSON.stringify(now) !== room) {
				room = JSON.stringify(now);
				write({ type: "control", control: now });
			}
			// a permission's `until` passing changes the control room with no doc moving: the shell is pushed again then
			const soonest = Math.min(...now.permissions.flatMap((each) => (each.until === undefined ? [] : [each.until])));
			clearTimeout(expiry);
			expiry = undefined;
			if (Number.isFinite(soonest) && soonest > Date.now())
				expiry = setTimeout(() => void changed(), Math.min(soonest - Date.now() + 1, 2_147_483_647));
			await tell();
		} catch {
			// the store closed under the stream, which ends with it
			return;
		}
		try {
			const now = await agents();
			if (JSON.stringify(now) !== staff) {
				staff = JSON.stringify(now);
				write({ type: "agents", agents: now });
			}
		} catch {
			// the box is not up; a later change tries again
		}
		try {
			const remembered = await memory();
			// written when it changed: reading the box's files is not, by itself, news
			if (JSON.stringify(remembered) !== known) {
				known = JSON.stringify(remembered);
				write({ type: "memory", memory: remembered });
			}
		} catch {
			// the store closed under the stream, which ends with it
		}
		for (const area of areas) await pushArea(area);
		if (capabilities === undefined) return;
		try {
			const usable = await capabilities();
			// written when it changed, like memory
			if (JSON.stringify(usable) !== offered) {
				offered = JSON.stringify(usable);
				write({ type: "capabilities", capabilities: usable });
			}
		} catch {
			// the box is not up, or the store closed: a later change tries again
		}
	};
	let whole = true;
	const partial = new Set<Area | RuntimeShellPart>();
	// pushes in flight, so the stream ends only after them: none writes into a response that ended
	const pushing = new Set<Promise<void>>();
	// one push at a time, in the order asked: a push that read before a change never writes after one that read later,
	// which would leave the app showing what was, with nothing to correct it until the next change
	let last: Promise<void> = Promise.resolve();
	const pushed = () => {
		timer = undefined;
		const running = last
			.then(async () => {
				const all = whole;
				const some = [...partial];
				whole = false;
				partial.clear();
				if (all) await push();
				else await Promise.all(some.map(pushPart));
			})
			.finally(() => pushing.delete(running));
		last = running.catch(() => {});
		pushing.add(running);
		return running;
	};
	const changed = async (part: Area | ShellChange = "all") => {
		// the computer is read as it is now, at no cost, so it is written at once rather than behind a push still reading
		// slow things (the box's files, a connection): written so, it is never older than what a later push writes
		if ((part === "all" || part === "computer") && !signal.aborted) pushComputer();
		if (part === "all") whole = true;
		else partial.add(part);
		timer ??= setTimeout(() => void pushed(), 100);
	};
	// watching before the first push, so a change while it reads is pushed after it
	const graph = await harness.watchTaskGraph(ctx);
	let before = graph?.value;
	const watches = [
		graph,
		await harness.watchDoc(Routes, ctx),
		await harness.watchDoc(ChatReads, ctx),
		await harness.watchDoc(Accepted, ctx),
		await harness.watchDoc(Companion, ctx),
		await harness.watchDoc(Routines, ctx),
		await harness.watchDoc(Control, ctx),
		await harness.watchDoc(ActivityLog, ctx),
		await harness.watchDoc(Permissions, ctx),
		await harness.watchDoc(Connected, ctx),
		...(await Promise.all(areas.flatMap((area) => area.watch ?? []).map((doc) => harness.watchDoc(doc, ctx)))),
	];
	// a timer's task waking and sleeping is not news: its doc says what it did, and pushes what reads it
	graph?.start(async (call) => {
		if (call.kind !== "value") return;
		if (graphNews(call.ops, before)) await changed();
		before = call.value;
	});
	for (const watch of watches.slice(1)) watch?.start(() => changed());
	for (const area of areas)
		for (const doc of area.own ?? []) {
			const own = await harness.watchDoc(doc, ctx);
			own?.start(() => changed(area));
			watches.push(own);
		}
	const unsubscribe = subscribe((change) => void changed(change));
	await pushed();
	try {
		// a client gone during the first push has aborted already: a listener would wait for nothing, forever
		if (!signal.aborted)
			await new Promise<void>((resolve) => {
				signal.addEventListener("abort", () => resolve(), { once: true });
				// a doc not made yet has no watch, and nothing to close
				void Promise.race(watches.flatMap((watch) => (watch === undefined ? [] : [watch.closed]))).then(() =>
					resolve(),
				);
			});
	} finally {
		unsubscribe();
		clearTimeout(timer);
		clearTimeout(expiry);
		for (const watch of watches) await watch?.stop();
		await Promise.all(pushing);
	}
}

export type PageQuery = {
	/** Items with an id above `after` (exclusive), oldest first; otherwise the newest, going back. */
	readonly after?: number;
	/** Items with an id below `before` (exclusive). */
	readonly before?: number;
	/** Items with an id up to `through` (inclusive). */
	readonly through?: number;
};

/** One page of a transcript, or undefined when there is no such chat. */
export async function items(
	harness: Harness,
	id: number,
	query: PageQuery,
	ctx: Context = context,
): Promise<ItemPage | undefined> {
	const chat = await harness.conversation(id as ConversationId, ctx);
	if (chat === undefined) return undefined;
	const max = Math.min(query.before === undefined ? Infinity : query.before - 1, query.through ?? Infinity);
	const order = query.after === undefined ? "descending" : "ascending";
	const range = {
		order,
		...(query.after === undefined ? {} : { minEntryId: (query.after + 1) as EntryId }),
		...(max === Infinity ? {} : { maxEntryId: max as EntryId }),
	} as const;
	const found: Item[] = [];
	let messages = 0;
	let scanned = 0;
	let last: number | undefined;
	let cursor: Parameters<typeof chat.entries>[2];
	/** The entries read, oldest first once the scan is over: an entry's run is known from the input before it. */
	const read: EntryRecord[] = [];
	// forward (`after`, the live tail) one step; back in time, steps until the page holds enough to read
	do {
		const page = await chat.entries(range, PAGE, cursor, ctx);
		for (const entry of page.items) {
			last = Number(entry.id);
			read.push(entry);
			const item = itemOf(entry);
			if (item === undefined) continue;
			if (item.role === "user" || (item.role === "assistant" && item.text.trim() !== "")) messages++;
		}
		scanned += page.items.length;
		cursor = page.next;
	} while (order === "descending" && cursor !== undefined && messages < PAGE_MESSAGES && scanned < PAGE_SCAN);
	if (order === "descending") read.reverse();
	// the lead's greeting is nobody's input, and how its run ended is the first-run screen's to say: an answer that
	// errored in that run draws nothing, as its input does. A run is what follows an input, of any named kind
	// (`isInputKind`), drawn or not; for the oldest entry of a page cut inside a run, the entries before the page say
	const first = read[0];
	let greeting = first === undefined || isInputKind(first.kind) ? false : await greetingBefore(chat, first, ctx);
	for (const entry of read) {
		if (isInputKind(entry.kind)) greeting = entry.kind === GREETING;
		const item = itemOf(await told(harness, entry, ctx));
		if (item === undefined) continue;
		if (greeting && item.role === "assistant" && item.error !== undefined) continue;
		found.push(item);
	}
	return {
		items: found,
		// the cursor would only continue this scan; the last id scanned bounds the next one just as well
		...(cursor === undefined || last === undefined ? {} : { next: last }),
	};
}

/** Whether `entry` is in a greeting's run: the newest input of any kind before it is the greeting's. */
async function greetingBefore(
	chat: NonNullable<Awaited<ReturnType<Harness["conversation"]>>>,
	entry: EntryRecord,
	ctx: Context,
): Promise<boolean> {
	let cursor: Parameters<typeof chat.entries>[2];
	const range = { order: "descending", maxEntryId: (Number(entry.id) - 1) as EntryId } as const;
	do {
		const page = await chat.entries(range, PAGE, cursor, ctx);
		for (const before of page.items) if (isInputKind(before.kind)) return before.kind === GREETING;
		cursor = page.next;
	} while (cursor !== undefined);
	return false;
}

/**
 * How full chat `id`'s context is, against its budget; undefined when there is no such chat. Derived: the newest
 * answer's usage, the thresholds pi-durable acts on, and its live and usage docs.
 */
export async function chatContext(
	harness: Harness,
	id: number,
	models: Pick<Models, "getModel">,
	ctx: Context = context,
): Promise<ChatContext | undefined> {
	const chat = await harness.conversation(id as ConversationId, ctx);
	if (chat === undefined) return undefined;
	const ref = (await chat.agent(ctx)).model;
	const window = ref === undefined ? undefined : models.getModel(ref.provider, ref.modelId)?.contextWindow;
	const view = await chat.context(ctx);
	let tokens: number | undefined;
	for (let i = view.entries.length - 1; i >= 0 && tokens === undefined; i--) {
		const message = view.entries[i]?.model?.[0];
		if (message?.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted") continue;
		const u = message.usage;
		const total = u.input + u.cacheRead + u.cacheWrite + u.output;
		if (total > 0) tokens = total;
	}
	const live = await harness.snapshot(LiveDoc, id as ConversationId, ctx);
	const usage = await harness.snapshot(UsageDoc, id as ConversationId, ctx);
	const spent = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
	for (const bucket of [usage?.models ?? {}, usage?.tools ?? {}])
		for (const u of Object.values(bucket) as unknown as Usage[]) {
			spent.input += u.input;
			spent.output += u.output;
			spent.cacheRead += u.cacheRead;
			spent.cacheWrite += u.cacheWrite;
			spent.cost += u.cost?.total ?? 0;
		}
	const policy = window === undefined || window <= 0 ? undefined : budgetPolicy(window);
	const budget = policy === undefined || window === undefined ? undefined : window - policy.reserveTokens;
	return {
		...(ref === undefined ? {} : { model: `${ref.provider}/${ref.modelId}` }),
		...(window === undefined ? {} : { window }),
		...(tokens === undefined ? {} : { tokens }),
		...(budget === undefined || policy === undefined
			? {}
			: { budget, ...(policy.backgroundTokens > 0 ? { background: budget - policy.backgroundTokens } : {}) }),
		...(view.head?.kind === CompactionEntry.kind ? { since: Number(view.head.id) } : {}),
		compacting: (live?.compactions?.length ?? 0) > 0,
		// what the provider said is the store's and the log's: the owner reads banda's words
		...(live?.compactionFailure === undefined ? {} : { failure: modelWords(live.compactionFailure.error) }),
		spent,
	};
}

/**
 * The system prompt and tools chat `id`'s model is sent; undefined when there is no such chat. Read, never built: each
 * request's preparation (pi-durable) renders the agent's sections and tools into `pi.system` entries, and the request
 * sends the context they are part of, so replaying that context's system messages as pi-ai does gives what the
 * request selected by `at` sent (or the newest recorded context when omitted). Empty before a first request.
 */
export async function chatPrompt(
	harness: Harness,
	id: number,
	ctx: Context = context,
	at?: number,
): Promise<ChatPrompt | undefined> {
	const chat = await harness.conversation(id as ConversationId, ctx);
	if (chat === undefined) return undefined;
	if (at !== undefined) {
		const visible = await chat.entries({ minEntryId: at as EntryId, maxEntryId: at as EntryId }, 1, undefined, ctx);
		if (visible.items.length === 0) return undefined;
	}
	const { messages } = await chat.context(ctx, at === undefined ? undefined : { at: at as EntryId });
	return {
		system: getCurrentSystemPrompt(messages),
		tools: getCurrentTools(messages).map((tool) => ({
			name: tool.name,
			description: tool.description,
			parameters: JSON.parse(JSON.stringify(tool.parameters)) as ChatPrompt["tools"][number]["parameters"],
		})),
	};
}

/**
 * The owner's messages in chat `id`'s queue, oldest first: read from pi-durable's inbox, never kept. Only the owner's
 * (`banda.inbound` from the owner): others' and the daemon's own follow-ups are not theirs to see waiting.
 */
export async function queuedInputs(harness: Harness, id: number, ctx: Context = context): Promise<Queued[]> {
	const inbox = await harness.snapshot(InboxDoc, id as ConversationId, ctx);
	return (inbox?.items ?? []).flatMap((queued): Queued[] => {
		if (queued.mode === "write" || queued.entry?.kind !== "banda.inbound") return [];
		const data = queued.entry.data as
			| { origin?: Origin; message?: string; files?: Attachment[]; said?: string }
			| null
			| undefined;
		if (data?.origin?.peer !== OWNER) return [];
		const content = queued.content as string | readonly { type: string; text?: string }[];
		const images = typeof content === "string" ? 0 : content.filter((part) => part.type === "image").length;
		return [
			{
				id: String(queued.id),
				// what the owner wrote, as its entry will show it
				text: data.said ?? textOf(content),
				...(data.message === undefined ? {} : { message: data.message }),
				...(data.files === undefined ? {} : { files: data.files }),
				...(images === 0 ? {} : { images }),
			},
		];
	});
}

/** What a chat's live stream reads of its view: the run, the answer being generated, its tools and newest entries. */
type Snapshot = {
	readonly run?: LiveState["run"];
	readonly generation?: LiveState["generation"];
	readonly tools: readonly ToolSlot[];
	readonly entries: readonly EntryRecord[];
	/** What the chat says of an owner's message no run answered and no entry explains (`unansweredIn`). */
	readonly failed?: string;
};

/** How the inputs of a run settled, as the store keeps them (`pi.live.runFailure.inputs`); none for no inputs. */
type Settled = (inputs: readonly SubmissionId[]) => Promise<readonly (SubmissionRecord | undefined)[]>;

/**
 * What the chat says of an owner's message no run answered and no entry explains, in banda's words: the chat's newest
 * input is a message that came in (`INBOUND`: the owner's, never a wake's, a greeting's or a nudge's), its submission settled unanswered because banda did not have the model (pi-durable's
 * typed `no_model`, which stores no failed answer), and no run is at work. Every part is read from the store, so a
 * page opened later says the same; a later input, answered or not, ends it, as does a run at work. The newest failed
 * run's inputs are where pi-durable keeps which submissions to ask (`pi.live.runFailure`); a model's error is its
 * failed answer's to say (`itemOf`).
 */
async function unansweredIn(view: ConversationView, live: LiveState, settled: Settled): Promise<string | undefined> {
	if (live.run !== undefined || live.runFailure === undefined) return undefined;
	const newest = [...view.entries].reverse().find((entry) => isInputKind(entry.kind));
	if (newest?.kind !== INBOUND) return undefined;
	const records = await settled(live.runFailure.inputs);
	return records.some(
		(record) => record?.status === "unanswered" && record.reason === "no_model" && record.entry === newest.id,
	)
		? failureWords(NO_MODEL)
		: undefined;
}

const snapshotOf = async (view: ConversationView, settled: Settled): Promise<Snapshot> => {
	const live = (view.docs[LiveDoc.definition.kind] ?? {}) as LiveState;
	const failed = await unansweredIn(view, live, settled);
	return {
		...(failed === undefined ? {} : { failed }),
		...(live.run === undefined ? {} : { run: live.run }),
		...(live.generation === undefined ? {} : { generation: live.generation }),
		tools: live.tools ?? [],
		entries: view.entries,
	};
};

/**
 * A chat's live events from its views, one view after another: what changed since the last, in the order a client
 * applies them. `ready` says it whole; `next` says what a later view changed, or `ready` again when the window lost
 * entries the client has not seen (more were appended than the window keeps), so the client fetches them by id.
 */
export function follow(
	write: (event: LiveEvent) => void,
	inputEntry: (inputs: readonly SubmissionId[] | undefined) => Promise<number | undefined>,
	clock: () => number = Date.now,
	settled: Settled = async () => [],
) {
	let partial: Block[] = [];
	let seen: Snapshot = { tools: [], entries: [] };
	let tail = 0;
	// A thinking block's start: the daemon's stamp on the message when the stream carries it, else when it was seen.
	const started = (index: number, message?: AssistantMessage) =>
		(message === undefined ? undefined : thinkingTimes(message).get(index)?.start) ??
		partial[index]?.startedAt ??
		clock();
	// A thinking block ends when a later block begins.
	const opened = (index: number) => {
		const now = clock();
		partial = partial.map((b, i) =>
			i < index && b.type === "thinking" && b.endedAt === undefined ? { ...b, endedAt: now } : b,
		);
	};
	const fromMessage = (message: AssistantMessage) =>
		message.content.map((block, index): Block => {
			const b = blockOf(block);
			if (b.type !== "thinking") return b;
			// Ended: the daemon's stamp, else when this stream saw it end, else now if a later block has begun.
			const end =
				thinkingTimes(message).get(index)?.end ??
				partial[index]?.endedAt ??
				(index < message.content.length - 1 ? clock() : undefined);
			return { ...b, startedAt: started(index, message), ...(end === undefined ? {} : { endedAt: end }) };
		});
	// a model's call's arguments: in its answer, the newest assistant entry, else in the answer being generated
	const argsOf = (snapshot: Snapshot, call: string) => {
		const answer = [...snapshot.entries].reverse().find((entry) => entry.model?.[0]?.role === "assistant")?.model?.[0];
		const block =
			answer?.role === "assistant"
				? answer.content.find((each) => each.type === "toolCall" && each.id === call)
				: snapshot.generation?.message?.content.find((each) => each.type === "toolCall" && each.id === call);
		return block?.type === "toolCall" ? block.arguments : undefined;
	};
	const ready = async (view: ConversationView) => {
		const snapshot = await snapshotOf(view, settled);
		seen = snapshot;
		tail = Number(snapshot.entries.at(-1)?.id ?? view.before ?? 0);
		const input = await inputEntry(snapshot.run?.inputs);
		const message = snapshot.generation?.message as AssistantMessage | undefined;
		partial = [];
		partial = message === undefined ? [] : fromMessage(message);
		const running = snapshot.tools.flatMap((slot): RunningTool[] => {
			if (slot.status === "done") return [];
			const args = argsOf(snapshot, slot.callId);
			const label = doing(slot.name, args);
			return [
				{
					call: slot.callId,
					name: slot.name,
					output: slot.output ?? "",
					...((slot.droppedBytes ?? 0) > 0 ? { dropped: true } : {}),
					...(label === undefined ? {} : { doing: args === undefined ? "working" : label }),
				},
			];
		});
		write({
			type: "ready",
			tail,
			busy: snapshot.run !== undefined,
			...(input === undefined ? {} : { input }),
			...(snapshot.failed === undefined ? {} : { failed: snapshot.failed }),
			partial,
			running,
		});
	};
	// the answer being generated, against the blocks already written: appended text is a delta, anything else a start
	const answering = (message: AssistantMessage | undefined) => {
		if (message === undefined) {
			partial = [];
			return;
		}
		for (let index = partial.length; index < message.content.length; index++) opened(index);
		const blocks = fromMessage(message);
		const grown =
			blocks.length === partial.length &&
			partial.every(
				(known, index) =>
					known.type === blocks[index]?.type &&
					known.call === undefined &&
					blocks[index]?.call === undefined &&
					blocks[index]?.text.startsWith(known.text),
			);
		if (!grown) {
			partial = blocks;
			write({ type: "start", partial });
			return;
		}
		const before = partial;
		partial = blocks;
		blocks.forEach((block, index) => {
			const text = block.text.slice(before[index]?.text.length ?? 0);
			if (text !== "") write({ type: "delta", index, text });
		});
	};
	// the run's inputs: a run hands over to a new task each tool round, the same run with the same inputs
	const runOf = (snapshot: Snapshot) => (snapshot.run === undefined ? undefined : JSON.stringify(snapshot.run.inputs));
	const next = async (view: ConversationView): Promise<"ready" | undefined> => {
		const before = view.before === undefined ? undefined : Number(view.before);
		// entries past the tail left the window before they were read: say it whole again, for the client to fetch them
		if (before !== undefined && before > tail) {
			await ready(view);
			return "ready";
		}
		const now = await snapshotOf(view, settled);
		const was = seen;
		seen = now;
		const slots = new Map(was.tools.map((slot) => [slot.callId, slot]));
		// a call that ended goes before its result entry, as the client expects
		for (const slot of was.tools) {
			if (slot.status === "done") continue;
			const current = now.tools.find((each) => each.callId === slot.callId);
			if (current === undefined || current.status === "done") write({ type: "toolEnd", call: slot.callId });
		}
		// the entries, before the answer being generated: an assistant entry clears the client's answer, so the next
		// answer's blocks follow it
		for (const entry of now.entries) {
			if (Number(entry.id) <= tail) continue;
			tail = Number(entry.id);
			const item = itemOf(entry);
			if (item !== undefined) write({ type: "entry", item });
		}
		// the run, or what is said of an owner's message none answered: that changes with no run to see when the run
		// started and ended between two views
		if (runOf(now) !== runOf(was) || now.failed !== was.failed) {
			if (now.run === undefined)
				write({ type: "busy", busy: false, ...(now.failed === undefined ? {} : { failed: now.failed }) });
			else {
				const input = await inputEntry(now.run.inputs);
				write({ type: "busy", busy: true, ...(input === undefined ? {} : { input }) });
			}
		}
		const message = now.generation?.message as AssistantMessage | undefined;
		if (message !== was.generation?.message) answering(message);
		// a call that started or whose output changed: the model's own calls, not nested ones
		for (const slot of now.tools) {
			if (slot.status === "done") continue;
			const old = slots.get(slot.callId);
			if (old === undefined) {
				const label = doing(slot.name, argsOf(now, slot.callId));
				write({ type: "tool", call: slot.callId, name: slot.name, ...(label === undefined ? {} : { doing: label }) });
			}
			const [had, has] = [old?.output ?? "", slot.output ?? ""];
			if (has === had) continue;
			write(
				has.startsWith(had)
					? { type: "output", call: slot.callId, append: has.slice(had.length) }
					: { type: "output", call: slot.callId, set: has },
			);
		}
		return undefined;
	};
	return { ready, next };
}

/**
 * Stream a chat's live events to `write` until `signal` aborts or the stream ends (the store closed). Resolves
 * with false when there is no such chat.
 */
export async function live(
	harness: Harness,
	id: number,
	write: (event: LiveEvent) => void,
	signal: AbortSignal,
	ctx: Context = context,
): Promise<boolean> {
	const conversation = await harness.conversation(id as ConversationId, ctx);
	if (conversation === undefined) return false;
	// the newest entries and the run's live doc, whose changes say what the run does: commits made while one is being
	// read arrive together, as their newest value
	const stream = await conversation.watch(ctx);
	const inputEntry = async (inputs: readonly SubmissionId[] | undefined) => {
		const first = inputs?.[0];
		if (first === undefined) return undefined;
		const handle = await harness.submission(first, ctx);
		const submission = await handle?.status(ctx);
		return submission?.entry === undefined ? undefined : Number(submission.entry);
	};
	const following = follow(write, inputEntry, Date.now, (inputs) =>
		Promise.all(inputs.map(async (input) => (await harness.submission(input, ctx))?.status(ctx))),
	);
	let inboxSeen = JSON.stringify(stream.value.docs[InboxDoc.definition.kind] ?? null);
	await following.ready(stream.value);
	// the open asks, from the task graph: written whole whenever they change
	let asked = "";
	const asks = async () => {
		try {
			const waits = (await openWaits(harness, id, ctx)).map(
				(wait): ShownWait =>
					wait.ask.type === "approval"
						? { ...wait, label: wait.ask.label ?? approvalLabel(wait.ask.tool, wait.ask.args) }
						: wait,
			);
			const now = JSON.stringify(waits);
			if (now === asked) return;
			asked = now;
			write({ type: "waits", waits });
		} catch {
			// the store closed under the stream, which ends with it
		}
	};
	let queued = Promise.resolve();
	const graph = await harness.watchTaskGraph(ctx);
	graph?.start(async () => {
		queued = queued.then(asks);
	});
	const homes = await Promise.all([
		harness.watchDoc(RoutineRuns, ctx),
		harness.watchDoc(Routes, ctx),
		harness.watchDoc(AgentChats, ctx),
		harness.watchDoc(Accepted, ctx),
		harness.watchDoc(Groups, ctx),
	]);
	for (const home of homes)
		home?.start(async () => {
			queued = queued.then(asks);
		});
	// the owner's messages waiting for the run, from the inbox: written whole whenever it changes, on a line of its own
	// so a slow read of the asks never holds it back
	let waiting = "";
	let inboxed = Promise.resolve();
	const inbox = async () => {
		try {
			const now = JSON.stringify(await queuedInputs(harness, id, ctx));
			if (now === waiting) return;
			waiting = now;
			write({ type: "queued", queued: JSON.parse(now) });
		} catch {
			// the store closed under the stream, which ends with it
		}
	};
	await asks();
	await inbox();
	stream.start(async (call) => {
		if (call.kind !== "value") return;
		if ((await following.next(call.value)) === "ready") {
			// after a fresh `ready` the asks and the queue come again, whether or not they changed
			asked = "";
			waiting = "";
			queued = queued.then(asks);
			inboxed = inboxed.then(inbox);
		}
		const inboxNow = JSON.stringify(call.value.docs[InboxDoc.definition.kind] ?? null);
		if (inboxNow !== inboxSeen) {
			inboxSeen = inboxNow;
			inboxed = inboxed.then(inbox);
		}
	});
	const stop = () => void stream.stop();
	signal.addEventListener("abort", stop, { once: true });
	try {
		await stream.closed;
	} finally {
		signal.removeEventListener("abort", stop);
		await graph?.stop();
		await Promise.all(homes.map((home) => home?.stop()));
		// the asks being read when it stopped are written before the stream ends
		await queued;
		await inboxed;
	}
	return true;
}

/** The owner's text a decided proposal records, as stored: only the fields a proposal's text has, each text. */
function proposalEdits(value: unknown): ProposalEdits | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const edits = Object.fromEntries(
		PROPOSAL_TEXT.flatMap((field) => {
			const text = (value as { [field: string]: unknown })[field];
			return typeof text === "string" ? [[field, text]] : [];
		}),
	) as ProposalEdits;
	return Object.keys(edits).length === 0 ? undefined : edits;
}
