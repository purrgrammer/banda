/** Whole screens: the app on the desktop and the phone, first run, the first chat, a group. */
import { CalendarClockIcon } from "lucide-react";
import { type ReactNode, useContext, useState } from "react";
import { SERVER_KINDS } from "../../../../src/core/custom-providers.ts";
import { ExchangeScreen } from "../../app/Exchange.tsx";
import { AgentMessage } from "../../chat/AgentMessage.tsx";
import { ApprovalCard, Facts, WaitingPill } from "../../chat/Approval.tsx";
import { Band } from "../../chat/Band.tsx";
import { BandChangeRow } from "../../chat/BandChange.tsx";
import { ViewCard } from "../../chat/Cards.tsx";
import { Composer } from "../../chat/Composer.tsx";
import { ConnectCard } from "../../chat/Connect.tsx";
import { Bubble, DaySeparator, Mention, Run, UnreadDivider } from "../../chat/Feed.tsx";
import { ImageFile } from "../../chat/Files.tsx";
import { BringBlock, type BringHarness, FirstBring, pickKey } from "../../chat/FirstBring.tsx";
import { FirstRun } from "../../chat/FirstRun.tsx";
import { Header } from "../../chat/Header.tsx";
import { Line } from "../../chat/Line.tsx";
import { PullRequestCard } from "../../chat/Object.tsx";
import { ProposalCard } from "../../chat/Proposal.tsx";
import { ProviderMark, ServerMark } from "../../chat/ProviderMark.tsx";
import { RowActions, type RowView, type Who } from "../../chat/Row.tsx";
import { VoiceMessage } from "../../chat/Voice.tsx";
import { WorkingLine } from "../../chat/WorkingLine.tsx";
import { ATLAS, MARA, OCTO, OTTO, PAGE, PHOTO, PR, PROVIDERS, ROWS, SANCHO, SIGN_IN_WAYS, VOICE } from "../fixtures.ts";
import { Labelled, Section, StageContext } from "../stage.tsx";

/** A chat: its header, its timeline, its composer. */
export function ChatScreen({
	name,
	face,
	faces,
	group = false,
	pill,
	keyboard = false,
	panelOpen = false,
	notice,
	children,
}: {
	name: string;
	face?: Who["face"] | undefined;
	faces?: readonly Who[];
	group?: boolean;
	pill?: string;
	/** The phone's keyboard is up: the composer and the pill ride on it. */
	keyboard?: boolean;
	/** The panel is open beside it: its toggle shows pressed. */
	panelOpen?: boolean;
	/** A line above the composer: the band's computer, when it is not up. */
	notice?: ReactNode;
	children: ReactNode;
}) {
	const { width } = useContext(StageContext);
	const phone = width === "phone";
	return (
		<div className="flex min-w-0 flex-1 flex-col bg-paper">
			<Header name={name} face={face} faces={faces} phone={phone} panelOpen={panelOpen} onPanel={() => {}} />
			<div className="min-h-0 flex-1 overflow-y-auto">
				<div
					className={`flex flex-col gap-4 px-4 pt-4 pb-5 ${group ? "mx-auto max-w-[44rem]" : "[&>[data-compact-agent-run]]:-ms-2"}`}
				>
					{children}
				</div>
			</div>
			<div className="mx-auto flex w-full max-w-[44rem] flex-col items-center gap-2 px-3 pb-3">
				{pill === undefined ? null : <WaitingPill ask={pill} />}
				{notice}
				<Composer to={name} group={group} mentionables={group ? faces : undefined} className="w-full" />
			</div>
			{keyboard ? <Keyboard /> : null}
		</div>
	);
}

/** A stand-in for the phone's keyboard: the space it takes, so the composer can be seen riding on it. */
function Keyboard() {
	const rows = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
	return (
		<div aria-hidden="true" className="flex h-[250px] shrink-0 flex-col gap-2.5 bg-paper-3 px-1 pt-2.5">
			{rows.map((row) => (
				<div key={row} className="flex justify-center gap-1.5">
					{[...row].map((key) => (
						<span
							key={key}
							className="flex h-10 w-[8.4%] items-center justify-center rounded-[5px] bg-paper text-body text-ink"
						>
							{key}
						</span>
					))}
				</div>
			))}
			<div className="flex justify-center gap-1.5">
				<span className="h-10 w-1/2 rounded-[5px] bg-paper" />
			</div>
		</div>
	);
}

