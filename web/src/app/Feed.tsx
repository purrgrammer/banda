/**
 * A chat's segments (`lib/chat.ts`) drawn with the chat's components: the owner's words and the agent's messages as
 * runs of bubbles, rich files, prompts the owner answers in place, and events as lines. A kind
 * the new feed does not draw yet falls back to its area's view, until slice 5b ports it.
 */

import {
	BookOpenIcon,
	BrainIcon,
	CalendarCheckIcon,
	CalendarClockIcon,
	CalendarXIcon,
	CircleAlertIcon,
	EyeIcon,
	EyeOffIcon,
	FilePenIcon,
	FileXIcon,
	RotateCwIcon,
	UserRoundPlusIcon,
	UsersIcon,
} from "lucide-react";
import { type ReactNode, useContext } from "react";
import { cn } from "@/lib/cn";
import { defaultAvatarFace } from "../../../src/core/avatar-face.ts";
import { DEFAULT_WAKES_A_DAY } from "../../../src/core/watch-limits.ts";
import { actOnRoutine } from "../areas/routines.ts";
import { AvatarCandidateMessage } from "../avatar/CandidateMessage.tsx";
import { AgentMessage } from "../chat/AgentMessage.tsx";
import { ChangeCard } from "../chat/Approval.tsx";
import { BandChangeRow } from "../chat/BandChange.tsx";
import { Browsed, QuestionCard } from "../chat/Cards.tsx";
import { Done, Settling } from "../chat/Done.tsx";
import { EDITED_WORDS } from "../chat/EditableText.tsx";
import { FailureRun } from "../chat/FailureRun.tsx";
import { Bubble, DaySeparator, MessageActions, Run, UnreadDivider } from "../chat/Feed.tsx";
import { openAskWords } from "../chat/floats.ts";
import { Line } from "../chat/Line.tsx";
import { cantAnswer } from "../chat/Panel.tsx";
import { ProposalCard } from "../chat/Proposal.tsx";
import { RoutineProposal } from "../chat/Routine.tsx";
import type { Who } from "../chat/Row.tsx";
import { routineScope } from "../chat/routine-card.ts";
import type { SignIn } from "../chat/SignInNotice.tsx";
import { SkillFeedItem } from "../chat/Skill.tsx";
import { WatchLine, WatchProposal } from "../chat/Watch.tsx";
import { WorkingLine } from "../chat/WorkingLine.tsx";
import { watchScope } from "../chat/watch-card.ts";
import { Markdown } from "../components/Markdown.tsx";
import { Mentionable } from "../components/MentionChip.tsx";
import { actOnProposal, answerAgent, answerWait, dismissQuestion } from "../lib/api.ts";
import { attempt } from "../lib/attempt.ts";
import { day, type Segment, THINKING, tryAgainAfter } from "../lib/chat.ts";
import { type Folded, failureRuns, segmentRoles } from "../lib/failure-runs.ts";
import { gladOnYes } from "../lib/glad.ts";
import { linkMentions } from "../lib/mentions.ts";
import { bandWords } from "../lib/segments/band.ts";
import { changeNoun, changeWords } from "../lib/segments/changes.ts";
import { movedAway, movedFrom } from "../lib/segments/routines.ts";
import { skillChangeWords } from "../lib/segments/skill-changes.ts";
import { watchCallWords, watchObject } from "../lib/segments/watches.ts";
import { showAgents, showControl, useShell } from "../lib/shell.ts";
import { AgentPreview } from "./AgentPreview.tsx";
import { ArtifactPart } from "./ArtifactPart.tsx";
import { ConnectFlowCard } from "./ConnectFlow.tsx";
import { DraftApproval } from "./DraftApproval.tsx";
import { approvalRow, questionRow } from "./done-rows.ts";
import { exchangeLine } from "./exchange-state.ts";
import { FilePart } from "./FilePart.tsx";
import { itemKeyOf } from "./feed-runs.ts";
import { HarnessSessionPart } from "./HarnessSession.tsx";
import { LiveView } from "./LiveBrowser.tsx";
import { FollowedObject, MessageObjects, MessageText } from "./Objects.tsx";
import { RunLine } from "./RunLine.tsx";
import { AskRef, sawFold, sawOpen, wasOpen } from "./Settled.tsx";
import { approvalState, questionState } from "./settled-states.ts";
import { routineTitle } from "./titles.ts";
import { watchActions } from "./watches.tsx";

export { day };
export const time = (at: number | undefined) =>
	at === undefined ? undefined : new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const dayLabel = (at: number) => {
	const now = new Date();
	if (day(at) === now.toDateString()) return "Today";
	if (day(at) === new Date(now.getTime() - 86_400_000).toDateString()) return "Yesterday";
	return new Date(at).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
};

/**
 * The owner's words in a bubble, each `@Name` of an agent the chat knows drawn as its chip, however far the message
 * has got: sending, queued or taken. The link is made here, for the eye alone, so the message stays what they wrote
 * and Copy gives that. With `chat`, the objects it names show too (`MessageText`).
 */
