/** Empty and loading: every place that waits on the daemon, and every place that can have nothing in it yet. */
import { useContext } from "react";
import { COMPUTER_PROBLEMS } from "../../../../src/box/problem.ts";
import { staleWords } from "../../../../src/core/stale.ts";
import type { Item, SignInOutage } from "../../../../src/server/api.ts";
import { InlinePage } from "../../app/ArtifactPage.tsx";
import { FeedView } from "../../app/Feed.tsx";
import { ObjectReading } from "../../app/Objects.tsx";
import { firstStarters } from "../../app/starters.ts";
import { Band } from "../../chat/Band.tsx";
import { ComputerNotice } from "../../chat/ComputerNotice.tsx";
import { Starters } from "../../chat/FirstRun.tsx";
import {
	ChatLoading,
	FileLoading,
	GroupEmpty,
	ObjectLoading,
	ObjectUnavailable,
	PanelLoading,
} from "../../chat/Loading.tsx";
import { Panel } from "../../chat/Panel.tsx";
import { Search } from "../../chat/Search.tsx";
import { AppSettings, Computer, SettingsPage } from "../../chat/Settings.tsx";
import { SignInNotice } from "../../chat/SignInNotice.tsx";
import type { ComputerView } from "../../lib/api.ts";
import { view } from "../../lib/chat.ts";
import { Refused } from "../../lib/refusals.ts";
import { MARA, OTTO, ROWS, SETTINGS } from "../fixtures.ts";
import { ChatScreen } from "../screens/screens.tsx";
import { Group, Section, StageContext } from "../stage.tsx";

const SIGN_IN_AT = Date.UTC(2026, 11, 11, 9, 0);
/** The owner's message, and the reply that failed at its provider's sign-in, as the daemon reads them. */
/** The outage it failed in: the provider's renewal had failed for twenty minutes. */
const SIGN_IN_OUTAGE: SignInOutage = { provider: "anthropic", since: SIGN_IN_AT - 20 * 60_000 };
const SIGN_IN_FAILED = [
	{ id: 1, role: "user", text: "What's on my calendar tomorrow?", at: SIGN_IN_AT },
	{
		id: 2,
		role: "assistant",
		text: "",
		error: "the sign-in to the model provider expired. Sign in again in Settings.",
		signIn: SIGN_IN_OUTAGE,
		at: SIGN_IN_AT + 2000,
	},
] as Item[];

