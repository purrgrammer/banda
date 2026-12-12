/**
 * The app (DESIGN.md "The app"): the band at the left, a chat in the middle, its panel at the right (a sheet on the
 * phone, where the band is the first screen and a chat opens over it, and in the chat's place in a window too narrow
 * for all three). Settings and Connections are plain pages.
 * `#/` opens the chat last shown on this device, else the first agent's. The tab's title counts asks, then unread.
 */

import { PlugIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { FactView } from "../../../src/server/api.ts";
import { centreBand, pinChat, useBand } from "../areas/band.ts";
import { useGreeting } from "../areas/greeting.ts";
import { archiveGroup, setGroupLimits } from "../areas/groups.ts";
import { movedAway } from "../areas/routines.ts";
import { changeModels, useTiers } from "../areas/tiers.ts";
import { Band, BandNotice, OlderBanda } from "../chat/Band.tsx";
import { Catalogue } from "../chat/Catalogue.tsx";
import { AgainRefused, againOf, EarlierServers, tileEnds } from "../chat/EarlierServers.tsx";
import { Face, FaceStack } from "../chat/Face.tsx";
import { ChatLoading } from "../chat/Loading.tsx";
import { MemorySettings, type NewFactSpec } from "../chat/MemorySettings.tsx";
import { AgentPanel, firstTab, Library, Panel, Routines, Watching, Work, workSections } from "../chat/Panel.tsx";
import { AppSettings, Archive, Personality, SettingsPage } from "../chat/Settings.tsx";
import { SkillCatalogue } from "../chat/Skill.tsx";
import {
	actOnFact,
	chooseSearch,
	forgetEarlier,
	prepareBrowser,
	readMemory,
	runsOnDevice,
	setPaused,
	signOutSite,
	startComputer,
} from "../lib/api.ts";
import { attempt } from "../lib/attempt.ts";
import { appBuild } from "../lib/build.ts";
import { agentMainOf } from "../lib/chats.ts";
import { desktop } from "../lib/desktop.ts";
import { libraryOf } from "../lib/library.ts";
import { useMidnight } from "../lib/midnight.ts";
import { type ArchivedAgent, archivedAgents, chatAgents } from "../lib/navigation.ts";
import { setFinish, setTheme, useFinish, useTheme } from "../lib/prefs.ts";
import { chatAgentOf, showAgents, showCapabilities, showControl, showMemory, useShell } from "../lib/shell.ts";
import { AccessTab, reachesSomething } from "./Access.tsx";
import { AgentChat } from "./AgentChat.tsx";
import { AgentPersonality, createPersonalityDrafts } from "./AgentPersonality.tsx";
import { AgentPublication } from "./AgentPublication.tsx";
import { ArtifactPage, kindWords } from "./ArtifactPage.tsx";
import { BringOnboarding, BringSettings, useBring } from "./Bring.tsx";
import { attentionOf, bandRows, titleOf, whoOf } from "./band.ts";
import { ChatThinking } from "./ChatThinking.tsx";
import { ConnectFlow, freshAccounts } from "./ConnectFlow.tsx";
import { ConnectionPage } from "./ConnectionPage.tsx";
import { ExchangePage } from "./Exchange.tsx";
import { saveEdit, setAgentState } from "./edits.ts";
import { firstRunStep } from "./first-run.ts";
import { GroupChat } from "./GroupChat.tsx";
import { AddHarnessButton, HarnessConnectionTile } from "./HarnessConnections.tsx";
import { BrowserDialog } from "./LiveBrowser.tsx";
import { McpSetup } from "./McpSetup.tsx";
import { NewSheet } from "./NewSheet.tsx";
import { useAskNotifications, useNotify, useSignInNotifications } from "./notify.ts";
import { FollowedObject } from "./Objects.tsx";
import { Onboarding } from "./Onboarding.tsx";
import { ownerEdits } from "./owner-edits.ts";
import { EditRoutine, pauseRoutine, RoutineHistory, routineRows, runRoutineNow } from "./routines.tsx";
import { SearchDialog } from "./SearchDialog.tsx";
import { SettingsBackups } from "./SettingsBackups.tsx";
import { SettingsCustomProviders } from "./SettingsCustomProviders.tsx";
import { SettingsDevices } from "./SettingsDevices.tsx";
import { SettingsProviders } from "./SettingsProviders.tsx";
import { SettingsUsage } from "./SettingsUsage.tsx";
import { ShortcutsDialog, typing as typingIn } from "./Shortcuts.tsx";
import { SkillsPage, useSkills, waitsOnOwner } from "./Skills.tsx";
import { routineTitle } from "./titles.ts";
import { WatchDetail, watchActions, watchRows } from "./watches.tsx";
import { hrefOf, lastOf, parse, type Where } from "./where.ts";

const LAST = "banda.last";

function useWhere(): { readonly where: Where; readonly removedConnection: () => void } {
	const [hash, setHash] = useState(location.hash);
	const heading = useRef<{ readonly name: "connections" } | undefined>(undefined);
	useEffect(() => {
		const changed = (event: HashChangeEvent) => {
			const next = event.newURL === "" ? location.hash : new URL(event.newURL).hash;
			if (heading.current !== undefined && next !== hrefOf(heading.current)) heading.current = undefined;
			setHash(location.hash);
		};
		addEventListener("hashchange", changed);
		return () => removeEventListener("hashchange", changed);
	}, []);
	useLayoutEffect(() => {
		const target = heading.current;
		if (target === undefined || hash !== hrefOf(target) || location.hash !== hrefOf(target)) return;
		heading.current = undefined;
		document.querySelector<HTMLElement>("h1[data-page-title]")?.focus();
	}, [hash]);
	return {
		where: parse(hash),
		removedConnection: () => {
			heading.current = { name: "connections" };
			go(heading.current);
		},
	};
}

const go = (where: Where) => {
	location.hash = hrefOf(where);
};

const openRow = (row: { to: Where }) => go(row.to);

/** Settings, where a provider's sign-in that expired is said and signed in to again. */
const openSettings = () => go({ name: "settings" });

function useMedia(query: string): boolean {
	const [matches, setMatches] = useState(() => matchMedia(query).matches);
	useEffect(() => {
		const list = matchMedia(query);
		const changed = () => setMatches(list.matches);
		list.addEventListener("change", changed);
		return () => list.removeEventListener("change", changed);
	}, [query]);
	return matches;
}

const usePhone = () => useMedia("(max-width: 767px)");

/**
 * Whether a chat's panel opens beside it: only while the window holds the band (--sidebar-width, 18rem), the panel
 * (--panel-width, 20rem) and the chat at its narrowest, 24rem: the phone's width, the narrowest the composer and a
 * bubble are made for. Narrower, the panel takes the chat's place, as on the phone.
 */
const usePanelBeside = () => useMedia("(min-width: 62rem)");

export function Shell() {
	const tiers = useTiers();
	const greeting = useGreeting();
	const [brought, setBrought] = useBring();
	// first run until the band can think and the lead has answered the owner once (`first-run.ts`): a provider the
	// owner picked, never a stale ANTHROPIC_API_KEY they never saw, and the greeting answered or gone in without
	const step = firstRunStep(tiers, greeting);
	// not said yet: the chat's loading shapes, as a chat shows while its page comes
	if (step === "unknown")
		return (
			<div className="flex h-svh justify-center bg-paper px-4 pt-4">
				<div className="w-full max-w-[44rem]">
					<ChatLoading />
				</div>
			</div>
		);
	if (step === "providers")
		return (
			<div className="h-svh bg-paper">
				<Onboarding />
			</div>
		);
	// right after the provider, once, in the desktop app: what the other harnesses on this computer have
	if (brought === undefined) return <div className="h-svh bg-paper" />;
	if (!brought.view.chosen)
		return (
			<div className="h-svh bg-paper">
				<BringOnboarding
					view={brought.view}
					harnesses={brought.harnesses}
					onChosen={(next) => setBrought({ view: next })}
				/>
			</div>
		);
	return <Main />;
}

function Main() {
	const shell = useShell();
	const { list: skillViews } = useSkills();
	const skillSummaries = skillViews.flatMap(({ accepted }) =>
		accepted === undefined ? [] : [{ name: accepted.name, description: accepted.description }],
	);
	const tiers = useTiers();
	const theme = useTheme();
	const finish = useFinish();
	// Debounce typing, but submit identity picks at once. Each agent's saves use the newest accepted file.
	const latest = useRef(shell);
	latest.current = shell;
	const [personalityDrafts] = useState(() => createPersonalityDrafts(() => latest.current.companion?.id));
	const [edit] = useState(() =>
		ownerEdits((agent, change) =>
			attempt("save the agent's changes", async () => {
				await saveEdit(agent, change, latest.current.agents, latest.current.companion, (updated) => {
					latest.current = { ...latest.current, agents: updated };
					showAgents(updated);
				});
			}),
		),
	);
	/** The agents whose panel opened on Access this session: connecting there does not move it to About. */
	const onAccess = useRef(new Set<string>());
	// the entry a routine's run opened the chat at: when the feed draws nothing there, the owner is told
	const runLine = useRef<number | undefined>(undefined);
	/** Back from a page: to the chat shown last on this device, else home. */
	const back = () => {
		let stored: string | null = null;
		try {
			stored = localStorage.getItem(LAST);
		} catch {}
		go(lastOf(stored) ?? { name: "home" });
	};
	const { where, removedConnection } = useWhere();
	const phone = usePhone();
	const beside = usePanelBeside();
	const { pinned, centred } = useBand();
	// closed by default, so the screen is the conversation; it opens for what needs room (a routine, the face tapped)
	const [panel, setPanel] = useState(false);
	const [sheet, setSheet] = useState(false);
	const [searching, setSearching] = useState(false);
	const [shortcuts, setShortcuts] = useState(false);
	const [making, setMaking] = useState(false);
	// the routine open in the panel (its detail; its editor when `edit`, a new one when none), the run whose line the
	// owner last opened from it, and a routine's line asking for the agent's routines
	const [editing, setEditing] = useState<{
		agent: string;
		routine?: string;
		watch?: string;
		edit?: true;
		run?: number;
	}>();
	const [focus, setFocus] = useState<{ agent: string; n: number }>();
	// when the daemon last pushed the routines or the watches, or the day turned: their next runs and looks are read
	// then, so they never tick on their own
	const day = useMidnight();
	// biome-ignore lint/correctness/useExhaustiveDependencies: a push, or the day turning, is what moves it
	const pushedAt = useMemo(() => Date.now(), [shell.control, shell.watches, day]);
	const companion = shell.companion;
	const agents = useMemo(() => chatAgents(shell.agents, companion), [shell.agents, companion]);
	// archived agents leave the band, but a group's history and Settings still name them
	const archived = useMemo(() => archivedAgents(shell.agents, companion), [shell.agents, companion]);
	/** Who runs chat `chat`; nobody named before the daemon said who the companion is. */
	const whoRuns = (chat: number) => whoOf(agents, chatAgentOf(shell, chat) ?? "");
	// who wrote a fact, for the owner alone: the agent's context never carries it (DESIGN.md "Memory")
	const originOf = (fact: FactView) => {
		const from = fact.from;
		if (from === undefined || "owner" in from) return undefined;
		const wrote =
			shell.rows.find((row) => row.chat === from.chat)?.agent ?? (fact.scope === "agent" ? fact.agent : undefined);
		const name = wrote === undefined ? "an agent" : whoOf([...agents, ...archived], wrote).name;
		return from.routine === undefined ? `Saved by ${name}` : `Saved by ${name}'s routine`;
	};
	const factActions = {
		onRetry: async () => {
			showMemory(await readMemory());
		},
		onAdd: async (fact: NewFactSpec) => {
			showMemory(await actOnFact({ action: "add", ...fact }));
		},
		onEdit: async (id: string, text: string, was: string) => {
			showMemory(await actOnFact({ action: "edit", id, text, was }));
		},
		onForget: async (id: string) => {
			showMemory(await actOnFact({ action: "delete", id }));
		},
	};
	const restore = (id: string) => setAgentState(id, "active", shell.agents).then(showAgents);
	// what agents changed that waits for the owner: a routine one wrote, its own file
	const waiting = useMemo(() => {
		const words = (name: string, description?: string) => routineTitle(name, description);
		return [
			...(shell.control?.routines ?? []).flatMap((routine, _, all) =>
				// a routine whose file moved is asked once, as the moved file
				routine.change === undefined || movedAway(all, routine)
					? []
					: [
							{
								agent: routine.agent,
								words:
									routine.change.kind === "removed"
										? `stop ${words(routine.name, routine.accepted?.routine?.description)}?`
										: routine.moves !== undefined
											? `move ${words(routine.name, routine.change.routine?.description)}?`
											: routine.change.kind === "changed"
												? `change ${words(routine.name, routine.change.routine?.description)}?`
												: `set up ${words(routine.name, routine.change.routine?.description)}?`,
							},
						],
			),
			...shell.agents.flatMap((agent) =>
				agent.change === undefined || agent.change.kind === "removed" || agent.accepted?.agent === undefined
					? []
					: [{ agent: agent.accepted.agent.id, words: "a change to its own file?" }],
			),
		];
	}, [shell.control?.routines, shell.agents]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the day turning re-reads the rows' day words
	const rows = useMemo(
		() =>
			bandRows(
				agents,
				shell.rows,
				shell.groups ?? [],
				shell.control?.paused !== undefined,
				Date.now(),
				waiting,
				archived,
				shell.harnesses?.sessions,
			),
		[agents, shell.rows, shell.groups, shell.control?.paused, waiting, archived, shell.harnesses?.sessions, day],
	);

	// `#/` opens the last chat shown here, else the first agent's
	useEffect(() => {
		if (where.name !== "home") {
			if (where.name === "agent" || where.name === "group") {
				try {
					localStorage.setItem(
						LAST,
						hrefOf(where.name === "agent" ? { name: "agent", id: where.id } : { name: "group", room: where.room }),
					);
				} catch {}
			}
			return;
		}
		if (phone || !shell.loaded) return;
		// `where` is the render's; the address may have moved on since (a link followed, a hash set before its
		// hashchange arrived). Only home goes to the last chat: never overwrite where the owner already went.
		if (parse(location.hash).name !== "home") return;
		let stored: string | null = null;
		try {
			stored = localStorage.getItem(LAST);
		} catch {}
		// only a chat this home has: the last one may be another home's, or gone since
		const last = lastOf(stored);
		const known =
			last?.name === "agent"
				? agents.some((each) => each.id === last.id)
				: last?.name === "group" &&
					(shell.groups ?? []).some((group) => group.room === last.room && group.archived === undefined);
		const first = agents[0];
		if (last !== undefined && known) location.replace(hrefOf(last));
		else if (first !== undefined) location.replace(hrefOf({ name: "agent", id: first.id }));
	}, [where, phone, agents, shell.loaded, shell.groups]);

	useEffect(() => {
		document.title = titleOf(rows);
		// the desktop app's tray carries a dot for the same counts
		desktop?.attention(attentionOf(rows));
	}, [rows]);
	const [notify, setNotify] = useNotify();
	useAskNotifications(rows, notify === "on", openRow);
	useSignInNotifications(shell.rows, notify === "on", openSettings);

	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
				event.preventDefault();
				setSearching(true);
			}
			if ((event.metaKey || event.ctrlKey) && /^[1-9]$/.test(event.key)) {
				const row = rows[Number(event.key) - 1];
				if (row !== undefined) {
					event.preventDefault();
					go(row.to);
				}
			}
			// Alt+↑ and Alt+↓: the chat above or below the open one in the band
			if (event.altKey && !event.metaKey && !event.ctrlKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
				const open = where.name === "agent" ? `a:${where.id}` : where.name === "group" ? `g:${where.room}` : undefined;
				const at = rows.findIndex((row) => row.id === open);
				const next = rows[at < 0 ? 0 : at + (event.key === "ArrowUp" ? -1 : 1)];
				if (next !== undefined) {
					event.preventDefault();
					go(next.to);
				}
			}
			// "?": the shortcuts, unless it is typed into something
			if (event.key === "?" && !event.metaKey && !event.ctrlKey && !typingIn(event.target)) {
				event.preventDefault();
				setShortcuts(true);
			}
			// Esc closes the panel, unless a dialog, a menu or a field took it first
			const typing = event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]");
			if (
				event.key === "Escape" &&
				!phone &&
				!event.defaultPrevented &&
				typing === null &&
				document.querySelector('[role="dialog"], [role="menu"]') === null
			)
				setPanel(false);
		};
		addEventListener("keydown", key);
		return () => removeEventListener("keydown", key);
	}, [rows, phone, where]);

	const selected = where.name === "agent" ? `a:${where.id}` : where.name === "group" ? `g:${where.room}` : undefined;
	const showBand = !phone || where.name === "home";
	const band = (
		<Band
			rows={rows}
			pinned={pinned}
			centred={centred}
			onPin={(id, on) => {
				const to = rows.find((row) => row.id === id)?.to;
				if (to !== undefined) pinChat(to, on);
			}}
			phone={phone}
			selected={selected}
			loading={!shell.loaded}
			{...(phone ? { className: "w-full" } : {})}
			{...(shell.offline
				? { notice: <BandNotice>Can't reach banda on this computer. Trying again…</BandNotice> }
				: shell.older
					? { notice: <OlderBanda /> }
					: {})}
			onSelect={(id) => {
				const row = rows.find((each) => each.id === id);
				if (row !== undefined) go(row.to);
			}}
			onSearch={() => setSearching(true)}
			onNew={() => setMaking(true)}
			onSkills={() => go({ name: "skills" })}
			waiting={{
				skills: skillViews.some(waitsOnOwner),
				// a problem, or an account to sign in to again; a change to a connection's file is answered in the chat
				connections: (shell.capabilities?.connections ?? []).some(
					(view) => view.state === "problem" || (view.accounts ?? []).some((account) => account.stale === true),
				),
				// a provider's sign-in that expired, to sign in to again
				settings: (shell.expiredSignIns ?? []).length > 0,
			}}
			onConnections={() => go({ name: "connections" })}
			onSettings={() => go({ name: "settings" })}
		/>
	);

	const main = (() => {
		if (where.name === "agent" && shell.loaded && !agents.some((each) => each.id === where.id)) {
			const gone = archived.find((each) => each.id === where.id);
			return gone === undefined ? (
				<Gone what="This agent" onHome={() => go({ name: "home" })} />
			) : (
				<Archived who={gone} onRestore={() => restore(gone.id)} onHome={() => go({ name: "home" })} />
			);
		}
		if (where.name === "group" && shell.groups !== undefined && !shell.groups.some((g) => g.room === where.room))
			return <Gone what="This group" onHome={() => go({ name: "home" })} />;
		const archivedGroup =
			where.name === "group" ? shell.groups?.find((g) => g.room === where.room && g.archived !== undefined) : undefined;
		if (archivedGroup !== undefined)
			return (
				<ArchivedGroupPage
					name={archivedGroup.name}
					faces={archivedGroup.members.map((id) => whoOf([...agents, ...archived], id))}
					onRestore={() => archiveGroup(archivedGroup.room, false)}
					onHome={() => go({ name: "home" })}
				/>
			);
		if (where.name === "agent") {
			const agent = agents.find((each) => each.id === where.id);
			const who = whoOf(agents, where.id);
			const row = agentMainOf(shell.rows, where.id);
			const chat = (
				<AgentChat
					key={where.id}
					agent={where.id}
					at={where.at}
					onMissing={(at) => {
						if (runLine.current !== at) return;
						toast.message("That run's line isn't in the chat", {
							description: "Showing what came after it.",
						});
					}}
					who={who}
					row={row}
					phone={phone}
					panelOpen={panel}
					onBack={() => go({ name: "home" })}
					onPanel={() => (phone ? setSheet(true) : setPanel((open) => !open))}
					onSignIn={openSettings}
					onRoutine={(id) => {
						// a routine it keeps opens on its own detail; a watch, or one gone, on the agent's Work list
						const kept = shell.control?.routines.some(
							(each) => each.id === id && each.agent === where.id && each.accepted !== undefined,
						);
						if (kept) setEditing({ agent: where.id, routine: id });
						else {
							setEditing(undefined);
							setFocus((was) => ({ agent: where.id, n: (was?.agent === where.id ? was.n : 0) + 1 }));
						}
						if (phone) setSheet(true);
						else setPanel(true);
					}}
				/>
			);
			if (agent === undefined) return chat;
			// an agent's routines and watches wake in its chat; their times are read when the daemon last pushed them
			const routines = routineRows(shell.control?.routines ?? [], where.id, pushedAt);
			const watches = watchRows(shell.watches ?? [], where.id, pushedAt);
			// a routine's editor and a watch's detail are opened from the Work tab, and closing one goes back to it
			const backToRoutines = () => {
				setEditing(undefined);
				setFocus((was) => ({ agent: where.id, n: (was?.agent === where.id ? was.n : 0) + 1 }));
			};
			const openWatch =
				editing?.watch === undefined ? undefined : shell.watches?.find((each) => each.id === editing.watch);
			// a routine gone since it was opened (deleted, or its removal allowed) leaves the list
			const openRoutine =
				editing?.routine === undefined
					? undefined
					: shell.control?.routines.find((each) => each.id === editing.routine && each.accepted !== undefined);
			const editor =
				editing?.agent !== where.id ? undefined : openWatch !== undefined ? (
					<WatchDetail
						agent={{ id: where.id, name: who.name }}
						chat={row?.chat}
						watch={openWatch}
						now={pushedAt}
						onDone={backToRoutines}
					/>
				) : editing.watch !== undefined ? undefined : editing.routine === undefined ? (
					<EditRoutine agent={where.id} name={who.name} now={pushedAt} onDone={backToRoutines} />
				) : openRoutine === undefined ? undefined : editing.edit === true ? (
					<EditRoutine
						agent={where.id}
						name={who.name}
						routine={openRoutine}
						now={pushedAt}
						// saved, deleted or Back: its detail again, or the list once it is gone
						onDone={() => setEditing({ agent: where.id, routine: openRoutine.id })}
					/>
				) : (
					<RoutineHistory
						key={openRoutine.id}
						routine={openRoutine}
						agent={who.name}
						chat={row?.chat}
						now={pushedAt}
						focusRun={editing.run}
						allPaused={shell.control?.paused !== undefined}
						onBack={backToRoutines}
						onEdit={() => setEditing({ agent: where.id, routine: openRoutine.id, edit: true })}
						onOpenRun={(at, entry) => {
							setEditing({ agent: where.id, routine: openRoutine.id, run: at });
							runLine.current = entry;
							// on the phone the sheet closes so the chat shows; the detail waits beneath for it to open again
							if (phone) setSheet(false);
							else if (!beside) setPanel(false);
							if (where.at !== entry) {
								go({ name: "agent", id: where.id, at: entry });
								return;
							}
							// opened at it already: show it again, or what came after it when it draws nothing
							const exact = document.querySelector(`[data-entry="${entry}"]`);
							const after = [...document.querySelectorAll<HTMLElement>("[data-entry]")].find(
								(each) => Number(each.dataset.entry) >= entry,
							);
							(exact ?? after)?.scrollIntoView({ block: "center", behavior: "smooth" });
							if (exact === null)
								toast.message("That run's line isn't in the chat", { description: "Showing what came after it." });
						}}
					/>
				);
			const agentView = shell.agents.find((each) => each.accepted?.agent?.id === where.id);
			const agentFile = agentView?.accepted;
			// the body of its accepted file, the lead's included: what the model reads is what the owner edits
			const personality = agentFile?.agent?.instructions;
			// what the agent's chats published, one row per artifact at its current version
			const library = libraryOf(
				shell.artifacts ?? [],
				new Set(shell.rows.filter((each) => each.agent === where.id).map((each) => each.chat)),
			);
			const sections = workSections({
				library: library.length,
				routines: routines.length,
				watches: watches.length,
			});
			// what waits for a provider whose sign-in the daemon calls expired offers to sign in again: in Settings, as its
			// menu dot does
			const signIn = () => go({ name: "settings" });
			// the agent's watches, and Follow, which takes a link: in Activity, or under Work's empty line when it is empty
			const watching = (
				<Watching
					agent={who.name}
					watches={watches}
					allPaused={shell.control?.paused !== undefined}
					inline={(key, name) => (
						<FollowedObject chat={row?.chat} agent={{ id: where.id, name: who.name }} reference={key} fallback={name} />
					)}
					onOpen={(id) => setEditing({ agent: where.id, watch: id })}
					onFollow={(link) => watchActions.follow({ agent: where.id, object: link })}
					// biome-ignore lint/plugin/answers: its refusal is still lost here, to be said in place with useAct
					onCheck={(id) => void watchActions.check(id)}
					// biome-ignore lint/plugin/answers: its refusal is still lost here, to be said in place with useAct
					onPause={(id, paused) => void watchActions.pause(id, paused)}
					// biome-ignore lint/plugin/answers: its refusal is still lost here, to be said in place with useAct
					onRemove={(id) => void watchActions.remove(id)}
					onSignIn={signIn}
				/>
			);
			const agentPanel = (
				<Panel name={who.name} phone={phone || !beside} onClose={() => (phone ? setSheet(false) : setPanel(false))}>
					{editor ?? (
						<AgentPanel
							// a routine's line asks for its routines: the panel opens again on them
							key={`${where.id}:${focus?.agent === where.id ? focus.n : 0}`}
							who={who}
							state={row?.state === "running" ? "working" : row?.state === "waiting" ? "waiting" : "idle"}
							// Access while it can reach nothing (until the daemon says what it can, as if it could); once
							// opened on Access, connecting there keeps it there, so the card the owner is on stays
							tab={(() => {
								if (focus?.agent === where.id) return "work";
								const suggested = firstTab({
									work: sections,
									connected: shell.capabilities === undefined || reachesSomething(shell.capabilities, where.id),
								});
								if (suggested === "access") onAccess.current.add(where.id);
								return suggested === "about" && onAccess.current.has(where.id) ? "access" : suggested;
							})()}
							work={
								<Work
									agent={who.name}
									sections={sections}
									onAddRoutine={() => setEditing({ agent: where.id })}
									library={
										<Library rows={library} hrefOf={(id) => hrefOf({ name: "artifact", id })} kindWords={kindWords} />
									}
									activity={
										<>
											<Routines
												agent={who.name}
												routines={routines}
												allPaused={shell.control?.paused !== undefined}
												watching={watches.length > 0}
												// biome-ignore lint/plugin/answers: its refusal is still lost here, to be said in place with useAct
												onAllPaused={(paused) => void setPaused(paused).then(showControl)}
												onAdd={() => setEditing({ agent: where.id })}
												onOpen={(id) => setEditing({ agent: where.id, routine: id })}
												onEdit={(id) => setEditing({ agent: where.id, routine: id, edit: true })}
												onRunNow={(id) => void runRoutineNow(id)}
												onPause={(id, paused) => void pauseRoutine(id, paused)}
												onSignIn={signIn}
											/>
											{watching}
										</>
									}
									follow={watching}
								/>
							}
							access={
								<AccessTab
									agent={{ id: where.id, name: who.name }}
									capabilities={shell.capabilities}
									control={shell.control}
								/>
							}
							memory={
								<MemorySettings
									agent={{ id: where.id, name: who.name }}
									phone={phone}
									memory={shell.memory}
									originOf={originOf}
									{...factActions}
								/>
							}
							onIdentity={(next) =>
								edit(
									where.id,
									{
										...(JSON.stringify(next.face) === JSON.stringify(who.face) ? {} : { face: next.face }),
										...(next.name === who.name ? {} : { name: next.name }),
									},
									true,
								)
							}
							about={
								<>
									{agentView === undefined ? null : (
										<AgentPublication key={`${where.id}-publication`} agent={agentView} onSaved={showAgents} />
									)}
									{agentFile === undefined ? (
										<Personality text={personality} />
									) : (
										<AgentPersonality
											key={where.id}
											agent={where.id}
											file={agentFile}
											text={personality ?? ""}
											drafts={personalityDrafts}
											onSaved={(updated) => {
												latest.current = { ...latest.current, agents: updated };
												showAgents(updated);
											}}
										/>
									)}
									<ChatThinking key={`${where.id}-thinking`} chat={row?.chat} />
									<SkillCatalogue skills={skillSummaries} hrefFor={(name) => `#/skills/${name}`} />
									<a href="#/skills" className="text-ui text-ink-2 underline underline-offset-4">
										Manage shared skills
									</a>
									<Archive
										key={`${where.id}-archive`}
										agent={who.name}
										last={agents.length <= 1}
										onArchive={() =>
											setAgentState(where.id, "archived", shell.agents).then((views) => {
												showAgents(views);
												setSheet(false);
												go({ name: "home" });
											})
										}
									/>
								</>
							}
						/>
					)}
				</Panel>
			);
			if (phone) return sheet ? agentPanel : chat;
			if (!beside) return panel ? agentPanel : chat;
			return (
				<>
					{chat}
					{panel ? agentPanel : null}
				</>
			);
		}
		if (where.name === "group")
			return (
				<GroupChat
					key={where.room}
					room={where.room}
					at={where.at}
					agents={agents}
					archived={archived}
					phone={phone}
					panelBeside={!phone && beside}
					onBack={() => go({ name: "home" })}
					onArchived={() => {
						// it left the band: to a chat that is in it (the band itself on the phone), never through the
						// home's redirect, which may still remember this group until the shell says it is archived
						const first = agents[0];
						go(phone || first === undefined ? { name: "home" } : { name: "agent", id: first.id });
					}}
				/>
			);
		if (where.name === "exchange") {
			const known = [...agents, ...archived];
			return (
				<ExchangePage
					key={`${where.a}/${where.b}`}
					pair={[whoOf(known, where.a), whoOf(known, where.b)]}
					call={where.call}
					phone={phone}
					onBack={back}
					gone={<Gone what="This conversation" onHome={() => go({ name: "home" })} />}
				/>
			);
		}
		if (where.name === "artifact") {
			const agentOf = (chat: number) => shell.rows.find((each) => each.chat === chat)?.agent;
			const sourceOf = (chat: number) => {
				const group = shell.groups?.find((each) => each.room === chat || Object.values(each.executions).includes(chat));
				if (group !== undefined) return { title: group.name, href: hrefOf({ name: "group", room: group.room }) };
				const agent = agentOf(chat);
				return agent === undefined
					? undefined
					: { title: whoOf(agents, agent).name, href: hrefOf({ name: "agent", id: agent }) };
			};
			return (
				<ArtifactPage
					key={where.id}
					id={where.id}
					phone={phone}
					v={where.v}
					nameOf={(chat) => whoRuns(chat).name}
					sourceOf={sourceOf}
					onBack={(chat) => {
						const source = chat === undefined ? undefined : sourceOf(chat);
						if (source === undefined) back();
						else location.hash = source.href;
					}}
					onVersion={(v) =>
						location.replace(hrefOf({ name: "artifact", id: where.id, ...(v === undefined ? {} : { v }) }))
					}
				/>
			);
		}
		if (where.name === "skills" || where.name === "skill")
			return (
				<SkillsPage
					{...(where.name === "skill" ? { name: where.id } : {})}
					phone={phone}
					onBack={() => (where.name === "skill" ? go({ name: "skills" }) : back())}
					onOpen={(id) => go({ name: "skill", id })}
				/>
			);
		if (where.name === "settings")
			return (
				<SettingsPage title="Settings" phone={phone} onBack={back}>
					<AppSettings
						// a sign-in that expired is what lit Settings: it opens where that is said
						{...((shell.expiredSignIns ?? []).length > 0 ? { tab: "model", waiting: "model" } : {})}
						bring={<BringSettings />}
						memory={
							<MemorySettings
								agents={[
									...agents.map(({ id, name, face }) => ({ id, name, face })),
									...archived.map(({ id, name, face }) => ({ id, name, face, archived: true })),
								]}
								phone={phone}
								memory={shell.memory}
								originOf={originOf}
								{...factActions}
							/>
						}
						data={{
							provider: tiers?.provider ?? { id: "", name: "No provider" },
							models: {
								quick: tiers?.models.quick.name ?? "",
								balanced: tiers?.models.balanced.name ?? "",
								deep: tiers?.models.deep.name ?? "",
							},
							connections: (shell.capabilities?.connections ?? [])
								.filter((view) => view.accounts !== undefined || view.agents !== undefined)
								.map((view) => ({
									id: view.name,
									service: view.accepted?.connection?.service ?? view.name,
									...([
										...(shell.capabilities?.search?.options ?? []),
										...(shell.capabilities?.search?.connect ?? []),
									].some((each) => each.id === view.name)
										? { search: true }
										: {}),
									logins: (view.accounts ?? []).map((account) => account.label),
									agents: [
										...new Set([...(view.accounts ?? []).flatMap((account) => account.agents), ...(view.agents ?? [])]),
									].map((agent) => whoOf(agents, agent).name),
									...(view.accounts?.some((account) => account.stale === true) ? { stale: true } : {}),
								})),
							archivedGroups: (shell.groups ?? []).flatMap((group) =>
								group.archived === undefined
									? []
									: [
											{
												room: group.room,
												name: group.name,
												faces: group.members.map((id) => whoOf([...agents, ...archived], id)),
												when: new Date(group.archived).toLocaleDateString([], { day: "numeric", month: "short" }),
											},
										],
							),
							...(shell.groupLimits === undefined ? {} : { groupLimits: shell.groupLimits }),
							archived: archived.map((each) => ({
								id: each.id,
								face: each.face,
								name: each.name,
								when:
									each.at === undefined
										? "earlier"
										: new Date(each.at).toLocaleDateString([], { day: "numeric", month: "short" }),
							})),
							theme,
							finish,
							centred,
							paused: shell.control?.paused !== undefined,
							...(shell.computer === undefined ? {} : { computer: shell.computer }),
							runningBrowsers: shell.browsers.filter((browser) => browser.running).length,
							signedIn: (shell.capabilities?.signedIn ?? []).map(({ agent, site, at }) => ({
								agent: { ...whoOf(agents, agent), id: agent },
								site,
								when: new Date(at).toLocaleDateString([], { day: "numeric", month: "short" }),
							})),
							notify,
							builds: { app: appBuild(), daemon: shell.daemonVersion },
							search: shell.capabilities?.search,
						}}
						onNotify={setNotify}
						{...(tiers?.presets === true
							? {
									tierModels: {
										catalog: tiers.catalog,
										models: tiers.models,
										onChange: (tier, modelId) =>
											void attempt("change the model", () => changeModels({ override: { tier, modelId } })),
									},
								}
							: {})}
						providers={
							<SettingsProviders
								current={tiers?.provider.id ?? ""}
								serverRows={<SettingsCustomProviders current={tiers?.provider.id ?? ""} />}
							/>
						}
						usage={
							<SettingsUsage
								modelName={(id) => tiers?.catalog.find((model) => model.id === id)?.name}
								connectionName={(name) =>
									shell.capabilities?.connections.find((each) => each.name === name)?.accepted?.connection?.service ??
									shell.capabilities?.shipped?.find((each) => each.name === name)?.connection.service
								}
								accountName={(name, account) =>
									shell.capabilities?.connections
										.find((each) => each.name === name)
										?.accounts?.find((each) => each.account === account)?.label
								}
								agent={(id) => {
									const one = [...agents, ...archived].find((agent) => agent.id === id);
									return { name: one?.name ?? id, ...(one === undefined ? {} : { face: one.face }) };
								}}
							/>
						}
						devices={<SettingsDevices />}
						// a paired device is refused them: a backup is taken and restored on the computer banda runs on
						backups={runsOnDevice ? undefined : <SettingsBackups />}
						onTheme={setTheme}
						onFinish={setFinish}
						onCentred={centreBand}
						// biome-ignore lint/plugin/answers: its refusal is still lost here, to be said in place with useAct
						onPause={(paused) => void setPaused(paused)}
						onPrepareBrowser={prepareBrowser}
						onStartComputer={startComputer}
						onConnect={() => go({ name: "connections" })}
						// biome-ignore lint/plugin/answers: its refusal is still lost here, to be said in place with useAct
						onSignOut={(agent, site) => void signOutSite(agent, site).then(showCapabilities)}
						onDetails={(connection) => go({ name: "connections", connection })}
						onRestore={(who) => (who.id === undefined ? undefined : restore(who.id))}
						onRestoreGroup={(room) => archiveGroup(room, false)}
						onGroupLimits={(limits) => setGroupLimits(limits)}
						onSearch={(provider) => chooseSearch(provider).then(showCapabilities)}
					/>
				</SettingsPage>
			);
		if (where.name === "connections") {
			const capabilities = shell.capabilities;
			const parent = { title: "Connections", href: hrefOf({ name: "connections" }) };
			const service =
				capabilities?.connections.find((each) => each.name === where.connection)?.accepted?.connection?.service ??
				capabilities?.shipped?.find((each) => each.name === where.connection)?.connection.service;
			// a server an earlier version had, added again: the form opens filled in with it, and sends nothing on its own
			const again = againOf(capabilities?.earlier, where);
			// adding keeps the setup, its route and its phases, through to the review; a connection there is one that is added
			if (where.add)
				return (
					<SettingsPage
						title={service ?? "Add MCP server"}
						parent={parent}
						icon={PlugIcon}
						phone={phone}
						onBack={() => go({ name: "connections" })}
					>
						{/* adding one again opens its form filled in: drawn once what fills it is loaded */}
						{where.again !== undefined && capabilities === undefined ? (
							<p role="status" className="text-ui text-ink-2">
								Loading…
							</p>
						) : (
							<>
								{/* a link to one only to forget, or forgotten or added since */}
								{where.again === undefined || where.connection !== undefined ? null : (
									<AgainRefused servers={capabilities?.earlier ?? []} name={where.again} />
								)}
								<McpSetup
									{...(where.connection === undefined ? {} : { connection: where.connection })}
									{...(again === undefined ? {} : { again })}
									{...(where.agents === undefined ? {} : { earlierAgents: where.agents })}
									onCreated={(connection, before) =>
										go({
											name: "connections",
											connection,
											add: true,
											// added again: the route says so, and keeps the agents its earlier sign-in had
											...(before?.length ? { again: connection, agents: before } : {}),
										})
									}
									onClose={() => go({ name: "connections" })}
								/>
							</>
						)}
					</SettingsPage>
				);
			if (where.connection)
				return (
					<SettingsPage
						title={service ?? "Connection"}
						parent={parent}
						icon={PlugIcon}
						phone={phone}
						onBack={() => go({ name: "connections" })}
					>
						<ConnectionPage
							connection={where.connection}
							onClose={() => go({ name: "connections" })}
							onRemoved={removedConnection}
						/>
					</SettingsPage>
				);
			// what banda can connect: those it ships and those added, each with its accounts; then what is coming
			const names = [
				...new Set([
					...(capabilities?.shipped ?? []).map((each) => each.name),
					...(capabilities?.connections ?? [])
						.filter((each) => each.accounts !== undefined || each.agents !== undefined)
						.map((each) => each.name),
				]),
			];
			const services = names.map((name) => {
				const view = capabilities?.connections.find((each) => each.name === name);
				const shipped = capabilities?.shipped?.find((each) => each.name === name);
				return {
					id: name,
					name: view?.accepted?.connection?.service ?? shipped?.connection.service ?? name,
					url: view?.accepted?.connection?.url ?? shipped?.connection.url,
					// what banda says the service is for, else where an added server is
					does: shipped?.about ?? view?.accepted?.connection?.where ?? "",
					ends: tileEnds(capabilities?.earlier, name, shipped?.ends),
					choices: shipped?.access !== undefined,
					accounts: freshAccounts(view).map((account) => account.label),
					// a search provider keeps one key and no agent's switch: its tile shows the key and its details
					managed:
						view?.agents !== undefined ||
						(freshAccounts(view).length > 0 &&
							[...(capabilities?.search?.options ?? [])].some((each) => each.id === name)),
					stale: (view?.accounts ?? []).filter((account) => account.stale === true).map((account) => account.label),
					problem: view?.state === "problem" ? (view.problem ?? "Not reached") : undefined,
				};
			});
			return (
				<SettingsPage title="Connections" icon={PlugIcon} phone={phone} onBack={back}>
					<span className="flex flex-wrap gap-2">
						<Button className="self-start" onClick={() => go({ name: "connections", add: true })}>
							Add MCP server
						</Button>
						<AddHarnessButton />
					</span>
					<EarlierServers
						servers={capabilities?.earlier ?? []}
						onAgain={(server) => go({ name: "connections", add: true, again: server.name })}
						onForget={(server) => forgetEarlier(server.name).then(showCapabilities)}
					/>
					<Catalogue
						extra={(shell.harnesses?.harnesses ?? [])
							.filter(({ name }) => shell.harnesses?.accounts[name] !== undefined)
							.map(({ name }) => ({ key: `harness:${name}`, card: <HarnessConnectionTile name={name} /> }))}
						onManage={(connection) => go({ name: "connections", connection })}
						services={services}
						connect={(service, close) => <ConnectFlow connection={service.id} onClose={close} />}
					/>
				</SettingsPage>
			);
		}
		return null;
	})();

	return (
		<div className="flex h-svh bg-paper text-ink">
			{showBand ? band : null}
			{phone && where.name === "home" ? null : <main className="flex min-w-0 flex-1">{main}</main>}
			{/* mounted while closed, so Esc or a click outside keeps a half-written agent */}
			<NewSheet open={making} onOpenChange={setMaking} agents={agents} onGo={go} />
			<BrowserDialog who={whoRuns} />
			<SearchDialog
				open={searching}
				onOpenChange={setSearching}
				rows={rows}
				agents={agents}
				skills={skillSummaries}
				phone={phone}
				whoOf={(agent) => whoOf(agents, agent)}
				groupName={(room) => shell.groups?.find((group) => group.room === room)?.name ?? "a group"}
				onGo={go}
			/>
			<ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />
		</div>
	);
}