function OwnerWords({
	text,
	chat,
	agent,
}: {
	text: string;
	chat?: number | undefined;
	agent?: { readonly id: string; readonly name: string } | undefined;
}) {
	const agents = useContext(Mentionable);
	const linked = linkMentions(
		text,
		agents.map(({ id }) => id),
		agents,
	);
	return chat === undefined ? <Markdown>{linked}</Markdown> : <MessageText chat={chat} text={linked} agent={agent} />;
}

function ProposalFeedCard({ segment }: { segment: Extract<Segment, { kind: "proposal" }> }) {
	const { proposal, state, edited } = segment;
	const card = (
		<ProposalCard
			proposal={proposal}
			state={state}
			edited={edited}
			onAct={(action, edits) =>
				actOnProposal(proposal.id, action, edits).then(({ state }) =>
					state === "accepted" ? gladOnYes(proposal.from)(state) : state,
				)
			}
		/>
	);
	if (state === "pending") {
		sawOpen(segment.key);
		return card;
	}
	const yes = state === "accepted";
	// accepted as the owner edited it: the row says so, and reads their words, as an approval's does
	const note = yes && edited !== undefined && Object.keys(edited).length > 0 ? "as you edited it" : undefined;
	const row =
		proposal.kind === "agent" ? (
			<Done
				kind={yes ? "agent" : "declined"}
				action={yes ? "created" : "didn't create"}
				reference={
					yes
						? {
								agent: { id: proposal.agentId, name: proposal.name, face: proposal.face },
								title: edited?.description ?? proposal.description,
							}
						: { where: proposal.name }
				}
				note={note}
				card={card}
			/>
		) : proposal.kind === "group" ? (
			<Done
				kind={yes ? "agent" : "declined"}
				action={yes ? "created the group" : "didn't create the group"}
				reference={{ where: proposal.name, title: proposal.memberNames.join(", ") }}
				card={card}
			/>
		) : (
			<Done
				kind={yes ? "change" : "declined"}
				action={yes ? "updated" : "kept as it was"}
				reference={{
					agent: {
						id: proposal.agent,
						name: proposal.displayName,
						face: (yes ? proposal.proposedAgent : proposal.beforeAgent).face,
					},
				}}
				note={note}
				card={card}
			/>
		);
	return <Settling settled fresh={wasOpen(segment.key)} onFold={() => sawFold(segment.key)} card={card} row={row} />;
}

/** A routine's file name as words: portugal-fun-fact reads Portugal fun fact. */
const words = (name: string) => name.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

/**
 * A change to a file of the band's an agent made, a removal as much as a write: its card while it waits for the owner,
 * a line once answered. A routine's and a watch's card is the one their own tools' calls draw.
 */
function ChangeLine({
	chat,
	who,
	agent,
	segment,
}: {
	chat: number;
	who: Who;
	agent?: { readonly id: string; readonly name: string } | undefined;
	segment: Extract<Segment, { kind: "change" }>;
}) {
	const { subject, folder, name, state } = segment;
	const agentFile = subject?.agent;
	if (state === "pending") sawOpen(segment.key);
	if (state === "pending" && agentFile?.change !== undefined) {
		const change = agentFile.change;
		const removed = change.kind === "removed";
		return (
			<ChangeCard
				agent={who.name}
				what={removed ? `remove ${words(name)}` : `its file: ${words(name)}`}
				after={removed ? "" : <AgentPreview file={change} />}
				before={<AgentPreview file={agentFile.accepted} />}
				allowDisabled={!removed && !change.agent}
				onAllow={() =>
					void attempt("allow the change", () => answerAgent(name, true, removed ? null : (change.sha ?? null))).then(
						(done) => done && showAgents(gladOnYes(who.id)(done)),
					)
				}
				onKeep={() =>
					void attempt("keep it as it is", () => answerAgent(name, false, removed ? null : (change.sha ?? null))).then(
						(done) => done && showAgents(done),
					)
				}
			/>
		);
	}
	if (state === "pending" && subject?.routine !== undefined)
		return (
			<RoutineLine
				chat={0}
				who={who}
				segment={{
					kind: "routine",
					key: segment.key,
					state,
					id: subject.routine.id,
					name: subject.routine.name,
					routine: subject.routine,
				}}
			/>
		);
	if (state === "pending" && subject?.watch !== undefined)
		return (
			<WatchCallLine
				chat={chat}
				who={who}
				agent={agent}
				segment={{
					kind: "watchCall",
					key: segment.key,
					state,
					id: subject.watch.id,
					name: subject.watch.name,
					watch: subject.watch,
				}}
			/>
		);
	if (state === "done" || state === "declined")
		return (
			<Done
				kind={state === "declined" ? "declined" : folder === "agents" ? "change" : "permission"}
				action={state === "declined" ? "didn't allow" : "allowed"}
				reference={{ where: changeNoun(segment) }}
				time={segment.at === undefined ? undefined : time(segment.at)}
			/>
		);
	return <Line icon={state === "removed" ? FileXIcon : FilePenIcon}>{changeWords(segment)}</Line>;
}

