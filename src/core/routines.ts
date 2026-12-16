/**
 * Routines: `agents/<agent>/routines/<name>.md` in the workspace, in the folder of the agent it
 * belongs to, or `routines/<name>.md`, shared by no agent's folder; a "before" file: when it is due (every so
 * long, once, or on a cron-like schedule, its times on the wall of its `zone`, else the daemon's computer's), how many
 * runs a day it may have, and what to ask. The accepted file is what
 * runs. A routine belongs to one agent and wakes in that agent's chat, never a chat of its own. Each routine has one
 * task, a timer: it sleeps until the routine is due, and then, in the commit that records the due time as fired, queues
 * one wake into its agent's chat, so a routine fires once per due time whatever restarts come between. Due times
 * missed while the daemon was down or paused come together as one wake.
 *
 * A run that failed, a due time skipped because the last run still goes, and a routine that ran the most it may in a
 * day (and so paused alone) each leave a trouble entry in the chat, in the commit that decides it: the chat draws it as
 * an error line, and it counts as unread.
 *
 * A routine's id is the store's, minted with its record (`identify`) and saying nothing of its file: the record alone
 * says where that file is (`path`), so nothing reads a folder, a name or an agent out of an id.
 *
 * The facts a routine's file cannot hold live in the `Routines` doc, written in the commits that make them: its id and
 * its file's path, whose it is, when it was allowed, the due time it last fired, its newest run, its wakes of the last
 * day, and whether the owner paused it. Its task is only a timer over them, so a task can be dropped and made again (a changed file, a pause) and
 * the routine goes on where it was.
 */
