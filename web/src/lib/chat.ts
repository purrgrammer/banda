/**
 * The chat as the owner reads it (DESIGN.md "The app"): derived from the transcript's items, the open asks and
 * the live state, never a second log. The owner's words and the companion's messages (each `message_user` call), a
 * question or an approval as a card, a notice, and one line for work in progress. The model's notes, its thinking, its
 * tool calls and results, and what agents say to each other are never segments: they are the raw transcript's.
 *
 * Pure, so it is unit-tested beside the server's tests; it imports types alone.
 */

import { endedWords } from "../../../src/core/routine-title.ts";
import type { TroubleData } from "../../../src/core/routines.ts";
import { isOwnerMessage, MESSAGE_AGENT, messageArgs, PROPOSE_AVATAR } from "../../../src/core/toolsets.ts";
import type { WatchTroubleData } from "../../../src/core/watches.ts";
import type {
	Answer,
	Ask,
	Item,
	PermissionScope,
	Queued,
	RoutineView,
	RunningTool,
	ShownWait,
} from "../../../src/server/api.ts";
import { routineTitle } from "../app/titles.ts";
import { permissionWhen } from "./permissions.ts";
import { SEGMENTERS } from "./segments/index.ts";
import type { AreaSegment, ViewContext } from "./segments/types.ts";

type Question = Extract<Ask, { type: "question" }>;
type Approval = Extract<Ask, { type: "approval" }>;

/** A file a message carries: the owner's by blob, the companion's by the call that sent it and its place. */
export type SegmentFile =
	| { readonly kind: "blob"; readonly name: string; readonly sha: string; readonly image: boolean }
	| {
			readonly kind: "sent";
			readonly name: string;
			readonly call: string;
			readonly n: number;
			readonly image: boolean;
			/** Its message was delivered: until then the daemon may not hold its bytes yet. */
			readonly ready: boolean;
	  }
	| { readonly kind: "item"; readonly name: string; readonly item: number; readonly n: number; readonly image: true };

/** How an ask ended, in words, and its raw outcome. */
export type Ended = {
	readonly outcome: "answered" | "dismissed" | "expired" | "cancelled";
	readonly answer?: Answer;
	/** A typed answer appears as the owner's message beneath the question. */
	readonly inChat?: boolean;
	/** What was picked or answered, or why there was no answer, as the card says it. */
	readonly said: string;
};

/** What the chat shows, part by part: the daemon's kinds here, and each area's own (`segments/`). */
export type Segment = CoreSegment | AreaSegment;