export function States() {
	const { width } = useContext(StageContext);
	const phone = width === "phone";
	return (
		<>
			<Section
				id="loading-app"
				note="Before the daemon answers: the shapes of the band, the chat and the panel."
				bleed
				wide
			>
				{phone ? null : <Band rows={[]} loading />}
				<ChatScreen name="Mara" face={MARA.face}>
					<ChatLoading />
				</ChatScreen>
				{phone ? null : (
					<Panel name="Mara">
						<PanelLoading />
					</Panel>
				)}
			</Section>
			<Section
				id="empty-chat"
				note="Nothing said yet: who the agent is, in its file's words, and what to say first. Never a message it did not send: only the lead greets, once, for real."
				bleed
			>
				{phone ? null : (
					<Band
						rows={[
							{ id: "otto", name: "Otto", faces: [OTTO], excerpt: "Keeps the owner's notes in order.", time: "now" },
							...ROWS,
						]}
						selected="otto"
					/>
				)}
				<ChatScreen name="Otto" face={OTTO.face}>
					<p className="text-body text-ink-2">Keeps the owner's notes in order.</p>
					<Starters starters={firstStarters()} />
				</ChatScreen>
			</Section>
			<Section
				id="computer-notice"
				note="The band's computer in one line above the composer: starting, prepared the first time, or off with its fix and Start it where pressing helps (here it tries for a moment and comes back still off). Nothing when it is up, or while banda itself does not answer; never the browser."
			>
				{(
					[
						["Starting", { state: "starting" }],
						["Prepared, the first time", { state: "building" }],
						["Off, Start it helps: docker-stopped", { state: "offline", problem: "docker-stopped" }],
						["Off, only the owner's fix helps: bundle-missing", { state: "offline", problem: "bundle-missing" }],
					] satisfies readonly (readonly [string, Pick<ComputerView, "state" | "problem">])[]
				).map(([label, state]) => (
					<Group key={label} label={`Computer notice: ${label}`} className="items-stretch">
						<div
							className={`flex h-[260px] overflow-hidden rounded-tile border border-line-soft ${phone ? "w-full" : "w-[44rem] max-w-full"}`}
						>
							<ChatScreen
								name="Mara"
								face={MARA.face}
								notice={
									<ComputerNotice
										computer={state}
										reachable
										onStart={() =>
											new Promise((done) =>
												setTimeout(
													() => done({ ...state, box: "microvm", network: "guarded", browser: { state: "idle" } }),
													1500,
												),
											)
										}
									/>
								}
							>
								<p className="text-body text-ink-2">Plans the week and keeps track of things.</p>
							</ChatScreen>
						</div>
					</Group>
				))}
			</Section>
			<Section
				id="sign-in-notice"
				note="The provider a chat thinks with, once the daemon calls its sign-in expired (its checks kept failing a quarter of an hour): one line above the composer, never a message and never unread, and a reply that failed at it says the same, Sign in again in place of Try again. Both go once a renewal works. While banda is still checking, the failed reply reads as any failure."
			>
				{(
					[
						["Expired", { provider: "Anthropic", outage: SIGN_IN_OUTAGE, onSignIn: () => {} }],
						["Still checking", undefined],
					] as const
				).map(([label, signIn]) => (
					<Group key={label} label={`Sign-in: ${label}`} className="items-stretch">
						<div
							className={`flex h-[300px] overflow-hidden rounded-tile border border-line-soft ${phone ? "w-full" : "w-[44rem] max-w-full"}`}
						>
							<ChatScreen name="Mara" face={MARA.face} notice={<SignInNotice agent="Mara" signIn={signIn} />}>
								<FeedView
									chat={1}
									who={MARA}
									segments={view(SIGN_IN_FAILED, [], { busy: false, running: [], thinking: false })}
									compact={phone}
									onTryAgain={() => {}}
									signIn={signIn}
								/>
							</ChatScreen>
						</div>
					</Group>
				))}
			</Section>
			<Section id="states">
				<Group label="Search: searching · nothing found · failed, with Try again" className="items-start">
					<Search autoFocus={false} query="lisbon" searching />
					<Search autoFocus={false} query="kyoto" />
					<Search autoFocus={false} query="porto" onRetry={() => {}} />
				</Group>
				<Group label="A new group: nothing said yet">
					<GroupEmpty hasMembers />
				</Group>
				<Group label="A new group: nobody in it yet">
					<GroupEmpty hasMembers={false} />
				</Group>
				<Group label="An object: being read · can't be read" className="items-start">
					<div className="w-[24rem] max-w-full">
						<ObjectLoading />
					</div>
					<div className="w-[24rem] max-w-full">
						<ObjectUnavailable
							what="purrgrammer/banda #34"
							why="Octo can't read it: @bandarra signed out of GitHub."
							fix="Sign in again"
						/>
					</div>
					<div className="w-[24rem] max-w-full">
						{/* a card read before its account went stale: kept, dated, with the sentence and the act beneath */}
						<ObjectReading
							chat={0}
							shown={{
								shown: "card",
								key: "github:issue:purrgrammer/banda#35",
								connection: "github",
								service: "GitHub",
								account: "@bandarra",
								accountKey: "bandarra",
								name: "purrgrammer/banda #35",
								at: Date.UTC(2026, 10, 13, 9, 10),
								old: false,
								stale: true,
								card: {
									card: "issue",
									repo: "purrgrammer/banda",
									number: 35,
									title: "Keep objects as data",
									state: "open",
									author: "bandarra",
									labels: [],
									comments: 2,
								},
							}}
						/>
					</div>
					<div className="w-[24rem] max-w-full">
						{/* its account must sign in again: Connections' sentence and its act, never "Try again" */}
						<ObjectReading
							chat={0}
							shown={{
								shown: "failed",
								key: "github:pull:purrgrammer/banda#34",
								connection: "github",
								service: "GitHub",
								account: "@bandarra",
								accountKey: "bandarra",
								name: "purrgrammer/banda #34",
								at: 0,
								why: staleWords("GitHub", "oauth"),
								stale: true,
							}}
						/>
					</div>
					<div className="w-[24rem] max-w-full">
						<ObjectUnavailable
							what="purrgrammer/banda #34 can't be shown"
							fix="Details"
							why={
								'You turned off "pull request read" for GitHub. Turn it back on in GitHub\'s details, under Connections.'
							}
						/>
					</div>
				</Group>
				<Group label="A file while its preview is drawn" className="items-start">
					<FileLoading name="Booking terms.pdf" size="1.2 MB" />
				</Group>
				<Group label="Settings with no connections, nothing archived" className="items-start">
					<div className="h-[520px] w-[30rem] max-w-full overflow-hidden rounded-tile border border-line-soft">
						<SettingsPage title="Settings">
							<AppSettings
								data={{
									...SETTINGS,
									connections: [],
									computer: {
										state: "offline",
										problem: "docker-stopped",
										box: "container",
										network: "guarded",
										browser: { state: "idle" },
									},
									signedIn: [],
								}}
							/>
						</SettingsPage>
					</div>
				</Group>
				<Group label="Settings while the computer is built (the first run)" className="items-start">
					<div className="h-[520px] w-[30rem] max-w-full overflow-hidden rounded-tile border border-line-soft">
						<SettingsPage title="Settings">
							<AppSettings
								data={{
									...SETTINGS,
									computer: { state: "building", box: "container", network: "guarded", browser: { state: "idle" } },
								}}
							/>
						</SettingsPage>
					</div>
				</Group>
				<Group label="Settings while the bundled computer is prepared" className="items-start">
					<div className="h-[520px] w-[30rem] max-w-full overflow-hidden rounded-tile border border-line-soft">
						<SettingsPage title="Settings">
							<AppSettings
								data={{
									...SETTINGS,
									computer: { state: "building", box: "microvm", network: "guarded", browser: { state: "idle" } },
								}}
							/>
						</SettingsPage>
					</div>
				</Group>
				<Group label="Settings when the bundled computer cannot start" className="items-start">
					<div className="h-[520px] w-[30rem] max-w-full overflow-hidden rounded-tile border border-line-soft">
						<SettingsPage title="Settings">
							<AppSettings
								data={{
									...SETTINGS,
									computer: {
										state: "offline",
										box: "microvm",
										network: "guarded",
										browser: { state: "idle" },
										problem: "bundle-missing",
									},
								}}
							/>
						</SettingsPage>
					</div>
				</Group>
				{(
					[
						["The band's computer starting", { state: "starting" }],
						["The band's computer prepared, the first time", { state: "building" }],
						...COMPUTER_PROBLEMS.map(
							(problem) => [`The band's computer off: ${problem}`, { state: "offline", problem }] as const,
						),
					] satisfies readonly (readonly [string, Pick<ComputerView, "state" | "problem">])[]
				).map(([label, state]) => (
					<Group key={label} label={label} className="items-start">
						<div className="w-[30rem] max-w-full">
							{/* Start it here tries for a moment and comes back still off, as a failed attempt does */}
							<Computer
								computer={{ ...state, box: "microvm", network: "guarded", browser: { state: "idle" } }}
								onStart={() =>
									new Promise((done) =>
										setTimeout(
											() => done({ ...state, box: "microvm", network: "guarded", browser: { state: "idle" } }),
											1500,
										),
									)
								}
							/>
						</div>
					</Group>
				))}
				<Group label="The band's computer refusing to start, with why" className="items-start">
					<div className="w-[30rem] max-w-full">
						<Computer
							computer={{
								state: "offline",
								problem: "failed",
								box: "microvm",
								network: "guarded",
								browser: { state: "idle" },
							}}
							onStart={async () => {
								throw new Refused("There is no computer to start here.", 409);
							}}
						/>
					</div>
				</Group>
				{(
					[
						["Browser prepared on demand", { state: "idle" }],
						["Browser checking its files", { state: "preparing", phase: "checking" }],
						[
							"Browser download progress",
							{ state: "preparing", phase: "downloading", received: 24_000_000, total: 80_000_000 },
						],
						["Browser starting after download", { state: "preparing", phase: "starting" }],
						["Browser download unavailable, with retry", { state: "failed", problem: "download-unavailable" }],
						["Browser download interrupted, with retry", { state: "failed", problem: "download-failed" }],
						["Browser verification failed, with retry", { state: "failed", problem: "integrity" }],
						["Browser startup failed, with retry", { state: "failed", problem: "startup" }],
						["Browser available without a running page", { state: "ready" }],
						["Browser unavailable on this computer", { state: "unavailable" }],
					] satisfies readonly (readonly [string, ComputerView["browser"]])[]
				).map(([label, browser]) => (
					<Group key={label} label={label} className="items-start">
						<div className="w-[30rem] max-w-full">
							<Computer
								computer={{ state: "up", box: "microvm", network: "guarded", browser }}
								onPrepareBrowser={async () => {}}
							/>
						</div>
					</Group>
				))}
				<Group label="Browser with two running pages" className="items-start">
					<div className="w-[30rem] max-w-full">
						<Computer
							computer={{ state: "up", box: "microvm", network: "guarded", browser: { state: "ready" } }}
							runningBrowsers={2}
						/>
					</div>
				</Group>
			</Section>
			<Section
				id="page-scripts"
				note="A page whose scripts cannot run here, as it shows where no service worker controls the app (a hard reload, a browser without one, the phone): in place of a page with nothing left without them, and over one that shows something."
			>
				<Group label="Nothing to show without scripts" className="items-start">
					<div className="flex h-48 w-[30rem] max-w-full flex-col rounded-tile border border-line-soft bg-paper">
						<InlinePage title="Counter" text={`<div id="count"></div><script>count.textContent = 1</script>`} />
					</div>
				</Group>
				<Group label="Some of it shows without them" className="items-start">
					<div className="flex h-48 w-[30rem] max-w-full flex-col rounded-tile border border-line-soft bg-paper">
						<InlinePage
							title="Trip plan"
							text={`<h1>Trip plan</h1><p>Three days in Porto.</p><button onclick="this.textContent = 'Saved'">Save</button>`}
						/>
					</div>
				</Group>
				<Group label="After a hard reload, where reloading runs them" className="items-start">
					<div className="flex h-48 w-[30rem] max-w-full flex-col rounded-tile border border-line-soft bg-paper">
						<InlinePage title="Counter" text={`<div id="count"></div><script>count.textContent = 1</script>`} reload />
					</div>
					<div className="flex h-48 w-[30rem] max-w-full flex-col rounded-tile border border-line-soft bg-paper">
						<InlinePage
							title="Trip plan"
							text={`<h1>Trip plan</h1><p>Three days in Porto.</p><button onclick="this.textContent = 'Saved'">Save</button>`}
							reload
						/>
					</div>
				</Group>
			</Section>
		</>
	);
}