export function MaraChat({ keyboard = false, panelOpen = false }: { keyboard?: boolean; panelOpen?: boolean } = {}) {
	return (
		<ChatScreen name="Mara" face={MARA.face} pill="book the 9:15 to Lisbon?" keyboard={keyboard} panelOpen={panelOpen}>
			<DaySeparator>Today</DaySeparator>
			<Run time="10:20">
				<VoiceMessage mine duration="0:05" segments={VOICE} />
				<ImageFile src={PHOTO} alt="coast.jpg" width={220} />
			</Run>
			<Run who={MARA} time="10:21" compact>
				<Bubble>
					On it: mornings, window seat, under €300. I'll ask <Mention who={ATLAS} /> about Friday.
				</Bubble>
				<ViewCard host="flights.example" title="Lisbon, Fri 14 Nov" shot={PAGE} />
			</Run>
			<AgentMessage other={{ ...ATLAS, id: "atlas" }} direction="in" href="#/x/mara/atlas" time="10:24" />
			<UnreadDivider count={2} />
			<Run who={MARA} time="10:42" compact>
				<Bubble>Three fit. The 9:15 is the one I'd take: €214, window 14A, back Sunday 18:40.</Bubble>
				<ApprovalCard
					agent="Mara"
					what="Book TP 1351 for €214"
					verb="Book"
					as="ana@example.com on flights.example"
					object={
						<Facts
							rows={[
								["Flight", "TP 1351, Fri 14 Nov, 9:15 to 9:35"],
								["Seat", "14A, window"],
								["Price", "€214, paid with Visa ending 6411"],
								["Changes", "Free until Wed; no refund after"],
							]}
						/>
					}
				/>
			</Run>
			<BandChangeRow
				receipt={{
					kind: "agent",
					change: "created",
					id: "researcher",
					agent: {
						name: "Researcher",
						face: OCTO.face,
						description: "Finds sources and checks claims.",
						instructions: "Research carefully. Show sources and separate facts from guesses.",
					},
				}}
				time="10:26"
			/>
		</ChatScreen>
	);
}

const EXCHANGE_PAIR = [
	{ ...MARA, id: "mara" },
	{ ...ATLAS, id: "atlas" },
] as const;
const AT = Date.now() - 3 * 60 * 60_000;
const EXCHANGE = [
	{
		chat: 2,
		entry: 40,
		from: "mara",
		to: "atlas",
		text: "Are Friday mornings clear for Ana? She asked for Lisbon.",
		at: AT,
		call: "c1",
	},
	{
		chat: 1,
		entry: 51,
		from: "atlas",
		to: "mara",
		text: "Friday looks clear; I found two morning flights under €250.\n\n- TP 1351, 9:15\n- TP 1353, 11:40",
		at: AT + 3 * 60_000,
		call: "c2",
	},
	{
		chat: 2,
		entry: 44,
		from: "mara",
		to: "atlas",
		text: "Thanks. I'll offer the 9:15 and hold the 11:40 as a fallback.",
		at: AT + 5 * 60_000,
		call: "c3",
	},
];

function AgentExchange() {
	const phone = useContext(StageContext).width === "phone";
	return (
		<div className="flex flex-col gap-6">
			<div className="flex h-[36rem] min-h-0 flex-col overflow-hidden border border-line-soft bg-paper">
				<ExchangeScreen pair={EXCHANGE_PAIR} items={EXCHANGE} loaded phone={phone} onBack={() => {}} />
			</div>
			<Labelled label="Nothing in the newest page, older pages behind it: no empty state until every page was read">
				<div className="flex h-[14rem] min-h-0 flex-col overflow-hidden border border-line-soft bg-paper">
					<ExchangeScreen
						pair={EXCHANGE_PAIR}
						items={[]}
						loaded
						older
						onOlder={async () => {}}
						phone={phone}
						onBack={() => {}}
					/>
				</div>
			</Labelled>
			<Labelled label="Nothing between them at all">
				<div className="flex h-[14rem] min-h-0 flex-col overflow-hidden border border-line-soft bg-paper">
					<ExchangeScreen pair={EXCHANGE_PAIR} items={[]} loaded phone={phone} onBack={() => {}} />
				</div>
			</Labelled>
		</div>
	);
}