/** An agent's name as the app says it, by its id: the lead's is the companion's. */
function agentNameOf(shell: ReturnType<typeof useShell>, id: string): string {
	const accepted = shell.agents.find((view) => view.accepted?.agent?.id === id)?.accepted?.agent;
	if (id === shell.companion?.id) return shell.companion.name ?? accepted?.name ?? "Sancho";
	return accepted?.name ?? id;
}

/** A routine an agent wrote: its card while it waits for the owner; set up, declined or stopped, a row. */
function RoutineLine({
	who,
	segment,
	onRoutine,
}: {
	chat: number;
	who: Who;
	segment: Extract<Segment, { kind: "routine" }>;
	onRoutine?: ((id: string) => void) | undefined;
}) {
	const { routine, state, name, id } = segment;
	const shell = useShell();
	const scope = routineScope(routine, (id) => agentNameOf(shell, id));
	const title =
		name === undefined
			? "a routine"
			: routineTitle(
					name,
					routine?.accepted?.routine?.description ??
						(routine?.change && "routine" in routine.change ? routine.change.routine?.description : undefined),
				);
	const change = routine?.change;
	if (state === "pending") sawOpen(segment.key);
	const set = routine?.accepted?.routine;
	if (state === "done" && set !== undefined) {
		const open = id === undefined || onRoutine === undefined ? undefined : () => onRoutine(id);
		const edited = segment.sha !== undefined && routine?.edited?.includes(segment.sha) === true;
		const card = (
			<RoutineProposal
				routine={{
					agent: who.name,
					...scope,
					title,
					kind: "new",
					when: set.when,
					next: (routine?.nextRuns ?? []).slice(0, 3).map(clock),
					ask: set.ask,
				}}
				settled={edited ? `Set up · ${EDITED_WORDS}` : "Set up"}
			/>
		);
		return (
			<Settling
				settled
				fresh={wasOpen(segment.key)}
				onFold={() => sawFold(segment.key)}
				card={card}
				row={
					<Done
						kind="routine"
						action="set up"
						reference={{ routine: { title, when: set.when }, onOpen: open }}
						note={edited ? "as you edited it" : undefined}
						card={card}
					/>
				}
			/>
		);
	}
	if (state === "declined" || state === "removed")
		return (
			<Done kind="declined" action={state === "declined" ? "didn't set up" : "stopped"} reference={{ where: title }} />
		);
	const all = shell.control?.routines ?? [];
	// its file moved: the moved file's card asks it, and this removal is part of that answer
	if (state === "pending" && routine !== undefined && movedAway(all, routine)) return null;
	const was = routine === undefined ? undefined : movedFrom(all, routine);
	if (
		state === "pending" &&
		routine !== undefined &&
		was !== undefined &&
		change?.kind === "added" &&
		change.routine !== undefined &&
		change.sha !== undefined
	) {
		const { routine: shown, sha } = change;
		return (
			<RoutineProposal
				routine={{
					agent: who.name,
					...scope,
					title,
					kind: "moved",
					was: routineTitle(was.name, was.accepted?.routine?.description),
					when: shown.when,
					next: [],
					ask: shown.ask,
				}}
				onAllow={() =>
					actOnRoutine(was.id, { action: "move", to: routine.id, sha }).then(gladOnYes(who.id)).then(showControl)
				}
				onDecline={() => actOnRoutine(routine.id, { action: "decline" }).then(showControl)}
			/>
		);
	}
	if (state === "pending" && routine !== undefined && id !== undefined && change !== undefined) {
		const shown = change.kind === "removed" ? routine.accepted?.routine : change.routine;
		return (
			<RoutineProposal
				routine={{
					agent: who.name,
					...scope,
					title,
					kind: change.kind === "added" ? "new" : change.kind,
					when: shown?.when ?? "",
					next: (routine.nextRuns ?? []).slice(0, 3).map(clock),
					ask: shown?.ask ?? "",
					...(change.kind === "removed" || shown === undefined
						? {}
						: { schedule: shown.schedule, ...(shown.zone === undefined ? {} : { zone: shown.zone }) }),
				}}
				// a refusal (a time that has passed by the time it arrives, a version changed since, a routine gone since) is
				// said on the card, which keeps its buttons and the owner's edit to correct
				onAllow={(edit) =>
					actOnRoutine(id, {
						action: "accept",
						sha: change.kind === "removed" ? null : (change.sha ?? null),
						...edit,
					})
						.then(gladOnYes(who.id))
						.then(showControl)
				}
				onDecline={() => actOnRoutine(id, { action: "decline" }).then(showControl)}
			/>
		);
	}
	const line = (() => {
		switch (state) {
			case "working":
				return `Setting up ${title}…`;
			case "stopped":
				return `Didn't finish setting up ${title}`;
			case "refused":
				return segment.why === undefined ? "No routine set up" : `No routine set up: ${segment.why}`;
			default:
				return `${title} set up${routine?.accepted?.routine === undefined ? "" : ` · ${routine.accepted.routine.when}`}`;
		}
	})();
	return (
		<Line icon={CalendarClockIcon} tone={state === "refused" ? "danger" : "quiet"}>
			{line}
		</Line>
	);
}

