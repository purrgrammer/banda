/** The band: rows in every state, the sidebar, the rail, an empty band, search. */
import type { ComputerView } from "../../../../src/server/api.ts";
import { firstStarters, firstWords } from "../../app/first-words.ts";
import { Band, OlderBanda } from "../../chat/Band.tsx";
import { ComputerNotice } from "../../chat/ComputerNotice.tsx";
import { Bubble, Run } from "../../chat/Feed.tsx";
import { Starters } from "../../chat/FirstRun.tsx";
import { Row } from "../../chat/Row.tsx";
import { type Hit, Search } from "../../chat/Search.tsx";
import { MARA, ROWS, SANCHO } from "../fixtures.ts";
import { Group, Section } from "../stage.tsx";

const HITS: readonly Hit[] = [
	{
		id: "1",
		who: MARA,
		before: "Three flights to Lisbon on ",
		match: "Sa",
		after: "turday, all mornings",
		when: "Today",
	},
	{
		id: "2",
		who: { chip: "you", name: "You" },
		before: "Does ",
		match: "Sa",
		after: "turday work for everyone?",
		when: "12 Oct",
	},
	{
		id: "3",
		who: { chip: "artifact", name: "Trip plan" },
		before: "Leave ",
		match: "Sa",
		after: "turday early, back Monday night",
		when: "Artifact",
	},
];

const UP = { box: "microvm", network: "guarded" } as const;
const COMPUTERS: readonly (readonly [string, ComputerView])[] = [
	["Starting", { ...UP, state: "starting", browser: { state: "idle" } }],
	["Prepared on the first run", { ...UP, state: "building", browser: { state: "idle" } }],
	[
		"Off, and why",
		{
			...UP,
			state: "offline",
			why: "The bundled computer is missing. Reinstall banda, or prepare its development bundle.",
			browser: { state: "idle" },
		},
	],
	[
		"Up, its browser downloading on first use",
		{
			...UP,
			state: "up",
			browser: { state: "preparing", phase: "downloading", received: 148_200_000, total: 389_000_000 },
		},
	],
	["Up, its browser starting", { ...UP, state: "up", browser: { state: "preparing", phase: "starting" } }],
	["Up, its browser failed", { ...UP, state: "up", browser: { state: "failed", problem: "download-failed" } }],
	["Up and ready: nothing shows", { ...UP, state: "up", browser: { state: "ready" } }],
];

const LOCALS = {
	agents: [{ ...SANCHO, id: "sancho" }],
	skills: [{ name: "xlsx", description: "Spreadsheets, summed up" }],
	pages: [
		{ id: "skills", label: "Skills" },
		{ id: "settings", label: "Settings" },
	] as const,
};

export function BandSection() {
	return (
		<>
			<Section id="rows" note="Unread is ink; an open ask reads as the ask; the face says what the agent is doing.">
				<div className="flex max-w-[var(--sidebar-width)] flex-col gap-0.5 rounded-tile bg-paper-2 p-2">
					{ROWS.map((row, i) => (
						<Row key={row.id} row={row} selected={i === 1} />
					))}
				</div>
			</Section>
			<Section
				id="sidebar"
				note="The band, search, + and the menu; the daemon's notices at the foot. The collapsed rail is drawn by Band but nothing in the app opens it yet."
			>
				<div className="flex h-[560px] gap-4 overflow-x-auto">
					<Band
						rows={ROWS}
						selected="octo"
						className="rounded-tile"
						waiting={{ skills: true }}
						notice={<ComputerNotice computer={COMPUTERS[0]?.[1]} whose="the band's" />}
					/>
					<Band rows={ROWS} selected="octo" collapsed className="rounded-tile" />
					<Band rows={[]} className="rounded-tile" />
				</div>
				<Group label="banda on the computer is older than the app: it says so at the band's foot">
					<div className="w-[var(--sidebar-width)] max-w-full">
						<OlderBanda />
					</div>
				</Group>
			</Section>
			<Section
				id="computer-notice"
				note="Above a chat's composer, and at the band's foot on the phone: nothing while the computer is up; else what it is doing, why it is off, a download's progress, and the one thing to do."
			>
				<Group label="An empty chat while the computer is not up: no promise of the web, no starter that needs it">
					<div className="flex w-full max-w-[44rem] flex-col gap-3">
						<Run who={SANCHO} compact>
							<Bubble>{firstWords(SANCHO.name, undefined, false)}</Bubble>
						</Run>
						<Starters starters={firstStarters(undefined, false)} />
					</div>
				</Group>
				{COMPUTERS.map(([label, computer]) => (
					<Group key={label} label={label}>
						<div className="flex w-full max-w-[44rem] flex-col">
							<ComputerNotice computer={computer} whose="Sancho's" onRetry={async () => undefined} />
						</div>
					</Group>
				))}
			</Section>
			<Section
				id="search"
				note="⌘K: the band with nothing typed; agents, skills, pages and then the chats as you type."
			>
				<Group label="Nothing typed: the band's rows, in the band's order">
					<Search autoFocus={false} query="" recent={ROWS} />
				</Group>
				<Group label="A query: agents, skills, pages, then the chats">
					<Search autoFocus={false} query="sa" {...LOCALS} hits={HITS} />
				</Group>
				<Group label="A new search runs: the previous hits stay, dimmed">
					<Search autoFocus={false} query="sat" {...LOCALS} hits={HITS} searching stale />
				</Group>
				<Group label="Searching with nothing kept · nothing found · failed, with Try again" className="items-start">
					<Search autoFocus={false} query="lisbon" searching />
					<Search autoFocus={false} query="kyoto" />
					<Search autoFocus={false} query="porto" onRetry={() => {}} />
				</Group>
				<Group label="The phone: Cancel closes it">
					<div className="w-[390px] max-w-full">
						<Search autoFocus={false} query="" recent={ROWS.slice(0, 3)} phone />
					</div>
				</Group>
				<Group label="Phone width: rows at full width">
					<div className="flex w-[390px] max-w-full flex-col gap-0.5 rounded-tile bg-paper-2 p-2">
						{ROWS.slice(0, 3).map((row) => (
							<Row key={row.id} row={row} />
						))}
					</div>
				</Group>
			</Section>
		</>
	);
}