function AgentToolsChat() {
	return (
		<ChatScreen name="Mara" face={MARA.face}>
			<DaySeparator>Today</DaySeparator>
			<Run who={MARA} time="10:21">
				<Bubble>I asked Atlas to check the dates and read its latest note.</Bubble>
			</Run>
			<AgentMessage other={{ ...ATLAS, id: "atlas" }} direction="out" href="#/x/mara/atlas" time="10:21" />
			<AgentMessage other={{ ...ATLAS, id: "atlas" }} direction="in" href="#/x/mara/atlas" time="10:24" />
			{/* what the agent made or changed, in the call itself: a row that links to it, which opens into its card */}
			<BandChangeRow
				receipt={{
					kind: "agent",
					change: "created",
					id: "researcher",
					agent: {
						name: "Researcher",
						face: OCTO.face,
						description: "Finds sources and checks claims.",
						instructions: "Research carefully. Show sources and separate facts from guesses.",
					},
				}}
				time="10:26"
			/>
			<BandChangeRow
				receipt={{
					kind: "group",
					room: 12,
					name: "Lisbon research",
					members: [
						{ id: "mara", name: "Mara" },
						{ id: "atlas", name: "Atlas" },
						{ id: "researcher", name: "Researcher" },
					],
				}}
				time="10:27"
			/>
			<BandChangeRow
				receipt={{
					kind: "agent",
					change: "updated",
					id: "atlas",
					agent: {
						name: "Atlas",
						face: OCTO.face,
						description: "Checks travel dates and fares.",
						instructions: "Compare dates and report sources.",
					},
					before: { face: ATLAS.face, description: "Tracks dates.", instructions: "Compare dates carefully." },
				}}
				time="10:31"
				open
			/>
			{/* a card from a home made before #58, which the owner still answers: the one proposal left */}
			<ProposalCard
				proposal={{
					id: "specimen:propose-agent-edited",
					chat: 1,
					from: "mara",
					kind: "agent",
					agentId: "fact-checker",
					name: "Fact checker",
					face: OTTO.face,
					description: "Checks claims.",
					instructions: "Check each claim against two sources.",
					at: 0,
					state: "accepted",
				}}
				state="accepted"
				edited={{ description: "Checks claims before they reach me." }}
			/>
		</ChatScreen>
	);
}

/** The band's rows and groups of every size, two members to five, one with a long name: what flies when pinned. */
const PIN_ROWS: readonly RowView[] = [
	...ROWS,
	{ id: "weekend", name: "Weekend", faces: [MARA, ATLAS, OTTO], excerpt: "Otto: Market opens at 9.", time: "Sat" },
	{
		id: "launch",
		name: "Launch",
		faces: [OCTO, ATLAS, OTTO, SANCHO],
		excerpt: "Atlas: The post is drafted.",
		time: "Fri",
		unread: 3,
	},
	{
		id: "everyone",
		name: "Everyone in the band",
		faces: [SANCHO, MARA, OCTO, ATLAS, OTTO],
		excerpt: "Sancho: Morning, all.",
		time: "Thu",
	},
];

/** The band as the owner would use it: pin and unpin, and watch the face fly; Sancho pinned from the start. */
function PinnableBand({ phone }: { phone: boolean }) {
	const [pinned, setPinned] = useState<readonly string[]>(["sancho", "mara"]);
	return (
		<Band
			rows={PIN_ROWS}
			pinned={pinned}
			phone={phone}
			selected="mara"
			onPin={(id, on) =>
				setPinned((was) => (on ? [...was.filter((each) => each !== id), id] : was.filter((each) => each !== id)))
			}
			{...(phone ? { className: "w-full" } : {})}
		/>
	);
}