/** A `watch` call's line: the proposal card while the owner's answer waits, else one line saying how it stands. */
function WatchCallLine({
	chat,
	who,
	agent,
	segment,
}: {
	chat: number;
	who: Who;
	agent: { readonly id: string; readonly name: string } | undefined;
	segment: Extract<Segment, { kind: "watchCall" }>;
}) {
	const { watch, state, id } = segment;
	const shell = useShell();
	const change = watch?.change;
	// the object as the owner's references draw it: by its key once the daemon resolved it, else by the file's link
	const what = watchObject(segment);
	const inline = (
		<FollowedObject chat={chat} agent={agent} reference={watch?.object?.ref ?? what} fallback={what} strong />
	);
	if (state === "pending" && watch !== undefined && id !== undefined && change !== undefined) {
		const shown = change.kind === "removed" ? watch.accepted?.watch : change.watch;
		return (
			<WatchProposal
				// a refusal is of the change it answered: another written since is drawn afresh
				key={change.kind === "removed" ? "" : (change.sha ?? "")}
				watch={{
					agent: who.name,
					...watchScope(watch, (id) => agentNameOf(shell, id)),
					title: what,
					object: inline,
					kind: change.kind === "added" ? "new" : change.kind,
					until:
						shown?.until ??
						(watch.object?.ends?.length === 0 ? "you stop it" : watch.object?.ends?.join(" or ")) ??
						"any of its ends",
					...(shown?.account === undefined ? {} : { account: shown.account }),
					// the limit is said when the file gives one of its own
					...(shown?.wakesADay === undefined || shown.wakesADay === DEFAULT_WAKES_A_DAY
						? {}
						: { wakesADay: shown.wakesADay }),
					ask: shown?.ask ?? "",
					...(change.kind === "removed" || change.unreadable === undefined ? {} : { unreadable: change.unreadable }),
				}}
				onAllow={() =>
					watchActions.allow(id, change.kind === "removed" ? null : (change.sha ?? null)).then(gladOnYes(who.id))
				}
				onDecline={() => watchActions.decline(id)}
			/>
		);
	}
	const words = watchCallWords(segment, who.name);
	const at = what === "" ? -1 : words.indexOf(what);
	return (
		<Line
			icon={state === "declined" || state === "removed" || watch?.state === "done" ? EyeOffIcon : EyeIcon}
			tone={state === "refused" ? "danger" : "quiet"}
		>
			{at < 0 ? (
				words
			) : (
				<>
					{words.slice(0, at)}
					{at === 0 ? inline : <span className="ml-1">{inline}</span>}
					{words.slice(at + what.length)}
				</>
			)}
		</Line>
	);
}