/** A chat this home does not have: another home's link, or one removed since. */
function Gone({ what, onHome }: { what: string; onHome: () => void }) {
	return (
		<div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-paper p-6 text-center">
			<p className="text-ui text-ink-2">{what} isn't in your band.</p>
			<Button variant="outline" size="sm" onClick={onHome}>
				Back to your band
			</Button>
		</div>
	);
}

/** An archived group's link: it is not in the band, its messages are kept, and Restore brings it back. */
function ArchivedGroupPage({
	name,
	faces,
	onRestore,
	onHome,
}: {
	name: string;
	faces: readonly ArchivedAgent[];
	onRestore: () => Promise<unknown>;
	onHome: () => void;
}) {
	const [error, setError] = useState<string | undefined>(undefined);
	return (
		<div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-paper p-6 text-center">
			<FaceStack faces={faces.map((face) => ({ ...face, paused: true }))} name={name} size="panel" />
			<p className="max-w-[24rem] text-ui text-ink-2">
				{name} is archived. Its messages are kept; restored, it goes on where it was.
			</p>
			{error === undefined ? null : <p className="text-meta text-danger">{error}</p>}
			<div className="flex gap-2">
				<Button variant="outline" size="sm" onClick={onHome}>
					Back to your band
				</Button>
				<Button
					size="sm"
					onClick={() =>
						void onRestore().catch((failed: unknown) =>
							setError(failed instanceof Error ? failed.message : String(failed)),
						)
					}
				>
					Restore {name}
				</Button>
			</div>
		</div>
	);
}

/** An archived agent's link: it is not in the band, its chat is kept, and Restore brings it back. */
function Archived({
	who,
	onRestore,
	onHome,
}: {
	who: ArchivedAgent;
	onRestore: () => Promise<unknown>;
	onHome: () => void;
}) {
	const [error, setError] = useState<string | undefined>(undefined);
	return (
		<div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-paper p-6 text-center">
			<Face face={who.face} name={who.name} size="panel" paused />
			<p className="max-w-[24rem] text-ui text-ink-2">
				{who.name} is archived. Its chat, memory and files are kept; restored, its routines stay paused until you resume
				them.
			</p>
			{error === undefined ? null : <p className="text-meta text-danger">{error}</p>}
			<div className="flex gap-2">
				<Button variant="outline" size="sm" onClick={onHome}>
					Back to your band
				</Button>
				<Button
					size="sm"
					onClick={() =>
						void onRestore().catch((failed: unknown) =>
							setError(failed instanceof Error ? failed.message : String(failed)),
						)
					}
				>
					Restore {who.name}
				</Button>
			</div>
		</div>
	);
}