type CoreSegment =
	| {
			readonly kind: "owner";
			readonly key: string;
			readonly text: string;
			readonly files: readonly SegmentFile[];
			readonly at?: number;
			/** Sent while a run works and waiting in its queue: not yet in the transcript. */
			readonly queued?: true;
	  }
	| {
			readonly kind: "companion";
			readonly key: string;
			readonly text: string;
			readonly files: readonly SegmentFile[];
			/** It could not be delivered (or was never sent): shown with a quiet note. */
			readonly undelivered: boolean;
			/** Explicit refs, never model-authored card content. */
			readonly objects?: readonly string[];

			/** It shows the companion's browser, live. */
			readonly view?: "browser";
			readonly at?: number;
	  }
	| {
			readonly kind: "question";
			readonly key: string;
			readonly ask: Question;
			/** Open: the ask's id, which answers it. */
			readonly open?: { readonly wait: string; readonly deadline: number };
			readonly ended?: Ended;
	  }
	| {
			readonly kind: "approval";
			readonly key: string;
			/** The tool call that asked, when the transcript names it. */
			readonly call?: string;
			/** Its draft: answered as the owner edited it, what ran. */
			readonly ask: Approval;
			/** What the agent drafted, when the owner edited it before approving: what the card says they changed. */
			readonly drafted?: { readonly [arg: string]: unknown };
			/** What it would run, in words, as the daemon labels it. */
			readonly label: string;
			/** Its arguments as a labelled list, never JSON. */
			readonly args: readonly (readonly [string, string])[];
			readonly open?: { readonly wait: string; readonly deadline: number };
			readonly ended?: Ended;
	  }
	/**
	 * A notice: something went wrong. One about a routine names it, as one about a watch unable to look for an hour does
	 * (`watch`); a tap opens it in the agent's panel.
	 */
	| {
			readonly kind: "notice";
			readonly key: string;
			readonly text: string;
			readonly routine?: string;
			readonly watch?: string;
			readonly at?: number;
	  }
	| {
			readonly kind: "skill";
			readonly key: string;
			readonly name: string;
			readonly by: "agent" | "owner";
			readonly at?: number;
	  }
	/** An effect ran without asking, within a permission: what ran, in the daemon's words, and for how long it is allowed. */
	| {
			readonly kind: "effect";
			readonly key: string;
			readonly label: string;
			readonly permission: { readonly scope: PermissionScope["scope"]; readonly until?: number };
	  }
	/** Owner-review proposal; acceptance is the only thing that changes a definition or creates a group. */
	| {
			readonly kind: "proposal";
			readonly key: string;
			readonly proposal: Extract<Item, { role: "proposal" }>["proposal"];
			readonly state: "pending" | "accepted" | "declined";
			/** The text the owner edited before accepting, as accepted. */
			readonly edited?: Extract<Item, { role: "proposalResult" }>["edited"];
	  }
	/** A message another agent sent to this direct chat, as an attributed feed entry. */
	| {
			readonly kind: "agentMessage";
			readonly key: string;
			readonly from: string;
			readonly text: string;
			readonly at?: number;
			/** The sender's call that sent it: the exchange between the two opens at it. */
			readonly call?: string;
	  }
	/** A message this chat's agent sent another agent (`message_agent`), as a feed line: the exchange opens at it. */
	| {
			readonly kind: "messaged";
			readonly key: string;
			readonly to: string;
			readonly text: string;
			readonly call: string;
			readonly at?: number;
	  }
	/**
	 * A routine's event: it woke its agent (the owner's own Run now, when `owner`), and its run spoke to the owner. The
	 * daemon decides that (`runLine`): a quiet run's line is not in the chat to draw. `text` is its line's words.
	 */
	| {
			readonly kind: "wake";
			readonly key: string;
			readonly text: string;
			/** The routine's name within `text`, as the line says it. */
			readonly title?: string;
			readonly routine?: string;
			readonly owner?: true;
			/** Its run worked here in the chat (a home from alpha.1–12): `oldQuietRuns` hides it when it said nothing. */
			readonly worked?: true;
			readonly at?: number;
	  }
	/**
	 * A run ended its routine (`end_routine`): one plain line with why, not an error; a tap opens the routine, whose
	 * Resume brings it back.
	 */
	| {
			readonly kind: "ended";
			readonly key: string;
			readonly text: string;
			readonly routine: string;
			readonly at: number;
	  }
	/**
	 * A followed object changed (DESIGN.md "Watches"): the line's words, the watch, the object (its key draws its card
	 * beneath), the changes; `tell` when the chat was only told and no run followed; `ended` on the watch's last wake.
	 */
	| {
			readonly kind: "watch";
			readonly key: string;
			readonly text: string;
			readonly watch: string;
			readonly object: Extract<Item, { role: "watch" }>["object"];
			readonly changes: readonly string[];
			readonly tell?: true;
			readonly ended?: string;
			readonly resumed?: true;
			readonly gap?: true;
			readonly burst?: number;
			readonly at: number;
	  }
	| { readonly kind: "working"; readonly key: "working"; readonly text: string };

/**
 * The live state of a chat: whether it runs, its tool calls running, whether it is thinking now, and the owner's
 * messages waiting in its queue.
 */
export type Live = {
	readonly busy: boolean;
	readonly running: readonly Pick<RunningTool, "call" | "doing">[];
	readonly thinking: boolean;
	readonly queued?: readonly Queued[];
};

export const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

/** The same files beside the owner's words in Chat and Transcript. */
export function userFiles(item: Extract<Item, { role: "user" }>): SegmentFile[] {
	return [
		...(item.files ?? []).map(
			(file): SegmentFile => ({ kind: "blob", name: file.name, sha: file.sha, image: IMAGE.test(file.name) }),
		),
		// Images pasted without a file are fetched by transcript entry.
		...((item.files ?? []).some((file) => IMAGE.test(file.name))
			? []
			: Array.from(
					{ length: item.images ?? 0 },
					(_, n): SegmentFile => ({ kind: "item", name: `image ${n + 1}`, item: item.id, n, image: true }),
				)),
	];
}