export function Screens() {
	const { width } = useContext(StageContext);
	const phone = width === "phone";
	return (
		<>
			<Section
				id="app"
				note="The band and a chat, the panel closed; on the phone, the band first and the chat over it."
				bleed
			>
				{phone ? (
					<Band rows={ROWS} pinned={["sancho"]} className="w-full" />
				) : (
					<Band rows={ROWS} pinned={["sancho"]} selected="mara" />
				)}
				{phone ? null : <MaraChat />}
			</Section>
			<Section
				id="pinned"
				note="Pinned agents and groups sit above the list as tiles. Pin a row to see it fly up; hover a row or a tile for its pin."
				bleed
			>
				<PinnableBand phone={phone} />
				{phone ? null : <Band rows={ROWS} pinned={["sancho", "mara", "octo"]} revealed="atlas" onPin={() => {}} />}
				{phone ? null : (
					<Band rows={ROWS} pinned={["sancho", "mara", "octo", "trip", "atlas"]} revealed="mara" onPin={() => {}} />
				)}
			</Section>
			<Section id="pinned-alignment" note="One, two and three pins, left-aligned (the default) and centred." bleed>
				<div className="flex w-full flex-col gap-3">
					{[["sancho"], ["sancho", "mara"], ["sancho", "mara", "octo"]].map((pins) => (
						<div key={pins.length} className="flex gap-3">
							<div className="h-40 overflow-hidden rounded-card">
								<Band rows={ROWS} pinned={pins} />
							</div>
							<div className="h-40 overflow-hidden rounded-card">
								<Band rows={ROWS} pinned={pins} centred />
							</div>
						</div>
					))}
				</div>
			</Section>
			{phone ? (
				<Section id="pinned-hold" note="A long press on a row or a tile opens a sheet with the one thing to do." bleed>
					<div className="relative flex w-full flex-col">
						<Band rows={ROWS} pinned={["sancho"]} className="w-full" />
						<div aria-hidden="true" className="absolute inset-0 bg-black/40" />
						<div className="absolute inset-x-0 bottom-0 rounded-t-tile bg-paper shadow-lg">
							{ROWS[1] === undefined ? null : <RowActions row={ROWS[1]} pinned={false} />}
						</div>
					</div>
				</Section>
			) : null}
			{phone ? (
				<Section id="app-chat" bleed>
					<MaraChat />
				</Section>
			) : null}
			{phone ? (
				<Section id="app-keyboard" note="The keyboard takes the bottom; the composer and the pill ride on it." bleed>
					<MaraChat keyboard />
				</Section>
			) : null}
			<Section
				id="working-chat"
				note="One agent at work: its face and Working… at the foot of the feed, until it shows something. The header says nothing of it."
				bleed
			>
				{phone ? null : <Band rows={ROWS} selected="octo" />}
				<ChatScreen name="Octo" face={OCTO.face}>
					<Line icon={CalendarClockIcon} time="8:00">
						Routine "PR watch" ran
					</Line>
					<Run who={OCTO} time="8:01" compact>
						<Bubble>One pull request needs you: CI went red overnight.</Bubble>
						<PullRequestCard pr={{ ...PR, checks: { passed: 9, failed: 2, running: 0 } }} />
					</Run>
					<Run time="10:28">
						<Bubble>Why is CI red on #34?</Bubble>
					</Run>
					<WorkingLine who={[OCTO]} onOpen={() => {}} />
				</ChatScreen>
			</Section>
			<Section
				id="first-run"
				note="The first agent, and the providers to pick from: one screen. A search finds every other provider, and each kind of server (try “ollama”)."
				bleed
			>
				<div className="flex-1">
					<FirstRun
						providers={PROVIDERS}
						open="google"
						others={[
							{
								id: "provider:huggingface",
								name: "Hugging Face",
								note: "API key",
								mark: <ProviderMark provider="huggingface" className="size-6" />,
							},
							...(["ollama", "lmstudio", "llamacpp", "vllm"] as const).map((kind) => ({
								id: `server:${kind}`,
								name: SERVER_KINDS[kind].label,
								note: SERVER_KINDS[kind].about,
								keywords: ["local", "server"],
								mark: <ServerMark kind={kind} className="size-6" />,
							})),
						]}
					/>
				</div>
			</Section>
			<Section
				id="first-run-signing-in"
				note="A sign-in under way: paste its code here, pick another way, or Cancel."
				bleed
			>
				<div className="flex-1">
					<FirstRun
						providers={PROVIDERS.map((provider) =>
							provider.id === "anthropic"
								? { ...provider, connecting: true, asks: true, ways: SIGN_IN_WAYS, way: "browser" }
								: provider,
						)}
					/>
				</div>
			</Section>
			<Section
				id="first-run-unread"
				note="The providers could not be read: why, where the list would be. While they are being read it says so; “Nothing called …” answers a search alone."
				bleed
			>
				<div className="flex-1">
					<FirstRun
						providers={[]}
						unread="The providers could not be read: banda on this computer didn't answer. Check it's still running."
					/>
				</div>
			</Section>
			<Section
				id="first-run-greeting"
				note="A provider picked: the greeting is on its way, the real check of the credential. Cancel goes in without it."
				bleed
			>
				<div className="flex-1">
					<FirstRun
						providers={PROVIDERS.map((provider) =>
							provider.id === "anthropic" ? { ...provider, note: "Connected · use it" } : provider,
						)}
						greeting={{ state: "running" }}
					/>
				</div>
			</Section>
			<Section
				id="first-run-greeting-failed"
				note="The greeting failed: why, in the chat's words and the way on this screen offers; Try again, the providers above, or in without one. What stays is said as the account's credential came: here a sign-in."
				bleed
			>
				<div className="flex-1">
					<FirstRun
						providers={PROVIDERS.map((provider) =>
							provider.id === "anthropic" ? { ...provider, note: "Connected · use it" } : provider,
						)}
						greeting={{
							state: "failed",
							why: "the sign-in to the model provider expired. Sign in again above, or pick another provider.",
							kept: "Your sign-in is kept.",
						}}
					/>
				</div>
			</Section>
			<Section
				id="first-bring"
				note="In the desktop app, when other harnesses are here: pick what to bring along, or start fresh."
				bleed
			>
				<div className="flex-1">
					<FirstBring
						harnesses={BRING_HARNESSES}
						picked={new Set(["claude-code", "codex"])}
						left={new Set([pickKey("skills", "motion-brief")])}
					/>
				</div>
			</Section>
			<Section id="bring-settings" note="Settings → Agents, on the desktop: the same picker, any time.">
				<BringBlock
					harnesses={BRING_HARNESSES}
					picked={new Set(["codex"])}
					left={new Set()}
					done="3 skills and 1 agent"
				/>
			</Section>
			<Section
				id="first-chat"
				note="The first chat: the lead's greeting, as it was answered; the starters went with it."
				bleed
			>
				{phone ? null : <Band rows={ROWS.filter((row) => row.id === "sancho")} selected="sancho" />}
				<ChatScreen name="Sancho" face={SANCHO.face}>
					<Run who={SANCHO} compact>
						<Bubble>
							<p>
								Hi, I'm Sancho, the first of your band. I can read the web, write, plan and keep track of things for
								you, and wake up on a schedule to check on something.
							</p>
							<p>Connect GitHub and I'll keep an eye on your pull requests.</p>
						</Bubble>
						<ConnectCard
							agent="Sancho"
							connection="GitHub"
							id="github"
							state={{
								kind: "connect",
								why: "Sancho can read your pull requests and issues, and asks before it writes.",
							}}
						/>
					</Run>
				</ChatScreen>
			</Section>
			<Section id="group" note="A message asks everyone unless it mentions someone; each answers under its face." bleed>
				{phone ? null : <Band rows={ROWS} selected="trip" />}
				<ChatScreen name="Trip" faces={[SANCHO, MARA]} group>
					<Run time="9:50">
						<Bubble>Can we do Lisbon the weekend of the 14th? Check my calendar and flights.</Bubble>
					</Run>
					<Run who={SANCHO} time="9:51" compact={false}>
						<Bubble>Your calendar is free Friday from noon and all weekend.</Bubble>
					</Run>
					<Run who={MARA} time="9:53" compact={false}>
						<Bubble>
							Then Friday morning flights work. <Mention who={SANCHO} />, can you block Friday afternoon?
						</Bubble>
					</Run>
					<Run who={SANCHO} time="9:58" compact={false}>
						<Bubble>Saturday works for both. Blocked Friday 12:00 to 18:00.</Bubble>
					</Run>
					<Run time="10:05">
						<Bubble>
							<Mention who={MARA} /> book the 9:15. <Mention who={SANCHO} /> add it to my calendar.
						</Bubble>
					</Run>
					<WorkingLine who={[MARA, SANCHO]} onOpen={() => {}} />
				</ChatScreen>
			</Section>
			<Section
				id="agent-meta-tools"
				note="Messages between agents as feed lines, each a link to what the two said to each other; what an agent made or changed in the band as rows that link to it, each opening into its card. The last card is one from before, which the owner answered."
				bleed
			>
				<AgentToolsChat />
			</Section>
			<Section
				id="agent-exchange"
				note="What two agents said to each other, opened from either chat's line at that message, marked for a moment. Read only: no composer."
				bleed
			>
				<AgentExchange />
			</Section>
		</>
	);
}

const BRING_HARNESSES: readonly BringHarness[] = [
	{
		name: "claude-code",
		service: "Claude Code",
		folder: "~/.claude",
		provider: "anthropic",
		connect: { install: "npm install -g @agentclientprotocol/claude-agent-acp@0.100.0" },
		skills: [
			{ name: "shadcn", about: "Manages shadcn components and projects.", added: false },
			{ name: "motion-brief", about: "Turn a motion idea into a brief.", added: false },
			{ name: "bro", about: "Say that again, in plain words.", added: true },
			{ name: "My_Notes", about: "", added: false, problem: "Its folder's name is not a skill name banda takes." },
		],
		agents: [{ name: "code-reviewer", about: "Reviews a diff for bugs before it lands.", added: false }],
	},
	{
		name: "codex",
		service: "Codex",
		folder: "~/.codex",
		provider: "openai",
		connect: "ready",
		skills: [
			{ name: "shadcn", about: "Manages shadcn components and projects.", added: false },
			{ name: "openai-docs", about: "Look up OpenAI's API docs.", added: false },
		],
		agents: [],
	},
];