const clock = (at: number) => new Date(at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** Where a segment sits: the owner's side, the agent's, or across the feed. */
const sideOf = (segment: Segment): "owner" | "agent" | "line" => {
	if (segment.kind === "owner" || segment.kind === "owner-message") return "owner";
	if ((segment.kind === "question" || segment.kind === "approval") && segment.open === undefined) return "line";
	if (
		segment.kind === "companion" ||
		segment.kind === "question" ||
		segment.kind === "approval" ||
		segment.kind === "browsed" ||
		segment.kind === "connect" ||
		segment.kind === "harness" ||
		segment.kind === "avatar"
	)
		return "agent";
	if (segment.kind === "artifact") return segment.by === "owner" ? "owner" : "agent";
	if (segment.kind === "routine" || segment.kind === "change") return segment.state === "pending" ? "agent" : "line";
	return "line";
};

/** The transcript entry a segment stands for, from its key ("41", "41:ask", "answer:41"). */
const entryOf = (key: string): number | undefined => {
	const found = /\d+/.exec(key)?.[0];
	return found === undefined ? undefined : Number(found);
};

/** How an entry looks while it is the one the chat was opened at (`OpenAt` marks it `data-found`). */
const FOUND = "scroll-my-24 rounded-tile transition-[background-color] duration-700 data-[found]:bg-paper-3";

/**
 * Whether the chat opened at an entry a run folds away: one of its earlier failures, or an entry that draws nothing
 * between what comes before the run and the last of them, whose nearest drawn entry is folded.
 */
export function reaches(at: number | undefined, before: number | undefined, earlier: readonly (number | undefined)[]) {
	const last = Math.max(...earlier.filter((entry): entry is number => entry !== undefined));
	return at !== undefined && at <= last && at > (before ?? Number.NEGATIVE_INFINITY);
}

const atOf = (segment: Segment): number | undefined => ("at" in segment ? segment.at : undefined);

export function FeedView({
	chat,
	who,
	agent,
	segments,
	unreadAfter,
	compact,
	onOpenArtifact,
	onTryAgain,
	onRoutine,
	onActivity,
	onWorkingLine,
	runLines = false,
	outgoing = [],
	onRetry,
	at: openedAt,
	signIn,
}: {
	chat: number;
	/** The agent whose chat it is. */
	who: Who;
	/** Its id: what a connect card it sent connects for. */
	agent?: string | undefined;
	segments: readonly Segment[];
	/** The key of the last segment the owner read: the unread divider follows it. */
	unreadAfter?: string | undefined;
	/** The phone: the face alone beside a run. */
	compact: boolean;
	onOpenArtifact?: (id: string, n?: number) => void;
	/** Ask again after the newest reply failed: offered on that failure alone, once nothing came after it. */
	onTryAgain?: (() => void) | undefined;
	/** A routine's event or trouble line was tapped: open the agent's routines. */
	onRoutine?: ((name: string) => void) | undefined;
	onActivity?: ((entry: number) => void) | undefined;
	/** The working line was tapped: open the work's activity, and hand focus back to the line after. */
	onWorkingLine?: ((line: HTMLElement) => void) | undefined;
	/** A routine's line opens its run's own conversation beneath it: in an agent's chat, never inside a run. */
	runLines?: boolean;
	outgoing?: readonly { id: string; text: string; files: readonly File[]; state: "sending" | "failed" }[];
	onRetry?: (pending: { id: string; text: string; files: readonly File[]; state: "sending" | "failed" }) => void;
	/** The entry the chat was opened at (a search result, a link): a run that folds it away opens. */
	at?: number | undefined;
	/**
	 * The provider the chat thinks with, while the daemon calls its sign-in expired: a reply that failed in that same
	 * outage says so as the chat's foot does, the newest with Sign in again in place of Try again. One that failed in
	 * another outage, or at another provider, reads as any failure.
	 */
	signIn?: SignIn | undefined;
}) {
	const nodes: ReactNode[] = [];
	const shell = useShell();
	const messageAuthor = (id: string) => {
		const accepted = shell.agents.find((view) => view.accepted?.agent?.id === id)?.accepted?.agent;
		const lead = id === shell.companion?.id ? shell.companion : undefined;
		if (accepted !== undefined) return { id, name: lead?.name ?? accepted.name, face: accepted.face };
		return { id, name: lead?.name ?? id, face: lead?.face ?? defaultAvatarFace() };
	};
	const failed = tryAgainAfter(segments);
	let run: { side: "owner" | "agent"; items: ReactNode[]; at?: number | undefined; key: string } | undefined;
	let lastDay: string | undefined;
	// the working segment: the line at the foot says what the agent does, for as long as it works
	let working: string | undefined;
	const flush = () => {
		if (run === undefined) return;
		nodes.push(
			<Run key={run.key} {...(run.side === "agent" ? { who, compact } : {})} time={time(run.at)}>
				{run.items}
			</Run>,
		);
		run = undefined;
	};
	// what counts as unread: the agent's segments, and a routine's or a watch's trouble, which reached the owner as a
	// reply does
	const counts = (segment: Segment) =>
		sideOf(segment) === "agent" ||
		(segment.kind === "notice" && (segment.routine !== undefined || segment.watch !== undefined));
	const unread = segments.filter(counts);
	// the divider stands before the first of the agent's segments after the last one read: the owner's own words are
	// never unread
	const lastRead = unreadAfter === undefined ? -1 : segments.findIndex((segment) => segment.key === unreadAfter);
	const firstUnread = lastRead < 0 ? -1 : segments.findIndex((segment, index) => index > lastRead && counts(segment));
	// failures one after another fold into one, the newest shown (lib/failure-runs.ts): each member names its run
	const roles = segmentRoles(segments);
	const folds = new Map<string, Extract<Folded<Segment>, { kind: "run" }>>();
	for (const one of failureRuns(segments, (i) => roles[i] ?? "other"))
		if (one.kind === "run") for (const member of [...one.earlier, ...one.latest]) folds.set(member.key, one);
	/** A line's own node: a failure says so, the newest with its Try again; anything else as it draws. */
	const lineOf = (segment: Segment): ReactNode => {
		const entry = entryOf(segment.key);
		const inspect = entry === undefined || onActivity === undefined ? undefined : () => onActivity(entry);
		const words =
			segment.kind === "notice" && segment.key.endsWith(":unanswered") ? `${who.name} didn't answer` : undefined;
		if (
			segment.kind === "notice" &&
			signIn !== undefined &&
			segment.signIn?.provider === signIn.outage.provider &&
			segment.signIn.since === signIn.outage.since
		)
			return (
				<Line
					key={segment.key}
					icon={CircleAlertIcon}
					tone="danger"
					action={segment.key === failed ? { label: "Sign in again", onClick: signIn.onSignIn } : undefined}
				>
					{cantAnswer(who.name, signIn.provider)}
				</Line>
			);
		if (segment.key === failed && onTryAgain !== undefined && segment.kind === "notice")
			return (
				<Line
					key={segment.key}
					icon={CircleAlertIcon}
					tone="danger"
					action={{ label: "Try again", onClick: onTryAgain }}
				>
					{words ?? segment.text}
				</Line>
			);
		if (words !== undefined)
			return (
				<Line key={segment.key} icon={CircleAlertIcon} tone="danger">
					{words}
				</Line>
			);
		return partOf(chat, who, segment, onOpenArtifact, agent, onRoutine, inspect, messageAuthor, runLines);
	};
	segments.forEach((segment, index) => {
		if (segment.kind === "working") {
			working = segment.text;
			return;
		}
		const fold = folds.get(segment.key);
		// a run is drawn once, where it starts
		if (fold !== undefined && fold.first !== segment) return;
		const at = atOf(segment);
		if (at !== undefined && day(at) !== lastDay) {
			flush();
			lastDay = day(at);
			nodes.push(<DaySeparator key={`day-${segment.key}`}>{dayLabel(at)}</DaySeparator>);
		}
		const members = fold === undefined ? 1 : fold.earlier.length + fold.latest.length;
		if (firstUnread >= 0 && firstUnread >= index && firstUnread < index + members) {
			const after = segments.slice(index).filter((each) => unread.includes(each)).length;
			if (after > 0) {
				flush();
				nodes.push(<UnreadDivider key="unread" count={after} />);
			}
		}
		if (fold !== undefined) {
			flush();
			const member = (each: Segment) => (
				<div key={each.key} data-entry={entryOf(each.key)} className={FOUND}>
					{lineOf(each)}
				</div>
			);
			nodes.push(
				<FailureRun
					key={`failures:${segment.key}`}
					count={fold.count}
					earlier={fold.earlier.map(member)}
					reach={reaches(
						openedAt,
						entryOf(segments[index - 1]?.key ?? ""),
						fold.earlier.map((each) => entryOf(each.key)),
					)}
				>
					{fold.latest.map(member)}
				</FailureRun>,
			);
			return;
		}
		const side = sideOf(segment);
		const again = segment.key === failed && onTryAgain !== undefined;
		const entry = entryOf(segment.key);
		const inspect = entry === undefined || onActivity === undefined ? undefined : () => onActivity(entry);
		const part =
			again && segment.kind === "companion"
				? // not delivered: the message as it was, then the way on
					partOf(
						chat,
						who,
						{ ...segment, undelivered: false },
						onOpenArtifact,
						agent,
						onRoutine,
						inspect,
						messageAuthor,
						runLines,
					)
				: lineOf(segment);
		if (again && segment.kind === "companion") {
			flush();
			if (part !== null) {
				run = { side: "agent", items: [part], key: segment.key, at };
				flush();
			}
			nodes.push(
				<div key={`${segment.key}:again`}>
					<Line icon={CircleAlertIcon} tone="danger" action={{ label: "Try again", onClick: onTryAgain }}>
						{`${who.name}'s message didn't reach you`}
					</Line>
				</div>,
			);
			return;
		}
		if (part === null) return;
		if (side === "line") {
			flush();
			nodes.push(
				<div
					key={segment.key}
					data-entry={entryOf(segment.key)}
					// a folded row sits close: a stretch of them reads as one log, a little apart from the words around it
					className="has-[[data-done]]:-my-1.5"
				>
					{part}
				</div>,
			);
			return;
		}
		// an open ask is keyed by its wait and stands in a run of its own: history arriving never remounts its card
		const { key, alone } = itemKeyOf(segment);
		if (alone) flush();
		if (run === undefined || run.side !== side) {
			flush();
			run = { side, items: [], key };
		}
		// an open ask's card is where its float takes the owner: it takes focus itself, never one of its answers
		const asks = openAskWords(segment);
		run.items.push(
			<div
				key={key}
				data-entry={entryOf(segment.key)}
				{...(asks === undefined
					? {}
					: { "data-open-ask": "", role: "group", tabIndex: -1, "aria-label": `${who.name} asks: ${asks}` })}
				className={cn(
					"flex max-w-full scroll-my-24 flex-col gap-1 rounded-tile outline-none transition-[background-color] duration-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-[found]:bg-paper-3",
					side === "owner" ? "items-end" : "items-start",
				)}
			>
				{part}
			</div>,
		);
		run.at = at ?? run.at;
		if (alone) flush();
	});
	flush();
	// a change to its own file waits for the owner however the box came to hold it (another chat, a group, a stale
	// copy): its card follows the change, so the chat carries it when no line here does
	const own = agent === undefined ? undefined : shell.agents.find((view) => view.name === agent);
	if (
		own?.change !== undefined &&
		!segments.some(
			(segment) =>
				segment.kind === "change" &&
				segment.folder === "agents" &&
				segment.name === own.name &&
				segment.state === "pending",
		)
	)
		nodes.push(
			<div key={`own-change:${own.name}`}>
				<ChangeLine
					chat={chat}
					who={who}
					segment={{
						kind: "change",
						key: `own-change:${own.name}`,
						state: "pending",
						folder: "agents",
						name: own.name,
						path: `agents/${own.name}.md`,
						subject: { agent: own },
					}}
				/>
			</div>,
		);
	for (const pending of outgoing) {
		nodes.push(
			<Run key={`outgoing:${pending.id}`}>
				<div className="flex flex-col items-end gap-1">
					{pending.text.trim() === "" ? null : (
						<Bubble mine>
							<OwnerWords text={pending.text} />
						</Bubble>
					)}
					{pending.files.map((file) => (
						<span
							key={`${file.name}-${file.size}`}
							className="rounded-tile border border-line-soft bg-paper px-3 py-1.5 text-meta text-ink-2"
						>
							{file.name}
						</span>
					))}
					<span className="flex h-6 items-center gap-1 px-1 text-ink-2">
						{pending.state === "failed" && (
							<button
								type="button"
								aria-label="Retry sending"
								title="Retry sending"
								onClick={() => onRetry?.(pending)}
								className="flex size-6 items-center justify-center rounded-full text-danger hover:bg-paper-3 focus-visible:outline"
							>
								<RotateCwIcon className="size-3.5" />
							</button>
						)}
					</span>
				</div>
			</Run>,
		);
	}
	if (working !== undefined)
		nodes.push(
			<WorkingLine key="working" who={[who]} text={working} thinking={working === THINKING} onOpen={onWorkingLine} />,
		);
	return <>{nodes}</>;
}

function partOf(
	chat: number,
	who: Who,
	segment: Segment,
	onOpenArtifact?: (id: string, n?: number) => void,
	agent?: string,
	onRoutine?: (name: string) => void,
	onActivity?: () => void,
	messageAuthor?: (id: string) => Who & { readonly id: string },
	runLines = false,
): ReactNode {
	const routine = "routine" in segment && typeof segment.routine === "string" ? segment.routine : undefined;
	const openRoutine = routine === undefined || onRoutine === undefined ? undefined : () => onRoutine(routine);
	const objectAgent = agent === undefined ? undefined : { id: agent, name: who.name };
	switch (segment.kind) {
		case "owner":
			return (
				<>
					{segment.text.trim() === "" ? null : (
						<Bubble mine copy={segment.text}>
							{segment.queued ? (
								<OwnerWords text={segment.text} />
							) : (
								<OwnerWords chat={chat} text={segment.text} agent={objectAgent} />
							)}
						</Bubble>
					)}
					{segment.files.map((file) => (
						<FilePart key={`${file.name}-${"sha" in file ? file.sha : ""}`} chat={chat} file={file} />
					))}
				</>
			);
		case "owner-message":
			return (
				<>
					{segment.text.trim() === "" ? null : (
						<Bubble mine reaction={segment.reaction} copy={segment.text}>
							<OwnerWords chat={chat} text={segment.text} agent={objectAgent} />
						</Bubble>
					)}
					{segment.files.map((file) => (
						<FilePart key={`${file.name}-${"sha" in file ? file.sha : ""}`} chat={chat} file={file} />
					))}
				</>
			);
		case "companion": {
			const parts = (
				<>
					{segment.files.map((file) => (
						<FilePart key={`${file.name}-${"call" in file ? `${file.call}/${file.n}` : ""}`} chat={chat} file={file} />
					))}
					{segment.undelivered ? (
						<span className="px-1 text-meta text-danger">Not delivered</span>
					) : (
						<MessageObjects chat={chat} objects={segment.objects} agent={objectAgent} />
					)}
				</>
			);
			if (segment.text.trim() === "")
				return onActivity === undefined ? (
					parts
				) : (
					<MessageActions onActivity={onActivity}>
						<div className="flex min-w-0 flex-col gap-1">{parts}</div>
					</MessageActions>
				);
			return (
				<>
					<Bubble copy={segment.text} onActivity={onActivity}>
						<MessageText chat={chat} text={segment.text} agent={objectAgent} shown={segment.objects} />
					</Bubble>
					{parts}
				</>
			);
		}
		case "question": {
			const { ask } = segment;
			const open = segment.open;
			const card = (
				<QuestionCard
					question={ask.question}
					choices={ask.options ?? []}
					state={open !== undefined ? { kind: "open" } : questionState(segment.ended)}
					{...(open === undefined
						? {}
						: {
								onChoose: (choice: string) =>
									void attempt("send your answer", () => answerWait(open.wait, choice, "question")),
								onDismiss: () => void attempt("dismiss the question", () => dismissQuestion(open.wait)),
							})}
				/>
			);
			if (open !== undefined) {
				sawOpen(segment.key);
				return card;
			}
			const done = questionRow(ask.question, segment.ended);
			const row = (
				<Done
					kind={done.kind}
					action={done.action}
					reference={done.title === undefined ? { where: done.where } : { where: done.where, title: done.title }}
					card={card}
				/>
			);
			return (
				<Settling settled fresh={wasOpen(segment.key)} onFold={() => sawFold(segment.key)} card={card} row={row} />
			);
		}
		case "approval": {
			const open = segment.open;
			const card = (
				<DraftApproval
					chat={chat}
					agent={{ id: agent, name: who.name }}
					ask={segment.ask}
					label={segment.label}
					wait={open?.wait}
					drafted={segment.drafted}
					state={open !== undefined ? { kind: "open" } : approvalState(segment.ended)}
				/>
			);
			if (open !== undefined) {
				sawOpen(segment.key);
				return card;
			}
			const { ask, label, ended } = segment;
			const done = approvalRow(ask.verb, label, ended);
			const on = ask.on;
			return (
				<Settling
					settled
					fresh={wasOpen(segment.key)}
					onFold={() => sawFold(segment.key)}
					card={card}
					row={
						<Done
							kind={done.kind}
							action={done.action}
							note={done.note}
							reference={on === undefined ? undefined : { node: <AskRef chat={chat} on={on} agent={agent} /> }}
							card={card}
						/>
					}
				/>
			);
		}
		case "skill":
			return <SkillFeedItem name={segment.name} href={`#/skills/${segment.name}`} />;
		case "notice": {
			const watch = segment.watch;
			return (
				<Line
					icon={segment.routine === undefined ? CircleAlertIcon : CalendarXIcon}
					tone="danger"
					time={time(segment.at)}
					onClick={watch === undefined || onRoutine === undefined ? openRoutine : () => onRoutine(watch)}
				>
					{segment.text}
				</Line>
			);
		}
		case "effect":
			return <Done kind="permission" action={segment.label} />;
		case "proposal":
			return <ProposalFeedCard segment={segment} />;
		case "agentMessage":
			return messageAuthor === undefined || agent === undefined ? null : (
				<AgentMessage
					other={messageAuthor(segment.from)}
					direction="in"
					href={exchangeLine(agent, segment).href}
					time={time(segment.at)}
				/>
			);
		case "messaged":
			return messageAuthor === undefined || agent === undefined ? null : (
				<AgentMessage
					other={messageAuthor(segment.to)}
					direction="out"
					href={exchangeLine(agent, segment).href}
					time={time(segment.at)}
				/>
			);
		case "wake":
			// a line in a run's own conversation opens nothing further: a run holds no runs
			return runLines ? (
				<RunLine
					chat={chat}
					entry={Number(segment.key)}
					words={segment.text}
					name={segment.title}
					onRoutine={openRoutine}
					time={time(segment.at)}
					who={who}
					agent={agent}
				/>
			) : (
				<Line icon={CalendarClockIcon} time={time(segment.at)} onClick={openRoutine}>
					{segment.text}
				</Line>
			);
		case "ended":
			// a routine that did its job: a plain line, never an error; it opens the routine, whose Resume brings it back
			return (
				<Line icon={CalendarCheckIcon} time={time(segment.at)} onClick={openRoutine}>
					{segment.text}
				</Line>
			);
		case "watch":
			// a feed item like any other: the object, then what changed on it; the object is a link, never a card
			return (
				<WatchLine
					name={segment.object.name}
					text={segment.text}
					ended={segment.ended !== undefined}
					time={time(segment.at)}
					onClick={onRoutine === undefined ? undefined : () => onRoutine(segment.watch)}
					object={
						<FollowedObject
							chat={chat}
							agent={objectAgent}
							reference={segment.object.ref}
							fallback={segment.object.name}
						/>
					}
				/>
			);
		case "watchCall":
			return <WatchCallLine chat={chat} who={who} agent={objectAgent} segment={segment} />;
		case "change":
			return <ChangeLine chat={chat} who={who} agent={objectAgent} segment={segment} />;
		case "browser":
			return <LiveView chat={chat} who={who} />;
		case "memory":
			return segment.fact === undefined ? null : (
				<Line icon={BrainIcon}>
					{segment.act === "remember" ? "Remembered" : "Forgot"}: {segment.fact.text}
				</Line>
			);
		case "routine":
			return <RoutineLine chat={chat} who={who} segment={segment} onRoutine={onRoutine} />;
		case "working":
			return null;
		case "artifact": {
			const id = segment.id;
			return id === undefined ? null : (
				<ArtifactPart
					id={id}
					n={segment.n}
					title={segment.title}
					kind={segment.artifactKind ?? "file"}
					change={segment.change}
					{...(onOpenArtifact === undefined ? {} : { onOpen: () => onOpenArtifact(id, segment.n) })}
				/>
			);
		}
		case "avatar":
			return agent === undefined ? null : <AvatarCandidateMessage agent={agent} definition={segment.definition} />;
		case "harness":
			return "call" in segment ? (
				<HarnessSessionPart chat={chat} call={segment.call} />
			) : (
				<HarnessSessionPart task={segment.task} />
			);
		case "connect":
			return agent === undefined ? null : (
				<ConnectFlowCard connection={segment.connection} agent={{ id: agent, name: who.name }} />
			);
		case "browsed":
			return <Browsed pages={segment.pages} />;
		case "refusal":
			return (
				<Line icon={CircleAlertIcon} tone="danger">
					{segment.why}
				</Line>
			);
		case "band":
			// done by the agent's own call: a row that links to what it made, never a card to answer
			return segment.state === "done" && segment.receipt !== undefined ? (
				<BandChangeRow receipt={segment.receipt} time={time(segment.at)} />
			) : (
				<Line
					icon={segment.tool === "create_group" ? UsersIcon : UserRoundPlusIcon}
					tone={segment.state === "refused" ? "danger" : "quiet"}
				>
					{bandWords(segment)}
				</Line>
			);
		case "skillChange":
			return (
				<Line icon={BookOpenIcon} time={time(segment.at)}>
					<a href={`#/skills/${segment.name}`} className="text-ink-2 no-underline hover:underline">
						{skillChangeWords(segment)}
					</a>
				</Line>
			);
		default:
			return null;
	}
}