/** A box path's last part, as the daemon names a sent file. */
export function fileName(path: string): string {
	const base = path.split(/[/\\]/).at(-1) ?? "";
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes
	const clean = base.replace(/[\u0000-\u001f\u007f"]/g, "_").trim();
	return clean === "" || clean === "." || clean === ".." ? "file" : clean.slice(0, 120);
}

/** An answer in words: text as it is, picks joined, a form's values by field. */
export function answerWords(answer: Answer): string {
	if (typeof answer === "string") return answer;
	if (Array.isArray(answer)) return answer.join(", ");
	return Object.entries(answer)
		.map(([field, value]) => `${field}: ${typeof value === "boolean" ? (value ? "yes" : "no") : value}`)
		.join(" · ");
}

function ended(ask: Ask, item: Extract<Item, { role: "wait" }>): Ended {
	const base = { outcome: item.outcome, ...(item.answer === undefined ? {} : { answer: item.answer }) };
	if (item.outcome === "expired")
		return { ...base, said: ask.type === "approval" ? "No answer in time; it did not run" : "No answer in time" };
	if (item.outcome === "dismissed") return { ...base, said: "Dismissed" };
	if (item.outcome === "cancelled")
		return {
			...base,
			said: item.answer === undefined ? "Stopped before an answer" : "Stopped before your answer was used",
		};
	if (item.message !== undefined && ask.type === "question") return { ...base, said: "Answered below", inChat: true };
	if (ask.type === "approval") {
		const yes = item.answer === "approve";
		if (ask.interrupted === true) return { ...base, said: yes ? "Ran again" : "Skipped" };
		if (!yes) return { ...base, said: "Declined" };
		const edited = item.edited === undefined ? "Approved" : "Approved as you edited it";
		const permitted = item.permitted === undefined ? "" : `, and allowed ${permissionWhen(item.permitted)}`;
		return { ...base, said: `${edited}${permitted}` };
	}
	return { ...base, said: item.answer === undefined ? "Answered" : answerWords(item.answer) };
}

/** A value of an approval's arguments as text: never JSON, nested values flattened under their keys. */
function flatten(prefix: string, value: unknown, into: [string, string][]) {
	const label = prefix.replace(/[_-]+/g, " ");
	if (value === null || value === undefined) into.push([label, "—"]);
	else if (typeof value === "string") into.push([label, value]);
	else if (typeof value === "number" || typeof value === "boolean")
		into.push([label, typeof value === "boolean" ? (value ? "yes" : "no") : String(value)]);
	else if (Array.isArray(value)) {
		if (value.every((v) => typeof v !== "object" || v === null))
			into.push([label, value.map((v) => (v === null ? "—" : String(v))).join(", ")]);
		else for (const [i, v] of value.entries()) flatten(`${prefix} ${i + 1}`, v, into);
	} else for (const [key, v] of Object.entries(value)) flatten(prefix === "" ? key : `${prefix} › ${key}`, v, into);
}

export function argList(args: { readonly [key: string]: unknown }): [string, string][] {
	const into: [string, string][] = [];
	// an argument named with a leading `_` is the daemon's handle on what the rest shows (a held request's ticket)
	for (const [key, value] of Object.entries(args)) if (!key.startsWith("_")) flatten(key, value, into);
	return into;
}

/**
 * `*` on an `ask_hosts` draft is every destination: the card flags that line in red, so the owner approves it knowing
 * what it opens (or trims it out). Read from the current text, so an edit that removes `*` clears the flag.
 */
export function wildcardWarning(tool: string, hosts: string): string | undefined {
	if (tool !== "ask_hosts") return undefined;
	if (!hosts.split("\n").some((line) => line.trim() === "*")) return undefined;
	return "* is every host: anything this agent sends, to any destination, would go straight through.";
}

/**
 * How an approval's draft is laid out: the text arguments the owner may edit, the rest as facts it leads with, and the
 * arguments that are the effect in full (a request's headers, its raw body) as rows behind a disclosure.
 */
export function draftParts(ask: Extract<Ask, { type: "approval" }>): {
	readonly fields: string[];
	readonly rest: { [key: string]: unknown };
	readonly details: [string, string][];
} {
	const fields = (ask.editable ?? []).filter((name) => typeof ask.args[name] === "string");
	const full = (ask.details ?? []).filter((name) => !fields.includes(name) && ask.args[name] !== undefined);
	return {
		fields,
		rest: Object.fromEntries(
			Object.entries(ask.args).filter(
				([name]) => !fields.includes(name) && !full.includes(name) && !(ask.hidden ?? []).includes(name),
			),
		),
		details: argList(Object.fromEntries(full.map((name) => [name, ask.args[name]]))),
	};
}

/**
 * A failed request in the owner's words: a connection that dropped says so, whatever the provider called it; a key the
 * provider refused or a sign-in that expired says what to do, as the screen that shows it offers: a chat's own words
 * (Settings) unless `remedy` says the way its screen offers (first run, for the credential the band thinks with); any other failure
 * is the provider's own message (a refused model), taken out of the JSON a provider wraps it in, whatever names the
 * failure before it (`model_error: 404 {…}`), and cut to a sentence or two, never a raw body nor a bare code.
 */
export function failureWords(error: string, remedy?: string): string {
	if (/OAuth refresh failed|invalid_grant|refresh token (expired|revoked|is invalid)/i.test(error))
		return `the sign-in to the model provider expired. ${remedy ?? "Sign in again in Settings."}`;
	if (/stream ended|terminated|socket|ECONNRESET|ETIMEDOUT|network|fetch failed|timed? ?out/i.test(error))
		return "the connection to the model dropped.";
	if (
		/API[_ ]?KEY[_ ]?INVALID|api key not valid|invalid (x-)?api[- ]key|incorrect api key|\b401\b|unauthori[sz]ed/i.test(
			error,
		)
	)
		return `the model provider refused its key. ${remedy ?? "Sign in again or change the key in Settings."}`;
	if (/\b429\b|rate.?limit|quota|RESOURCE_EXHAUSTED|overloaded/i.test(error))
		return "the model provider is busy or out of quota. Try again in a moment.";
	// the body a provider sent, after whatever named the failure (`model_error:`) and its status code
	const body = error.replace(/^[a-z_]+:\s*/i, "").replace(/^\d{3}\s+/, "");
	// a bare code, as the daemon names a failure to itself (`no_model`, `model_error`): its words, never the code
	if (/^[a-z][a-z0-9_]*$/i.test(error.trim())) return `the request failed: ${error.trim().replace(/_/g, " ")}.`;
	if (!/^\s*[{[]/.test(body)) return error;
	const said = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(body)?.[1];
	const words =
		said === undefined ? "the model provider sent an error it did not explain." : said.replace(/\\(.)/g, "$1");
	return words.length > 200 ? `${words.slice(0, 199)}…` : words;
}

/**
 * What "Try again" follows (DESIGN.md "The chat"): a reply that failed, a message that was not delivered, or a run that
 * ended without answering the owner; the newest segment, when it is one of those, and none once anything came after.
 */
export function tryAgainAfter(segments: readonly Segment[]): string | undefined {
	const newest = segments.filter((segment) => segment.kind !== "working").at(-1);
	if (newest?.kind === "notice" && (newest.key.endsWith(":error") || newest.key.endsWith(":unanswered")))
		return newest.key;
	if (newest?.kind === "companion" && newest.undelivered) return newest.key;
	return undefined;
}

/**
 * A run that ended without a word to the owner: their message is the newest thing shown, nothing runs or waits, and the
 * agent worked after it (its turn ran, and left only notes, which are never the owner's to read). The daemon nudges
 * such a run before it ends (`core/unanswered.ts`); this is what is left when that did not help.
 */
function unansweredAfter(items: readonly Item[], segments: readonly Segment[], live: Live, waiting: boolean) {
	if (live.busy || waiting || (live.queued ?? []).length > 0) return undefined;
	const newest = segments.at(-1);
	if (newest?.kind !== "owner" || newest.queued === true) return undefined;
	let owner = items.length - 1;
	while (owner >= 0 && items[owner]?.role !== "user") owner--;
	const last = items.at(-1);
	const told = items[owner];
	// an edit of an artifact is told to the chat as the owner's words, and needs no answer
	if (told?.role !== "user" || told.artifact !== undefined || last === undefined || last.role === "user")
		return undefined;
	const after = items.slice(owner + 1);
	// stopped by the owner: the chat says so itself
	const stopped = after.some(
		(item) =>
			(item.role === "assistant" && item.error !== undefined) ||
			(item.role === "tool" && (item.notes ?? []).some((note) => (note as { code?: string }).code === "aborted")),
	);
	// a speaking call that went through (a reaction alone included) answered them; a call with no result has not
	// ended
	const ended = new Map(after.flatMap((item) => (item.role === "tool" ? [[item.call, !item.error] as const] : [])));
	const calls = after.flatMap((item) => (item.role === "assistant" ? (item.calls ?? []) : []));
	if (calls.some((call) => !ended.has(call.id) || (isOwnerMessage(call.name) && ended.get(call.id) === true)))
		return undefined;
	// the newest shown must be that message itself, not an answer typed to a question after it
	if (stopped || newest.key !== `${told.id}` || !after.some((item) => item.role === "assistant")) return undefined;
	return told.id;
}

/** Whether a message_user result says its message never reached the owner. */

const undeliveredResult = (result: Extract<Item, { role: "tool" }> | undefined) =>
	result?.error === true && /^(Not sent|Not delivered|The message was cancelled)/.test(result.text);

/**
 * The line for work in progress, in the words shown: the running call's own ("Reading notes.md…"), else "Thinking…",
 * else "Working…". None while the run waits on the owner: a call of its own opened an ask still open, and no call the
 * model made beside it is at work. An ask no call of this run opened holds none of its work back (a held request's, or
 * a routine's run's, shown here), and a call at work beside the one that asks is work: the ask's card says what waits,
 * and the line that the agent goes on.
 *
 * `requests` says which of the model's requests made each call. Only a call of the same request as the one that asks
 * is beside it: a run asks the model again only once every call of a request ended, so a running call of any other
 * request is one whose end the page has not heard yet, and an ask whose own request is not read yet waits like any.
 */
export function workingLine(
	live: Live,
	waits: readonly Pick<ShownWait, "call" | "displayChat">[],
	requests: ReadonlyMap<string, number> = new Map(),
): string | undefined {
	if (!live.busy) return undefined;
	const asking = waits.flatMap((wait) =>
		wait.call === undefined || wait.displayChat !== undefined ? [] : [wait.call],
	);
	const asked = new Set(asking.map((call) => requests.get(call)));
	const atWork =
		asking.length === 0
			? live.running
			: live.running.filter((tool) => {
					const request = requests.get(tool.call);
					return !asking.includes(tool.call) && request !== undefined && asked.has(request);
				});
	if (asking.length > 0 && atWork.length === 0) return undefined;
	const doing = [...atWork].reverse().find((tool) => tool.doing !== undefined)?.doing;
	if (doing !== undefined) return `${doing.replace(/^\p{Ll}/u, (first) => first.toUpperCase())}…`;
	return live.thinking ? THINKING : "Working…";
}

/** The local day a time falls on: what the feed's day lines, and what folds under one, go by. */
export const day = (at: number) => new Date(at).toDateString();

/** The working line's words while the model thinks and no tool runs: its faces think too. */
export const THINKING = "Thinking…";

export function view(
	items: readonly Item[],
	waits: readonly ShownWait[],
	live: Live,
	context: ViewContext = {},
): Segment[] {
	const delivered = new Set(
		items.flatMap((item) =>
			item.role === "user" && item.origin?.peer === "owner" && item.message !== undefined
				? [`${item.origin.gateway}:${item.message}`]
				: [],
		),
	);
	const results = new Map<string, Extract<Item, { role: "tool" }>>();
	// Candidate receipts identify immutable occurrences, even when a page has no assistant entry yet.
	const candidates = new Map<string, Extract<Item, { role: "tool" }>>();
	const endedByCall = new Map<string, Extract<Item, { role: "wait" }>[]>();
	const calls = new Set<string>();
	/** Each call's request: the assistant entry that made it, the newest when a provider used the id again. */
	const requests = new Map<string, number>();
	for (const item of items) {
		if (item.role === "tool") {
			results.set(item.call, item);
			if (item.name === PROPOSE_AVATAR && !item.error && item.receipt?.kind === "avatar")
				candidates.set(`${item.receipt.assistant}:${item.receipt.index}`, item);
		}
		if (item.role === "wait" && item.call !== undefined)
			endedByCall.set(item.call, [...(endedByCall.get(item.call) ?? []), item]);
		if (item.role === "assistant")
			for (const call of item.calls ?? []) {
				calls.add(call.id);
				requests.set(call.id, item.id);
			}
	}
	const openByCall = new Map<string, ShownWait[]>();
	for (const wait of waits)
		if (wait.call !== undefined && calls.has(wait.call))
			openByCall.set(wait.call, [...(openByCall.get(wait.call) ?? []), wait]);

	const asks = (key: string, call: string): Segment[] => {
		const all = [
			...(endedByCall.get(call) ?? []).map((item) => ({ ask: item.ask, item, label: item.label })),
			...(openByCall.get(call) ?? []).map((wait) => ({ ask: wait.ask, wait, label: wait.label })),
		];
		return all.map((one, i) => askSegment(`${key}:ask:${i}`, one, call));
	};

	const segments: Segment[] = [];
	// An owner's /name load is recorded before the message that asked for it (the model reads it first); the feed shows
	// it after that message, as the owner wrote it: held until the message is placed.
	const placed = new Set<string>();
	const held = new Map<string, Segment[]>();
	for (const item of items) {
		if (item.role === "user") {
			const files = userFiles(item);
			segments.push({
				kind: "owner",
				key: `${item.id}`,
				text: item.text,
				files,
				...(item.at === undefined ? {} : { at: item.at }),
			});
			if (item.origin?.peer === "owner" && item.message !== undefined) {
				const invoked = `${item.origin.gateway}:${item.message}`;
				placed.add(invoked);
				segments.push(...(held.get(invoked) ?? []));
				held.delete(invoked);
			}
		} else if (item.role === "assistant") {
			if (item.error !== undefined)
				segments.push(
					item.error === "interrupted"
						? { kind: "notice", key: `${item.id}:stopped`, text: "Stopped" }
						: { kind: "notice", key: `${item.id}:error`, text: `Couldn't get a reply: ${failureWords(item.error)}` },
				);
			for (const [index, made] of (item.calls ?? []).entries()) {
				const key = `${item.id}:${made.id}`;
				// every speaking tool's call reads as one message's parts
				const call = isOwnerMessage(made.name) ? { ...made, args: messageArgs(made.name, made.args) } : made;
				if (call.name === MESSAGE_AGENT) {
					// refused by the daemon (no such agent, a group chat…): nothing reached anyone; the agent was told why
					const to = (call.args as { agent?: unknown }).agent;
					const text = (call.args as { text?: unknown }).text;
					if (results.get(call.id)?.error !== true && typeof to === "string" && typeof text === "string")
						segments.push({
							kind: "messaged",
							key,
							to,
							text,
							call: call.id,
							...(item.at === undefined ? {} : { at: item.at }),
						});
					continue;
				}
				if (!isOwnerMessage(call.name)) {
					const at = { ...withResult(results.get(call.id)), asks: () => asks(key, call.id), context };
					let own: Segment[] | undefined;
					for (const segmenter of SEGMENTERS) {
						own = segmenter.call?.(call, key, at);
						if (own !== undefined) break;
					}
					segments.push(...(own ?? at.asks()));
					continue;
				}
				const args = call.args as {
					text?: unknown;
					files?: unknown;
					question?: unknown;
					view?: unknown;
					objects?: unknown;
				};
				const text = typeof args.text === "string" ? args.text.trim() : "";
				const paths = Array.isArray(args.files) ? args.files.filter((p): p is string => typeof p === "string") : [];
				const live = args.view === "browser";
				const objects = Array.isArray(args.objects)
					? args.objects.filter((ref): ref is string => typeof ref === "string").slice(0, 3)
					: [];
				// refused by the daemon (talking in circles, a file too big…): it was never the owner's to read; the agent
				// was told why
				const refused = /^Not sent/.test(results.get(call.id)?.text ?? "") && results.get(call.id)?.error === true;
				if (!refused && (text !== "" || paths.length > 0 || live || objects.length > 0))
					segments.push({
						kind: "companion",
						key,
						text,
						files: paths.map(
							(path, n): SegmentFile => ({
								kind: "sent",
								name: fileName(path),
								call: call.id,
								n,
								image: IMAGE.test(path),
								ready: results.has(call.id) && !undeliveredResult(results.get(call.id)),
							}),
						),
						undelivered: undeliveredResult(results.get(call.id)),
						...(objects.length === 0 ? {} : { objects }),

						...(live ? { view: "browser" as const } : {}),
						...(item.at === undefined ? {} : { at: item.at }),
					});
				for (const segmenter of SEGMENTERS)
					segments.push(
						...(segmenter.message?.(call, key, {
							...withResult(candidates.get(`${item.id}:${index}`) ?? results.get(call.id)),
							occurrence: { assistant: item.id, index },
						}) ?? []),
					);
				const found = asks(key, call.id);
				if (found.length > 0) segments.push(...found);
				else if (typeof args.question === "string" && !undeliveredResult(results.get(call.id))) {
					// asked, and not yet open (being sent) or never opened: shown, without controls
					const question: Question = {
						type: "question",
						question: args.question,
						...(Array.isArray((args as { options?: unknown }).options)
							? { options: (args as { options: string[] }).options }
							: {}),
					};
					segments.push({ kind: "question", key: `${key}:ask`, ask: question });
				}
			}
		} else if (
			item.role === "tool" &&
			item.receipt?.kind === "skill" &&
			!item.error &&
			(item.receipt.invocation === undefined ||
				delivered.has(`${item.receipt.invocation.gateway}:${item.receipt.invocation.message}`))
		) {
			const line: Segment = {
				kind: "skill",
				key: `${item.id}`,
				name: item.receipt.name,
				by: item.receipt.by,
				...(item.at === undefined ? {} : { at: item.at }),
			};
			const invoked =
				item.receipt.invocation === undefined
					? undefined
					: `${item.receipt.invocation.gateway}:${item.receipt.invocation.message}`;
			if (invoked === undefined || placed.has(invoked)) segments.push(line);
			else held.set(invoked, [...(held.get(invoked) ?? []), line]);
		} else if (item.role === "wait") {
			if (item.call === undefined || !calls.has(item.call))
				segments.push(askSegment(`${item.id}`, { ask: item.ask, item, label: item.label }));
			if (item.message !== undefined && item.ask.type === "question" && typeof item.answer === "string")
				segments.push({ kind: "owner", key: `answer:${item.id}`, text: item.answer, files: [], at: item.at });
		} else if (item.role === "proposal")
			segments.push({ kind: "proposal", key: `${item.id}`, proposal: item.proposal, state: item.proposal.state });
		else if (item.role === "proposalResult") {
			let at = segments.length - 1;
			while (at >= 0) {
				const proposal = segments[at];
				if (proposal?.kind === "proposal" && proposal.proposal.id === item.proposal) {
					segments[at] = {
						...proposal,
						state: item.state,
						...(item.edited === undefined ? {} : { edited: item.edited }),
					};
					break;
				}
				at--;
			}
		} else if (item.role === "agentMessage")
			segments.push({
				kind: "agentMessage",
				key: `${item.id}`,
				from: item.from,
				text: item.text,
				...(item.at === undefined ? {} : { at: item.at }),
				...(item.call === undefined ? {} : { call: item.call }),
			});
		else if (item.role === "notice")
			segments.push({
				kind: "notice",
				key: `${item.id}`,
				text:
					item.routine !== undefined
						? troubleWords(item.routine, context.routines)
						: item.watch !== undefined
							? watchTroubleWords(item.watch)
							: item.text,
				...(item.routine === undefined ? {} : { routine: item.routine.routine }),
				...(item.watch === undefined ? {} : { watch: item.watch.watch }),
				...(item.at === undefined ? {} : { at: item.at }),
			});
		else if (item.role === "ended")
			segments.push({
				kind: "ended",
				key: `${item.id}`,
				text: endedLine(item, context.routines),
				routine: item.routine,
				at: item.at,
			});
		else if (item.role === "effect")
			segments.push({ kind: "effect", key: `${item.id}`, label: item.label, permission: item.permission });
		else if (item.role === "wake" && item.ask !== undefined && context.run === true)
			segments.push({
				kind: "owner",
				key: `${item.id}`,
				text: item.ask,
				files: [],
				...(item.at === undefined ? {} : { at: item.at }),
			});
		else if (item.role === "wake")
			segments.push({
				kind: "wake",
				key: `${item.id}`,
				text:
					item.owner === true
						? `You ran ${titleOf(context.routines, item.routine, item.text)}`
						: `${titleOf(context.routines, item.routine, item.text)} ran`,
				title: titleOf(context.routines, item.routine, item.text),
				routine: item.routine,
				...(item.owner === true ? { owner: true as const } : {}),
				...(item.worked === true ? { worked: true as const } : {}),
				...(item.at === undefined ? {} : { at: item.at }),
			});
		else if (item.role === "watch")
			segments.push({
				kind: "watch",
				key: `${item.id}`,
				text: watchWords(item),
				watch: item.watch,
				object: item.object,
				changes: item.changes,
				...(item.tell === true ? { tell: true as const } : {}),
				...(item.ended === undefined ? {} : { ended: item.ended }),
				...(item.resumed === true ? { resumed: true as const } : {}),
				...(item.gap === true ? { gap: true as const } : {}),
				...(item.burst === undefined ? {} : { burst: item.burst }),
				at: item.at,
			});
	}
	// asks whose call is not in the items read so far: still answerable
	for (const wait of waits)
		if (wait.call === undefined || !calls.has(wait.call))
			segments.push(askSegment(`open:${wait.key}`, { ask: wait.ask, wait, label: wait.label }));
	const line = workingLine(live, waits, requests);
	if (line !== undefined) segments.push({ kind: "working", key: "working", text: line });
	const unanswered = unansweredAfter(items, segments, live, waits.length > 0);
	if (unanswered !== undefined)
		segments.push({ kind: "notice", key: `${unanswered}:unanswered`, text: "No answer to this" });
	return [
		...oldQuietRuns(
			SEGMENTERS.reduce((all, segmenter) => segmenter.after?.(all, { items, waits, live, context }) ?? all, segments),
		),
		...queuedSegments(items, live.queued ?? []),
	];
}

/** Kinds that end what a routine's line leads to: the owner's words, another line, a routine's end. */
export const RUN_ENDS: ReadonlySet<string> = new Set(["owner", "owner-message", "wake", "watch", "ended"]);

/** What a run shows that is not the agent saying anything to the owner: its browsing, and the working line. */
const QUIET: ReadonlySet<string> = new Set(["browsed", "working"]);

/**
 * A home from alpha.1–12 holds a line for each run its routines made in the chat itself, quiet or not; 0.2.0 hid a
 * quiet one, and so does this: a line whose run worked here (`worked`) and, up to the owner's next words, a routine's
 * end or the next line, shows nothing but its browsing draws neither its line nor that (the working line stays). Every
 * other line the daemon drew because its run spoke (`runLine`), and is drawn.
 */
function oldQuietRuns(segments: readonly Segment[]): Segment[] {
	const hidden = new Set<Segment>();
	segments.forEach((segment, index) => {
		if (segment.kind !== "wake" || segment.worked !== true) return;
		const next = segments.slice(index + 1);
		const end = next.findIndex((each) => RUN_ENDS.has(each.kind));
		const run = end < 0 ? next : next.slice(0, end);
		if (run.every((each) => QUIET.has(each.kind)))
			for (const each of [segment, ...run]) if (each.kind !== "working") hidden.add(each);
	});
	return segments.filter((segment) => !hidden.has(segment));
}

/**
 * A watch's line, in the owner's words: the object and what changed ("acme/banda #142 · ana approved, lint failed"),
 * said to come from a pause ("… · while paused: lint failed, merged"), come together since the first of them ("… ·
 * since 09:03: ana approved, bob commented"), what ended it ("… · done: merged"), and, when its cursor fell off the
 * readings kept, that it may not be all ("… · some changes may be missing").
 */
export function watchWords(
	item: Pick<Extract<Item, { role: "watch" }>, "object" | "changes" | "ended" | "resumed" | "gap" | "burst">,
): string {
	const changes = item.changes.filter((change) => change !== item.ended);
	const said = changes.join(", ");
	const when =
		item.resumed === true
			? "while paused"
			: item.burst === undefined
				? undefined
				: `since ${new Date(item.burst).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
	const words = [item.object.name, ...(said === "" ? [] : [when === undefined ? said : `${when}: ${said}`])];
	if (item.ended !== undefined) words.push(`done: ${item.ended}`);
	if (item.gap === true) words.push("some changes may be missing");
	return words.join(" · ");
}

/**
 * A watch in trouble, in the owner's words: unable to look for an hour (what it follows, where, since when, and why),
 * or paused alone at its wakes a day.
 */
export function watchTroubleWords(data: WatchTroubleData): string {
	if (data.wakesADay !== undefined)
		return `${data.name} · paused: it woke ${data.wakesADay} times today, the most it may. Resume it in the panel`;
	// a known state, not an outage: no "can't reach", no since; its words carry the fix
	if (data.unreadable === true) return `${data.name} · ${data.why}`;
	const time = new Date(data.since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	return `${data.name} · can't reach ${data.service ?? "it"} since ${time} · ${data.why}`;
}

/**
 * Routine `id`'s title where a line holds only its id and what it is for (a wake, its trouble): its name as the
 * daemon reports it now, as words; what it is for once the routine is gone, or while the routines are not known yet.
 */
function titleOf(routines: readonly RoutineView[] | undefined, id: string, description: string): string {
	const name = routines?.find((each) => each.id === id)?.name;
	return name === undefined ? description : routineTitle(name, description);
}

/** A routine in trouble, in the owner's words: which, and what went wrong. */
export function troubleWords(data: TroubleData, routines?: readonly RoutineView[]): string {
	const title = titleOf(routines, data.routine, data.description);
	if (data.trouble === "failed") return `${title} failed: ${failureWords(data.why)}`;
	if (data.trouble === "stalled") {
		const time = new Date(data.due).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
		return `${title} skipped its ${time} run: the last one is still going`;
	}
	return `${title} paused: it ran ${data.runsADay} times today, the most it may. Resume it in the panel`;
}

/** A routine a run ended, as its line says it: its title, as its row says it now, and why. */
function endedLine(
	item: { readonly routine: string; readonly name: string; readonly text: string; readonly why: string },
	routines?: readonly RoutineView[],
): string {
	const name = routines?.find((each) => each.id === item.routine)?.name ?? item.name;
	return endedWords(routineTitle(name, item.text), item.why);
}

/**
 * The owner's queued messages, last, as their own words. One the transcript already holds (its entry came
 * before the queue said it left) is shown once, as the entry.
 */
function queuedSegments(items: readonly Item[], queued: readonly Queued[]): Segment[] {
	const placed = new Set(
		items.flatMap((item) => (item.role === "user" && item.message !== undefined ? [item.message] : [])),
	);
	return queued.flatMap((one): Segment[] =>
		one.message !== undefined && placed.has(one.message)
			? []
			: [
					{
						kind: "owner",
						key: `queued:${one.id}`,
						text: one.text,
						// pasted images show once the entry holds them; files show by their blobs now
						files: (one.files ?? []).map(
							(file): SegmentFile => ({ kind: "blob", name: file.name, sha: file.sha, image: IMAGE.test(file.name) }),
						),
						queued: true,
					},
				],
	);
}

const withResult = (result: Extract<Item, { role: "tool" }> | undefined) => (result === undefined ? {} : { result });

function askSegment(
	key: string,
	one: { ask: Ask; label?: string | undefined; item?: Extract<Item, { role: "wait" }>; wait?: ShownWait },
	call?: string,
): Segment {
	const open = one.wait === undefined ? {} : { open: { wait: one.wait.key, deadline: one.wait.deadline } };
	const done = one.item === undefined ? {} : { ended: ended(one.ask, one.item) };
	if (one.ask.type === "question") return { kind: "question", key, ask: one.ask, ...open, ...done };
	return {
		kind: "approval",
		key,
		...(call === undefined ? {} : { call }),
		ask: one.item?.edited === undefined ? one.ask : { ...one.ask, args: one.item.edited },
		...(one.item?.edited === undefined ? {} : { drafted: one.ask.args }),
		label: one.label ?? one.ask.label ?? "this",
		// what ran: the draft as the owner edited it
		args: argList(one.item?.edited ?? one.ask.args),
		...open,
		...done,
	};
}

/** Every string a segment shows the owner: what the property checks never carries the raw transcript's. */
export function shown(segment: Segment): string[] {
	if (!isCore(segment)) {
		for (const segmenter of SEGMENTERS) {
			const own = segmenter.shown?.(segment);
			if (own !== undefined) return [...own];
		}
		return [];
	}
	switch (segment.kind) {
		case "owner":
		case "companion":
			return [segment.text, ...segment.files.map((file) => file.name)];
		case "question":
			return [
				segment.ask.question,
				...(segment.ask.options ?? []),
				...(segment.ask.fields ?? []).flatMap((field) => [field.name, field.hint ?? "", ...(field.options ?? [])]),
				segment.ended?.said ?? "",
			];
		case "approval":
			return [segment.label, ...segment.args.flat(), segment.ended?.said ?? ""];
		case "effect":
			return [segment.label];
		case "skill":
			return [`Loaded /${segment.name}`];
		case "proposal":
			return [
				segment.proposal.kind,
				segment.proposal.kind === "agentChange" ? segment.proposal.agent : segment.proposal.name,
			];
		case "agentMessage":
			return [segment.from, segment.text];
		case "messaged":
			return [segment.to, segment.text];
		case "notice":
		case "wake":
		case "ended":
		case "working":
			return [segment.text];
		case "watch":
			return [segment.text, segment.object.name, ...segment.changes];
	}
}

const CORE_KINDS: ReadonlySet<string> = new Set<CoreSegment["kind"]>([
	"owner",
	"companion",
	"question",
	"approval",
	"notice",
	"skill",
	"effect",
	"proposal",
	"agentMessage",
	"messaged",
	"wake",
	"ended",
	"watch",
	"working",
]);

/** Whether a segment is one of the daemon's kinds, not an area's. */
export const isCore = (segment: Segment): segment is CoreSegment => CORE_KINDS.has(segment.kind);