import type { Context } from "@earendil-works/chord/context";
import {
	type ConversationId,
	defineDoc,
	defineEntry,
	defineTask,
	defineTool,
	type Harness,
	type RunningTask,
	type TaskId,
	type TaskRuntime,
	type ToolRegistration,
	type Tx,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { log } from "./activity.ts";
import { Accepted, AGENT_NAME, agentWords, ChatAgent, frontmatter, isArchived, LEAD, shaOf } from "./agents.ts";
import { entryOf } from "./entries.ts";
import { defineInput, inputKind } from "./inputs.ts";
import { type RoutineRun, RoutineRuns } from "./routine-runs.ts";
import {
	hostZone,
	isZone,
	localTime,
	nextDue,
	nextRuns,
	parseAt,
	parseCron,
	parseEvery,
	scheduleField,
	type When,
	whenWords,
} from "./schedule.ts";
import { type SignInFailing, type SignInHeld, waitOut } from "./sign-in-waits.ts";
import { context } from "./store.ts";
import { END_ROUTINE } from "./toolsets.ts";
import { newKey } from "./wait.ts";

/** A routine's name, which is its file's: lowercase words joined by `-`, as an agent's. */
export const ROUTINE_NAME = AGENT_NAME;
/** The kind of a routine's task: a timer over its record, whose waking and sleeping is no news to anyone. */
export const ROUTINE_TASK = "banda.routine";

/**
 * Where a routine's file is: its name, and the agent whose folder holds it; none for one in the shared `routines/`.
 * Two agents' routines of one name, and a shared one of it, are three routines.
 */
export type RoutineRef = { readonly agent?: string; readonly name: string };
/** The folder a routine at `ref` is in, relative to the workspace. */
export const routineFolder = (ref: Pick<RoutineRef, "agent">): string =>
	ref.agent === undefined ? "routines" : `agents/${ref.agent}/routines`;
/** The folders a routine at `ref` is in, outermost first: each must be a folder, never a link. */
export const folderChain = (ref: Pick<RoutineRef, "agent">): string[] =>
	ref.agent === undefined ? ["routines"] : ["agents", `agents/${ref.agent}`, routineFolder(ref)];
/** The file of a routine at `ref`, relative to the workspace. */
export const routinePath = (ref: RoutineRef): string => `${routineFolder(ref)}/${ref.name}.md`;
/** Where the workspace file `path` puts a routine; undefined when it holds none. */
export function routineOfPath(path: string): RoutineRef | undefined {
	const shared = /^routines\/([^/]+)\.md$/.exec(path);
	if (shared !== null) return ROUTINE_NAME.test(shared[1] ?? "") ? { name: shared[1] ?? "" } : undefined;
	const own = /^agents\/([^/]+)\/routines\/([^/]+)\.md$/.exec(path);
	if (own === null) return undefined;
	const [, agent = "", name = ""] = own;
	return AGENT_NAME.test(agent) && ROUTINE_NAME.test(name) ? { agent, name } : undefined;
}
export const MAX_ROUTINE_BYTES = 16 * 1024;

/** Wakes a day a routine may have unless its file says otherwise (`runs_a_day`). */
export const DEFAULT_RUNS_A_DAY = 24;
/** The most `runs_a_day` a routine file may give. */
export const MAX_RUNS_A_DAY = 1000;
const DAY = 24 * 60 * 60_000;
/** The longest one sleep lasts: a routine due later sleeps again, so a far due time never rests on one timer. */
const LONGEST_SLEEP = 7 * DAY;

/** A routine as its accepted file says. */
export type Routine = {
	readonly name: string;
	/** What it is for, in the owner's words: how the app names it. */
	readonly description: string;
	readonly when: When;
	/** The most times it may wake in a day before it pauses itself (`runs_a_day` in its file). */
	readonly runsADay: number;
	/** What the agent is asked when it wakes. */
	readonly ask: string;
};

const FIELDS = ["description", "every", "at", "cron", "zone", "runs_a_day"] as const;

/** Parse a routine file, each problem saying what to write instead. */
export function parseRoutine(
	name: string,
	text: string,
): { readonly routine: Routine } | { readonly errors: readonly string[] } {
	const errors: string[] = [];
	if (!ROUTINE_NAME.test(name))
		errors.push(`"${name}" is not a routine name: use lowercase letters, digits and dashes, such as "price-check"`);
	const read = frontmatter(text, FIELDS);
	if (read === undefined)
		return { errors: [...errors, "a routine file starts with its frontmatter between two --- lines"] };
	errors.push(...read.errors);
	const description = read.one("description") ?? "";
	if (description === "") errors.push(`add a "description:", a few words saying what it is for`);
	const every = read.one("every");
	const at = read.one("at");
	const cron = read.one("cron");
	const zoned = read.one("zone");
	if (zoned !== undefined && !isZone(zoned))
		errors.push(`"zone: ${zoned}" is not a time zone: write an IANA name, such as Europe/Lisbon`);
	// a time on the wall is on the owner's wall when the file names it, else the daemon's computer's, said either way
	const zone = zoned !== undefined && isZone(zoned) ? zoned : hostZone();
	const given = [every, at, cron].filter((value) => value !== undefined).length;
	let when: When | undefined;
	if (given > 1) errors.push(`give one of "every", "at" and "cron"`);
	else if (every !== undefined) {
		const ms = parseEvery(every);
		if (ms === undefined)
			errors.push(`"every: ${every}" is not a period: write a number and m, h, d or w, such as 30m`);
		else when = { every: ms };
	} else if (at !== undefined) {
		const ms = parseAt(at, zone);
		if (ms === undefined) errors.push(`"at: ${at}" is not a time: write it as 2026-11-02 09:00`);
		else when = { at: ms, zone };
	} else if (cron !== undefined) {
		if (parseCron(cron) === undefined)
			errors.push(`"cron: ${cron}" is not a schedule: write minute hour day month weekday, such as 0 9 * * 1-5`);
		else when = { cron, zone };
	} else errors.push(`say when it runs: "every", "at" or "cron"`);
	const runsText = read.one("runs_a_day");
	const runsADay = runsText === undefined ? DEFAULT_RUNS_A_DAY : Number(runsText);
	if (!Number.isInteger(runsADay) || runsADay < 1 || runsADay > MAX_RUNS_A_DAY)
		errors.push(
			`"runs_a_day: ${runsText}" is the most times it may run in one day: a whole number from 1 to ${MAX_RUNS_A_DAY}`,
		);
	if (read.body === "") errors.push("below the frontmatter, write what to do when it is due");
	if (errors.length > 0 || when === undefined) return { errors };
	return {
		routine: {
			name,
			description,
			when,
			runsADay,
			ask: read.body,
		},
	};
}

/** A routine file's text, as the tools write it. */
export function routineText(
	routine: Omit<Routine, "name" | "when"> & { readonly when: Record<string, string> },
): string {
	const lines = [`description: ${routine.description}`];
	for (const [key, value] of Object.entries(routine.when)) lines.push(`${key}: ${value}`);
	if (routine.runsADay !== DEFAULT_RUNS_A_DAY) lines.push(`runs_a_day: ${routine.runsADay}`);
	return `---\n${lines.join("\n")}\n---\n${routine.ask.trim()}\n`;
}

/**
 * A routine file's text with its schedule replaced by `line` (`every 4h`, `at 2026-11-02 09:00`, `cron 0 8 * * 1-5`),
 * every other byte as it was: the owner changing when it runs changes nothing else. Undefined when `line` is no
 * schedule or the text has no frontmatter.
 */
export function withWhen(text: string, line: string): string | undefined {
	const field = scheduleField(line);
	const match = /^(---\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/.exec(text);
	if (field === undefined || match === null) return undefined;
	const lines = (match[2] ?? "").split(/\r?\n/);
	const scheduled = (each: string) => /^(every|at|cron):/.test(each);
	const first = lines.findIndex(scheduled);
	const kept = lines.filter((each) => !scheduled(each));
	// where its schedule was; else after its description
	const at = first !== -1 ? first : kept.findIndex((each) => each.startsWith("description:")) + 1;
	kept.splice(at, 0, `${field.key}: ${field.value}`);
	return `${match[1]}${kept.join("\n")}${match[3]}${text.slice(match[0].length)}`;
}

const FRONTMATTER = /^(---\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/;

/**
 * A routine file's text with its description line replaced, every other byte as it was. Undefined when the text has
 * no frontmatter or no description line.
 */
export function withDescription(text: string, description: string): string | undefined {
	const match = FRONTMATTER.exec(text);
	if (match === null) return undefined;
	const lines = (match[2] ?? "").split(/\r?\n/);
	const at = lines.findIndex((each) => each.startsWith("description:"));
	if (at === -1) return undefined;
	lines[at] = `description: ${description}`;
	return `${match[1]}${lines.join("\n")}${match[3]}${text.slice(match[0].length)}`;
}

/** A routine file's text with what it does each run (its body) replaced, its frontmatter as it was. */
export function withAsk(text: string, ask: string): string | undefined {
	const match = FRONTMATTER.exec(text);
	if (match === null) return undefined;
	const head = match[0].endsWith("\n") ? match[0] : `${match[0]}\n`;
	return `${head}${ask.trim()}\n`;
}

/**
 * What a `schedule` call wrote, in its result's details: the routine by id and name, the hash of the file, and
 * whether it made one (`added`), changed one in effect (`changed`), or found it in effect as written (`same`).
 */
export type RoutineReceipt = {
	readonly kind: "routine";
	readonly id: string;
	readonly name: string;
	readonly sha: string;
	readonly change: "added" | "changed" | "same";
};

/** What the store knows of a routine beyond its file. */
export type RoutineRecord = {
	/** Its file, relative to the workspace: the one place that joins its id to a file. */
	path: string;
	/**
	 * The agent a shared routine belongs to, whose chat its wakes go to: the agent whose chat wrote it, or the one the
	 * owner made it for; the lead when unset (a file the owner allowed that no `schedule` call wrote). A routine in an
	 * agent's folder is that agent's, whatever this says.
	 */
	agent?: string;
	/** When it was first allowed: `every` counts from here. */
	since?: number;
	/** The hash of the accepted file its task runs. */
	sha?: string;
	/** Its live task, while it has one. */
	task?: number;
	/** Up to when its due times are fired: the newest it fired for, or, firing late, when it did. */
	fired?: number;
	/** The Turn of its newest wake, which says whether that run still goes. */
	turn?: number;
	/** That Turn, once a stall of it was told, so it is told once. */
	stalled?: number;
	/** When it woke, within the last day: its runs a day counts them. */
	wakes?: number[];
	/** When it last woke, kept past the day its runs a day looks at. */
	last?: number;
	/** When its newest run failed. */
	failed?: number;
	/**
	 * Why its runs fail, as `failureKey` words, while they keep failing: a run that fails the same way again is not told
	 * again. A run that answers clears it; a run the owner stopped leaves it.
	 */
	failing?: string;
	/** The keys of the owner's newest "Run now" clicks, so a click sent twice runs once. */
	ranNow?: string[];
	/** Its newest runs and the due times it skipped, newest last (at most `RUNS_KEPT`): its history in the panel. */
	runs?: RoutineRunRecord[];
	/**
	 * The owner made or changed it: the accepted file's new hash, and the hash the box held before (null: none). The store took the
	 * change first; until the box holds it too, this says to write it there (again, after a restart).
	 */
	edit?: { sha: string; base: string | null };
	/**
	 * Why it is held: the owner paused it, it reached its runs a day (`limit`), or a run of it ended it (`ended`, and
	 * `ended` says when, why and which run). Resume clears any of them; a version the owner allows from the box clears
	 * `ended` too.
	 */
	paused?: "owner" | "limit" | "ended";
	/**
	 * A run of it found what it follows had ended, and ended it: when, why in the run's words, and the run, so that
	 * run's call replayed ends nothing twice.
	 */
	ended?: { at: number; why: string; run: number };
	/** A one-time routine that ran, when. */
	done?: number;
	/**
	 * The hashes of the box's versions the owner allowed, newest last (at most `ALLOWED_KEPT`): the chat that wrote one
	 * says it was allowed, whatever changed since, and one never allowed was declined.
	 */
	allowed?: string[];
	/** Of those, the ones the owner edited before allowing them (at most `ALLOWED_KEPT`): what runs is their version. */
	edited?: string[];
	/**
	 * When the owner removed it. Its id names the routine it was, whose runs and log stay under it, and never a later
	 * file at its path: that is another routine, with an id of its own.
	 */
	gone?: number;
};

/**
 * One run of a routine, or a due time it skipped, written in the commit that decided it: fired for `due` (the owner's
 * Run now when `owner`) as Turn `turn` into chat `chat`; once that Turn ends, how (`ended` and `result`, `why` it
 * failed) and its wake's entry and answer in the chat, so what it said is read there and its line found. A skipped one
 * says why: its last run still went, its agent was not active, or it reached its runs a day and paused.
 */
export type RoutineRunRecord = {
	at: number;
	due?: number;
	owner?: true;
	chat?: number;
	/** The conversation it ran in, apart from the chat: its work and its usage are there. */
	run?: number;
	/** Its line's entry in the chat, when it ran apart and drew one there. */
	line?: number;
	turn?: number;
	ended?: number;
	result?: "answered" | "failed" | "stopped";
	why?: string;
	entry?: number;
	answer?: number;
	skipped?: "running" | "inactive" | "limit";
};

/** How many runs a routine's record remembers: a page or a few of its history; the chat holds the rest. */
export const RUNS_KEPT = 50;

/** Record a run (or a skipped due time) of `record`, keeping its newest `RUNS_KEPT`. */
export function addRun(record: RoutineRecord, run: RoutineRunRecord): void {
	record.runs = [...(record.runs ?? []).slice(-(RUNS_KEPT - 1)), run];
}

/** How many allowed versions a routine's record remembers: a chat's line looks back at its own write, a few at most. */
export const ALLOWED_KEPT = 8;

/**
 * Each routine's record, by its id: an opaque string, which nothing takes apart. One minted here is `MINTED`; one from
 * before ids were minted is its place as it then was (`<agent>/<name>`, or a shared one's `<name>`) and stays that
 * string wherever its file is now.
 */
export const Routines = defineDoc<{ routines: { [id: string]: RoutineRecord } }>({
	kind: "banda.routines",
	version: 1,
	scope: "session",
	initial: () => ({ routines: {} }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 64,
});

/**
 * The control room's switch and where routines live: `paused` since when, while the owner has everything paused; and the
 * chat that holds the routines' tasks, which runs no agent and is listed nowhere.
 */
export const Control = defineDoc<{ paused?: number; chat?: number }>({
	kind: "banda.control",
	version: 1,
	scope: "session",
	initial: () => ({}),
	checkpointWhen: () => true,
});

/** A minted id: `r` and ten characters of a Wait's key. Only a request's check reads it (`requested`). */
export const MINTED = /^r[2-9a-hjkmnp-z]{10}$/;

/** The id of the routine whose file is `path`; undefined when the store knows none there. One removed is none. */
export const routineAt = (routines: { readonly [id: string]: RoutineRecord }, path: string): string | undefined =>
	Object.keys(routines).find((id) => routines[id]?.path === path && routines[id]?.gone === undefined);

/**
 * The id of the routine whose file is `path`, minted with its record when the store knows none there. `routines` is
 * the doc's value inside a commit, so the check and the write are one transaction: two finders of one file mint one
 * id. A routine the owner removed is not found: a file written again at its path mints a new id, and takes nothing of
 * the removed one's (its pause, its runs, whose it was), as an agent's id is never another's.
 */
export function identify(routines: { [id: string]: RoutineRecord }, path: string): string {
	const known = routineAt(routines, path);
	if (known !== undefined) return known;
	let id = `r${newKey()}`;
	while (routines[id] !== undefined) id = `r${newKey()}`;
	routines[id] = { path };
	return id;
}

/**
 * Whether `record` is one only a box file made: the store knows nothing of it beyond its path, and no owner's choice,
 * run or agent's write is under its id. Such a record goes once its file is gone from the box (`unheld`).
 */
export const onlyFound = (record: RoutineRecord): boolean => Object.keys(record).every((key) => key === "path");

/** Where `record`'s file puts its routine; its path must hold one. */
export function routineRef(record: Pick<RoutineRecord, "path">): RoutineRef {
	const ref = routineOfPath(record.path);
	if (ref === undefined) throw new Error(`${record.path} holds no routine`);
	return ref;
}

/** The routine `id` as accepted, or undefined when there is none, or what was accepted does not parse. */
export async function acceptedRoutine(tx: Tx, id: string): Promise<(Routine & { readonly sha: string }) | undefined> {
	const record = (await tx.doc(Routines)).routines[id];
	// a removed one's path may hold another routine's file since: never this id's to run
	if (record === undefined || record.gone !== undefined) return undefined;
	const file = (await tx.doc(Accepted)).files[record.path];
	if (file === undefined) return undefined;
	const parsed = parseRoutine(routineRef(record).name, file.text);
	return "routine" in parsed ? { ...parsed.routine, sha: file.sha } : undefined;
}

/** When a routine is next due, from its file and its record; undefined when it never is again. */
export function dueOf(routine: Pick<Routine, "when">, record: RoutineRecord, now: number): number | undefined {
	const since = record.since ?? now;
	return nextDue(routine.when, record.fired ?? since, since);
}

/** A wake's entry: the routine (its id), and the due time it is for; or, run by the owner, when they asked. */
export type WakeData = {
	readonly routine: string;
	readonly due: number;
	readonly description: string;
	readonly owner?: true;
};
export const WAKE = inputKind("banda.routine-wake");
export const RoutineWakeEntry = defineInput<WakeData>(WAKE);

export { type RoutineRun, RoutineRuns } from "./routine-runs.ts";

/**
 * A run's line in its chat, drawn the first time the run speaks to the owner: it sends something, it fails, or a coding
 * session it started asks them. Once: a run that speaks again has its line already.
 */
export async function runLine(tx: Tx, run: RoutineRun): Promise<void> {
	if (run.line !== undefined) return;
	const line = await tx.appendEntry(run.chat as ConversationId, entryOf(RoutineWakeEntry, run.wake));
	run.line = Number(line.id);
}

/** What a run sent, said in its agent's chat: the chat draws it as the agent's message, and its model reads it. */
export type RoutineSaidData = {
	readonly routine: string;
	readonly run: number;
	readonly call: string;
	readonly text: string;
	readonly files?: string[];
	readonly at: number;
};
export const ROUTINE_SAID = "banda.routine-said";
export const RoutineSaidEntry = defineEntry<RoutineSaidData>(ROUTINE_SAID);

/**
 * A run ended its routine (`end_routine`), as its chat's entry says it: which routine, its name and what it was for (its
 * title, as its row says it), and why, in the run's words. The chat draws it as a plain line, not an error: the
 * routine did its job, and the line is what tells the owner.
 */
export type EndedData = {
	readonly routine: string;
	readonly name: string;
	readonly description: string;
	readonly why: string;
	readonly at: number;
};
export const ROUTINE_ENDED = "banda.routine-ended";
export const RoutineEndedEntry = defineEntry<EndedData>(ROUTINE_ENDED);

/**
 * A routine in trouble, as its chat's entry says it: its newest run failed (`why`, in the daemon's words), a due time
 * was skipped because its last run still goes (`due`), or it ran the most times a day it may and paused alone
 * (`runsADay`). The chat draws it as an error line, and it counts as unread.
 */
export type TroubleData = {
	readonly routine: string;
	readonly description: string;
	readonly at: number;
} & (
	| { readonly trouble: "failed"; readonly why: string }
	| { readonly trouble: "stalled"; readonly due: number }
	| { readonly trouble: "limit"; readonly runsADay: number }
);
export const TROUBLE = "banda.routine-trouble";
export const RoutineTroubleEntry = defineEntry<TroubleData>(TROUBLE);

/** A run's failure as words that stay the same when only its numbers change (ids, counts, times). */
export const failureKey = (why: string): string => why.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

/** Tell chat `chat` that a routine is in trouble, in the commit that decided it. */
export async function troubleIn(tx: Tx, chat: number, data: TroubleData): Promise<void> {
	await tx.appendEntry(chat as ConversationId, entryOf(RoutineTroubleEntry, data));
}

/**
 * A run that starts late, whatever kept it (its agent's provider's sign-in failing to renew, the daemon stopped, the
 * computer asleep): it runs at `at`, once for the `dues` due times from the one it is for, counted up to `DUES_COUNTED`.
 */
export type Late = { readonly at: number; readonly dues: number };

/** How long after its due time a run is late: from then on its wake would name another minute than the due one. */
const LATE_MS = 60_000;
/** How many due times a late run counts at most: past that it says only "or more", so a long gap costs no more to word. */
export const DUES_COUNTED = 100;

/** Whether a run for `due` that starts at `now` is late, and for how many due times it then stands (`Late`). */
export function lateFor(routine: Pick<Routine, "when">, due: number, since: number, now: number): Late | undefined {
	if (now - due < LATE_MS) return undefined;
	return { at: now, dues: 1 + nextRuns(routine.when, due, since, DUES_COUNTED - 1, now).length };
}

/** What the model reads when a routine wakes it; `owner`, when the owner ran it now; `late`, when it starts late (`Late`). */
export function wakeText(routine: Routine, due: number, owner = false, late?: Late): string {
	const zone = "every" in routine.when ? hostZone() : (routine.when.zone ?? hostZone());
	const words = whenWords(routine.when);
	const time = (at: number) => `${localTime(at, zone)} ${zone}`;
	const when = time(due);
	const runs = (words[0] ?? "").toLowerCase() + words.slice(1);
	const why = owner
		? `The owner asked your routine "${routine.name}" to run now, at ${when} (it runs ${runs}): `
		: late === undefined
			? `Your routine "${routine.name}" was due at ${when} (${runs}): `
			: `Your routine "${routine.name}" was due at ${when} (${runs}) and runs late, at ${time(late.at)}, ` +
				`${late.dues === 1 ? "for that due time" : `once for all ${late.dues}${late.dues === DUES_COUNTED ? " or more" : ""} due times since then`}: `;
	return (
		why +
		`${routine.description}. ${owner ? "" : "Nobody is waiting on this run, and "}` +
		`${owner ? "The owner" : "the owner"} sees nothing you do not send with message_user.\n\n` +
		routine.ask +
		WAKE_END
	);
}

/** What every wake ends with, after the routine's own words. */
const WAKE_END =
	"\n\nSend only what is worth their attention: most runs need to say nothing. Once what it follows has ended " +
	`(merged, closed, shipped, the date passed), end it with ${END_ROUTINE}; a run with nothing to say ends nothing.`;

/**
 * The routine's own words in a wake's text, as `wakeText` put them: what follows its first paragraph (one line: a
 * description is one), up to what every wake ends with. Undefined for text that is no wake's.
 */
export function wakeAsk(text: string): string | undefined {
	const start = text.indexOf("\n\n");
	if (start < 0 || !text.endsWith(WAKE_END) || start + 2 > text.length - WAKE_END.length) return undefined;
	return text.slice(start + 2, text.length - WAKE_END.length);
}

export type RoutinesOptions = {
	/**
	 * Start a run of routine `routine` for chat `chat`'s agent in a conversation of its own, its input queued there and
	 * watched by a Turn: the run's conversation and the Turn's id.
	 */
	readonly startRun: (
		tx: Tx,
		chat: number,
		input: { readonly key: string; readonly text: string; readonly wake: WakeData },
	) => Promise<{ readonly run: number; readonly turn: number }>;
	/**
	 * Agent `agent`'s one chat, made and routed if it has none yet; undefined when that agent is not active (archived or
	 * gone), so nothing runs as another agent instead.
	 */
	readonly agentChat: (tx: Tx, agent: string) => Promise<number | undefined>;
	/** The workspace's root in the box, where the tools write routine files; none, and they cannot. */
	readonly workspace?: () => string | undefined;
	/**
	 * The provider a run of agent `agent` started now would think with (its account's id, as pi-ai keys it) and its
	 * check, while that provider's sign-in fails to renew; else undefined. Reads only.
	 */
	readonly signInFailing: (tx: Tx, agent: string) => Promise<SignInFailing | undefined>;
	/** What keeps a held due time's check alive (`waitOut`). */
	readonly signInHeld?: SignInHeld;
};

/**
 * `fire`: a due time. One whose agent's provider fails to renew its sign-in stays at it, its task waiting on that
 * provider's check (`waitOut`) instead of sleeping: what it waits for is read from that, never kept here.
 */
export type RoutineCheckpoint = { phase: "wait" } | { phase: "fire"; due: number };
type RoutineEnd = { readonly ended: string };

/**
 * The agent a routine belongs to: the one whose folder holds its file; for a shared one, the one its record names,
 * else the lead.
 */
export const routineAgent = (record: Pick<RoutineRecord, "path" | "agent">): string =>
	routineRef(record).agent ?? record.agent ?? LEAD;

/** The agent `chat` runs; undefined when it records none, so nothing is written as an agent guessed at. */
const agentOf = async (tx: Tx, chat: number) => (await tx.doc(ChatAgent, chat as ConversationId)).agent?.id;

export function defineRoutines(options: RoutinesOptions) {
	/** Drop `task` from its routine's record, if it is still the one there, and end it. */
	const ending = async (tx: Tx, name: string, task: number, ended: string) => {
		const record = (await tx.doc(Routines)).routines[name];
		if (record?.task === task) delete record.task;
		return { status: "terminal" as const, outcome: { status: "completed" as const, result: { ended } } };
	};

	/** Its input's `name` is the routine's id. */
	const Routine = defineTask<{ name: string }, RoutineCheckpoint, RoutineEnd>({
		name: ROUTINE_TASK,
		version: 1,
		initial: () => ({ phase: "wait" }),
		phases: {
			wait: (task, runtime, ctx) =>
				runtime.commit(async (tx) => {
					const { name } = task.input;
					const id = Number(task.id);
					const routine = await acceptedRoutine(tx, name);
					const record = (await tx.doc(Routines)).routines[name];
					if (routine === undefined || record === undefined || record.task !== id) return ending(tx, name, id, "gone");
					if ((await tx.doc(Control)).paused !== undefined || record.paused !== undefined)
						return ending(tx, name, id, "paused");
					const due = dueOf(routine, record, runtime.now());
					if (due === undefined) {
						record.done ??= record.fired ?? runtime.now();
						return ending(tx, name, id, "done");
					}
					const far = runtime.now() + LONGEST_SLEEP;
					return due <= far
						? { status: "sleeping", until: due, checkpoint: { phase: "fire", due } }
						: { status: "sleeping", until: far, checkpoint: { phase: "wait" } };
				}, ctx),
			fire: (task, runtime, ctx) => fire(task, runtime, ctx),
		},
		abort: (task, runtime, ctx) =>
			runtime.commit(async (tx) => {
				const record = (await tx.doc(Routines)).routines[task.input.name];
				if (record?.task === Number(task.id)) delete record.task;
				return { status: "terminal", outcome: { status: "aborted", reason: "aborted" } };
			}, ctx),
	});

	/**
	 * A due time of the routine: whether it fires at all (gone, paused, waiting for its agent's sign-in, its last run
	 * still going, its runs a day), then its one wake.
	 */
	async function fire(
		task: RunningTask<{ name: string }, Extract<RoutineCheckpoint, { phase: "fire" }>, RoutineEnd>,
		runtime: TaskRuntime<{ name: string }, RoutineCheckpoint, RoutineEnd, object>,
		ctx: Context,
	): Promise<void> {
		const { name } = task.input;
		const id = Number(task.id);
		const { due } = task.state.checkpoint;
		// whether the first commit settled this due time: gone, paused, at its limit, or skipped for a run still going
		let ended = false;
		// first, whether it fires at all: its file, the pause, its newest run, its runs a day
		await runtime.commit(async (tx) => {
			const pre = (await tx.doc(Routines)).routines[name];
			const prior = pre?.turn === undefined ? undefined : await tx.task(pre.turn as TaskId);
			const runs = (await tx.doc(RoutineRuns)).runs;
			const routine = await acceptedRoutine(tx, name);
			const record = (await tx.doc(Routines)).routines[name];
			const now = runtime.now();
			const stop = (why: string) => {
				ended = true;
				return ending(tx, name, id, why);
			};
			if (routine === undefined || record === undefined || record.task !== id) return stop("gone");
			if ((await tx.doc(Control)).paused !== undefined || record.paused !== undefined) return stop("paused");
			// its agent's provider cannot renew its sign-in: the due time waits, burning nothing and telling no chat,
			// and fires once that works, for every due time that came meanwhile
			const failing = await options.signInFailing(tx, routineAgent(record));
			if (failing !== undefined) {
				ended = true;
				return waitOut(tx, failing, { phase: "fire" as const, due }, now, options.signInHeld);
			}
			if (prior !== undefined && prior.state.status !== "terminal") {
				// its last run still goes: this due time is skipped, and the owner told once, in the chat it runs in.
				// A run that started since this due time is its run (the owner's Run now, while it waited): nothing is
				// skipped, and nothing told
				const covered = record.last !== undefined && record.last >= due;
				if (!covered && record.turn !== undefined && record.stalled !== record.turn) {
					record.stalled = record.turn;
					await log(tx, { at: now, routine: name, what: "skipped a turn: its last run is still going" });
					// told in its agent's chat, not the conversation the run goes on in
					const { chat: ran } = prior.input as { chat: number };
					const chat = runs[ran]?.chat ?? ran;
					addRun(record, { at: now, due, chat, skipped: "running" });
					await troubleIn(tx, chat, {
						routine: name,
						description: routine.description,
						at: now,
						trouble: "stalled",
						due,
					});
				}
				record.fired = Math.max(due, now);
				// and nothing more is done for it: the wake below is for a due time that fires
				ended = true;
				return { status: "running", checkpoint: { phase: "wait" } };
			}
			const wakes = (record.wakes ?? []).filter((at) => at > now - DAY);
			record.wakes = wakes;
			if (wakes.length >= routine.runsADay) {
				record.paused = "limit";
				await log(tx, { at: now, routine: name, what: "paused: it ran the most times a day it may" });
				const chat = await options.agentChat(tx, routineAgent(record));
				addRun(record, { at: now, due, ...(chat === undefined ? {} : { chat }), skipped: "limit" });
				if (chat !== undefined)
					await troubleIn(tx, chat, {
						routine: name,
						description: routine.description,
						at: now,
						trouble: "limit",
						runsADay: routine.runsADay,
					});
				return stop("limit");
			}
			return undefined;
		}, ctx);
		if (ended) return;
		await runtime.commit(async (tx) => {
			const routine = await acceptedRoutine(tx, name);
			const record = (await tx.doc(Routines)).routines[name];
			if (routine === undefined || record === undefined || record.task !== id) return ending(tx, name, id, "gone");
			const now = runtime.now();
			const next = { status: "running" as const, checkpoint: { phase: "wait" as const } };
			// every due time up to now comes in this one: those missed while it could not fire are not fired again
			record.fired = Math.max(due, now);
			// a run that starts late says so, and how many due times it stands for
			const text = wakeText(routine, due, false, lateFor(routine, due, record.since ?? now, now));
			const agent = routineAgent(record);
			const chat = await options.agentChat(tx, agent);
			if (chat === undefined) {
				await log(tx, { at: now, routine: name, what: `skipped a turn: ${agent} is not active` });
				addRun(record, { at: now, due, skipped: "inactive" });
				return next;
			}
			const data: WakeData = { routine: name, due, description: routine.description };
			const { run, turn } = await options.startRun(tx, chat, { key: `routine:${name}:${due}`, text, wake: data });
			record.turn = turn;
			record.wakes = [...(record.wakes ?? []), now];
			record.last = now;
			addRun(record, { at: now, due, chat, run, turn });
			await log(tx, { at: now, routine: name, what: "ran" });
			return next;
		}, ctx);
	}

	/**
	 * Bring the routines' tasks in line with the accepted files: one live task per accepted routine that is neither paused nor
	 * done, made again when its file changed; none while everything is paused. Tasks no longer needed are aborted.
	 */
	async function reconcile(harness: Harness, now: number, ctx: Context = context): Promise<void> {
		const stale = await harness.commit(async (tx) => {
			// reads first: a transaction reads tables only until its first write
			const { routines } = await tx.doc(Routines);
			const live = new Map<string, boolean>();
			// a task waiting on a check that is not its agent's provider's now (the agent thinks with another provider, or
			// that one works again while its old check still renews): made again, so the due time fires or waits on what
			// holds it now
			const unheld = new Set<string>();
			for (const [name, record] of Object.entries(routines))
				if (record.task !== undefined) {
					const found = await tx.task(record.task as TaskId);
					live.set(name, found !== undefined && found.state.status !== "terminal");
					if (found === undefined || found.state.status === "terminal") continue;
					if (found.state.status !== "waiting") continue;
					const failing = await options.signInFailing(tx, routineAgent(record));
					if (failing === undefined || !found.state.on.includes(failing.check as TaskId)) unheld.add(name);
				}
			// an accepted routine file the store knows no routine for gets its record here: none runs unnamed
			const names = Object.keys((await tx.doc(Accepted)).files)
				.filter((path) => routineOfPath(path) !== undefined)
				.map((path) => identify(routines, path));
			const control = await tx.doc(Control);
			const old: number[] = [];
			const drop = (name: string, record: RoutineRecord) => {
				if (record.task !== undefined && live.get(name) === true) old.push(record.task);
				live.delete(name);
				delete record.task;
			};
			for (const [name, record] of Object.entries(routines)) if (!names.includes(name)) drop(name, record);
			for (const name of names) {
				const routine = await acceptedRoutine(tx, name);
				const record = routines[name];
				if (record === undefined) continue;
				if (routine === undefined) {
					drop(name, record);
					continue;
				}
				if (record.sha !== routine.sha) {
					// a changed file runs from now; what it already fired stays fired
					if (record.sha !== undefined) record.since = now;
					record.sha = routine.sha;
					delete record.done;
					drop(name, record);
				}
				record.since ??= now;
				if (control.paused !== undefined || record.paused !== undefined || record.done !== undefined) {
					drop(name, record);
					continue;
				}
				if (unheld.has(name)) drop(name, record);
				if (record.task !== undefined && live.get(name) === true) continue;
				if (control.chat === undefined)
					control.chat = Number((await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
				record.task = Number(
					await tx.createTask(
						Routine,
						{ name },
						{
							ownership: { kind: "conversation" },
							background: true,
							conversationId: control.chat as ConversationId,
						},
					),
				);
			}
			return old;
		}, ctx);
		for (const task of stale) await harness.abortTask(task as TaskId, ctx);
	}

	/**
	 * Write a routine file into the box for the owner to allow, from a tool call, in the folder of the agent whose chat
	 * calls it: `agents/<agent>/routines/<name>.md`. Its own routine of that name is changed; another agent's, or a shared
	 * one, of the same name is another routine, never touched. What it says, and its receipt: the file it wrote, by id
	 * and hash, and whether that made a routine, changed one in effect, or was already in effect as written. The
	 * routine has its record, and so its id, before its file is written.
	 */
	async function propose(
		api: Parameters<ToolRegistration["execute"]>[1],
		name: string,
		text: string,
		ctx: Context,
	): Promise<{ readonly text: string; readonly receipt: RoutineReceipt }> {
		const parsed = parseRoutine(name, text);
		if ("errors" in parsed) throw new Refused(`Not written: ${parsed.errors.join("; ")}.`);
		if ("at" in parsed.routine.when && parsed.routine.when.at <= api.now())
			throw new Refused("Not written: that time has passed; give one still to come.");
		const root = options.workspace?.();
		if (root === undefined || api.env === undefined)
			throw new Refused("Not written: there is no workspace to write to.");
		const sha = shaOf(text);
		const found = await api.commit(async (tx) => {
			const agent = await agentOf(tx, Number(api.conversationId));
			if (agent === undefined) return undefined;
			const files = (await tx.doc(Accepted)).files;
			const known = files[routinePath({ agent, name })]?.sha;
			const { routines } = await tx.doc(Routines);
			// a shared routine of the same name that also wakes this agent: both run once this one is allowed
			const shared = routinePath({ name });
			const twin =
				files[shared] !== undefined &&
				routineAgent(routines[routineAt(routines, shared) ?? ""] ?? { path: shared }) === agent;
			const id = identify(routines, routinePath({ agent, name }));
			// its folder says whose it is; the record says it too, for whoever reads only the record
			(routines[id] as RoutineRecord).agent = agent;
			return { id, agent, known, twin };
		}, ctx);
		if (found === undefined) throw new Refused("Not written: this chat runs no agent a routine could belong to.");
		const { id, agent, known, twin } = found;
		const change = known === sha ? "same" : known === undefined ? "added" : "changed";
		const path = routinePath({ agent, name });
		const made = await api.env.createDir(`${root}/${routineFolder({ agent })}`, { recursive: true }, ctx);
		if (!made.ok) throw new Refused(`Not written: ${made.error.message}`);
		// its folder is a folder, never a link elsewhere: what is written there is read back as this agent's alone
		for (const folder of folderChain({ agent })) {
			const info = await api.env.fileInfo(`${root}/${folder}`, ctx);
			if (!info.ok || info.value.kind !== "directory")
				throw new Refused(`Not written: ${folder} is not a folder (a link, or a file); the owner can fix it.`);
		}
		const written = await api.env.writeFile(`${root}/${path}`, text, ctx);
		if (!written.ok) throw new Refused(`Not written: ${written.error.message}`);
		// the shared routine goes on as it is, and runs too: said, so a reschedule never runs twice unseen
		const beside = twin
			? ` The shared ${routinePath({ name })} also runs as you and is unchanged: once this is allowed, both run. ` +
				"If this one replaces it, tell the owner; only they can remove the shared one."
			: "";
		return {
			text:
				(change === "same"
					? `${path} is already in effect, as written.`
					: `Wrote ${path}. It runs once the owner allows it; until then it does nothing. They see it in ` +
						"the chat as a card to set it up: do not ask them to approve it, nor say it is set.") + beside,
			receipt: { kind: "routine", id, name, sha, change },
		};
	}

	/**
	 * Run routine `name` once now, as the owner asked: one wake into its chat, beside its schedule, which stays as it was.
	 * `key` is the click's, so a click sent twice runs once. Refused while its last run still goes, as a due time would skip its
	 * turn; the owner's own pause (of it, or of everything) does not hold it back: it is their decision.
	 */
	async function runNow(
		harness: Harness,
		name: string,
		key: string,
		now: () => number,
		ctx: Context = context,
	): Promise<"ran" | "already"> {
		/** Whether it may run: undefined when it may, "already" for a click it took, or why not. */
		const vet = async (tx: Tx) => {
			const record = (await tx.doc(Routines)).routines[name];
			const prior = record?.turn === undefined ? undefined : await tx.task(record.turn as TaskId);
			const routine = await acceptedRoutine(tx, name);
			if (routine === undefined || record === undefined)
				throw new RoutineRefused(`there is no routine named ${name}`, 404);
			if (record.ranNow?.includes(key)) return { already: true as const };
			const agent = routineAgent(record);
			if (await isArchived(tx, agent))
				throw new RoutineRefused(`${await agentWords(tx, agent)} is archived: restore it to run its routines`, 409);
			if (prior !== undefined && prior.state.status !== "terminal")
				throw new RoutineRefused("its last run is still going: it runs again once that one ends", 409);
			return { routine, record };
		};
		const first = await harness.commit(vet, ctx);
		if ("already" in first) return "already";
		return harness.commit(async (tx) => {
			const vetted = await vet(tx);
			if ("already" in vetted) return "already" as const;
			const { routine, record } = vetted;
			const at = now();
			const agent = routineAgent(record);
			const chat = await options.agentChat(tx, agent);
			if (chat === undefined) throw new RoutineRefused(`${agent} is not active: it cannot run as anyone else`, 409);
			const data: WakeData = { routine: name, due: at, description: routine.description, owner: true };
			const { run, turn } = await options.startRun(tx, chat, {
				key: `routine:${name}:owner:${key}`,
				text: wakeText(routine, at, true),
				wake: data,
			});
			record.turn = turn;
			record.wakes = [...(record.wakes ?? []).filter((each) => each > at - DAY), at];
			record.last = at;
			addRun(record, { at, due: at, owner: true, chat, run, turn });
			record.ranNow = [...(record.ranNow ?? []).slice(-(RAN_NOW_KEPT - 1)), key];
			await log(tx, { at, routine: name, what: "You ran it now" });
			return "ran" as const;
		}, ctx);
	}

	const said = (text: string, isError = false) => ({
		output: [{ type: "text" as const, text }],
		...(isError ? { isError: true } : {}),
	});
	const run = async (fn: () => Promise<{ readonly text: string; readonly receipt: RoutineReceipt }>) => {
		try {
			const { text, receipt } = await fn();
			return { ...said(text), details: { receipt } };
		} catch (error) {
			if (error instanceof Refused) return said(error.message, true);
			throw error;
		}
	};

	const common = {
		name: Type.String({
			minLength: 1,
			maxLength: 60,
			description: "Its name: lowercase words joined by -, such as call-mum.",
		}),
		description: Type.String({
			minLength: 1,
			maxLength: 120,
			description: "What it is for, in a few words the owner reads.",
		}),
		ask: Type.String({
			minLength: 1,
			description: "What to do when it is due, as a complete brief to yourself: you will remember nothing else.",
		}),
		max_runs_a_day: Type.Optional(
			Type.Integer({
				minimum: 1,
				maximum: MAX_RUNS_A_DAY,
				description:
					`The most times it may run in one day before it pauses itself: a whole number from 1 to ${MAX_RUNS_A_DAY}, ` +
					`default ${DEFAULT_RUNS_A_DAY}. A safety limit per day, not how many times it runs in all, nor for how long: ` +
					"leave it out unless it runs more often than once an hour.",
			}),
		),
	};

	const schedule = defineTool({
		name: "schedule",
		description:
			'Keep a promise in time: when you tell the owner you will do something later ("I\'ll check tomorrow", "every ' +
			'Monday"), make it a routine, or it will not happen: you remember nothing between runs. Give exactly one of ' +
			"`every` (30m, 2h, 1d, 1w), `at` (2026-11-02 09:00, once) or `cron` (minute hour day month weekday). " +
			"`at` and `cron` are times on a wall clock: give `zone`, the IANA time zone of the place the owner means " +
			"(Europe/Lisbon), whenever you know it; without it they are in the zone your status line names, which is the " +
			"computer you run on, not where the owner is. Say the time back in the place's zone. It writes your own " +
			"agents/<your id>/routines/<name>.md, which runs once the owner allows it; writing the same name again changes " +
			"that routine of yours. Another agent's routine, or a shared one in routines/, of the same name is a different " +
			"routine: it never changes them. To follow a connection's object until it changes (a pull request, an issue, " +
			"a CI run, a thread, a file), use `watch`: it ends on its own. A routine following something with an end is " +
			`ended from its run with ${END_ROUTINE}.`,
		parameters: Type.Object({
			...common,
			every: Type.Optional(Type.String()),
			at: Type.Optional(Type.String()),
			cron: Type.Optional(Type.String()),
			zone: Type.Optional(
				Type.String({
					minLength: 1,
					maxLength: 64,
					description:
						"The IANA time zone `at` and `cron` are in, such as Europe/Lisbon: where the owner is, or the place they name.",
				}),
			),
		}),
		replay: "safe",
		execute: (args, api, ctx) =>
			run(async () => {
				const when = Object.fromEntries(
					(["every", "at", "cron", "zone"] as const).flatMap((key) =>
						args[key] === undefined ? [] : [[key, args[key]]],
					),
				);
				return propose(
					api,
					args.name,
					routineText({
						description: args.description,
						when,
						runsADay: args.max_runs_a_day ?? DEFAULT_RUNS_A_DAY,
						ask: args.ask,
					}),
					ctx,
				);
			}),
	}) as ToolRegistration;

	/**
	 * End the routine this run is for, at once and without asking: it stops waking, its file stays as it is, and the
	 * owner's Resume brings it back. The run's conversation names its routine, so no other can be ended, and a chat
	 * that is no run ends nothing. Its record names the run that ended it, so a call replayed ends nothing twice and
	 * draws one line.
	 */
	const endRoutine = defineTool({
		name: END_ROUTINE,
		description:
			"End this run's routine once what it follows has ended (merged, closed, shipped, the date passed); never " +
			"because a run has nothing to say. The owner reads your why; Resume brings it back.",
		parameters: Type.Object({
			why: Type.String({
				minLength: 1,
				maxLength: 200,
				description: "What ended, in one sentence: all the owner reads.",
			}),
		}),
		replay: "safe",
		execute: async (args, api, ctx) => {
			const why = args.why.replace(/\s+/g, " ").trim();
			if (why === "") return said("Not ended: say why in one sentence.", true);
			const done = await api.commit(async (tx) => {
				const run = Number(api.conversationId);
				const ran = (await tx.doc(RoutineRuns)).runs[run];
				if (ran === undefined) return { refused: "Not ended: only a routine's run can end its routine." };
				const record = (await tx.doc(Routines)).routines[ran.routine];
				if (record === undefined || record.gone !== undefined)
					return { refused: "Not ended: its routine is gone already." };
				const name = routineRef(record).name;
				// this run ended it already: a replayed call, or a second one, changes nothing
				if (record.paused === "ended" && record.ended?.run === run) return { name };
				const now = api.now();
				record.paused = "ended";
				record.ended = { at: now, why, run };
				await log(tx, { at: now, routine: ran.routine, what: `ended by its run: ${why}` });
				const data: EndedData = { routine: ran.routine, name, description: ran.wake.description, why, at: now };
				// the chat's model reads it too, so the chat never promises a routine that no longer runs
				await tx.appendEntry(ran.chat as ConversationId, {
					...entryOf(RoutineEndedEntry, data),
					model: [
						{ role: "user", content: `Your routine ${JSON.stringify(name)} ended itself: ${why}`, timestamp: now },
					],
				});
				return { name };
			}, ctx);
			if (done.refused !== undefined) return said(done.refused, true);
			return said(`Ended ${done.name}: it will not run again unless the owner resumes it.`);
		},
	}) as ToolRegistration;

	return { Routine, reconcile, runNow, tools: [schedule, endRoutine] };
}

class Refused extends Error {}

/** Why the owner's action on a routine did not happen, with the HTTP status that says it. */
export class RoutineRefused extends Error {
	readonly status: number;
	constructor(message: string, status: number) {
		super(message);
		this.status = status;
	}
}

/** How many of the owner's "Run now" clicks a routine remembers: a retry comes long before this many more clicks. */
const RAN_NOW_KEPT = 8;
