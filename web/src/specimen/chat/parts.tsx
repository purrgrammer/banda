/** Everything a message can carry, and every card, one by one. */

import {
	BrainIcon,
	CalendarCheckIcon,
	CalendarClockIcon,
	CalendarXIcon,
	CircleAlertIcon,
	EyeIcon,
	EyeOffIcon,
	FilePenIcon,
	FileXIcon,
	KeyRoundIcon,
	ShieldCheckIcon,
	SquareIcon,
} from "lucide-react";
import { type ReactNode, useContext, useState } from "react";
import { type Act, ActProblem } from "../../chat/Act.tsx";
import { ApprovalCard, ChangeCard, Details, Facts, WaitingPill } from "../../chat/Approval.tsx";
import {
	ArtifactCard,
	ArtifactImage,
	ArtifactLink,
	Browsed,
	QuestionCard,
	type QuestionState,
	SignInCard,
	ViewCard,
} from "../../chat/Cards.tsx";
import { Composer } from "../../chat/Composer.tsx";
import { Bubble, DaySeparator, JumpToLatest, Mention, Run, UnreadDivider } from "../../chat/Feed.tsx";
import { FileChanges } from "../../chat/FileChanges.tsx";
import {
	AudioFile,
	CodeFile,
	DocumentFile,
	ImageFile,
	PdfFile,
	PlainFile,
	SheetFile,
	VideoFile,
} from "../../chat/Files.tsx";
import { Header } from "../../chat/Header.tsx";
import { Line } from "../../chat/Line.tsx";
import {
	type CheckRun,
	type DriveFile,
	type EmailMessage,
	type Messages,
	ObjectLink,
	ObjectMenu,
	PullRequestCard,
} from "../../chat/Object.tsx";
import { RoutineProposal } from "../../chat/Routine.tsx";
import { RoutineRun, type RunRead } from "../../chat/RoutineRun.tsx";
import { VoiceMessage } from "../../chat/Voice.tsx";
import { Named, WatchLine, WatchProposal } from "../../chat/Watch.tsx";
import { WorkingLine } from "../../chat/WorkingLine.tsx";
import { FileChip } from "../../components/Blob.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { SourceAgents, SourceLabels } from "../../components/SourceLink.tsx";
import { watchWords } from "../../lib/chat.ts";
import { Refused } from "../../lib/refusals.ts";
import { PLANNING } from "../connections/calendar.tsx";
import { ANA } from "../connections/contacts.tsx";
import { PLAN } from "../connections/drive.tsx";
import {
	ATLAS,
	ATTACHED,
	CHECK_RUN,
	DISCUSSION,
	ISSUE,
	MARA,
	OCTO,
	OTTO,
	PAGE,
	PHOTO,
	POSTER,
	PR,
	REPLY_VOICE,
	REPOSITORY,
	SANCHO,
	sampleFace,
	UNREADABLE,
	VOICE,
} from "../fixtures.ts";
import { FrameContext, Group, HeaderStage, Section } from "../stage.tsx";

/** Following an object from its card, refused: a first look that failed, in the daemon's words. */
const FOLLOW_REFUSED: Act = {
	id: "specimen-follow-refused",
	problem: "Couldn't follow it. It could not be read: GitHub didn't answer.",
	run: () => {},
};

/** The objects a watch's lines name, one of each kind banda ships can follow, drawn as the owner's references are. */
const EMAIL: EmailMessage = {
	from: "Ana García <ana@example.com>",
	to: "bandarra@example.com",
	subject: "The launch checklist",
	date: "Today · 10:24",
	snippet: "Three things before Friday…",
	body: "",
	unread: true,
	url: "https://mail.google.com/mail/u/0/#inbox/18f2a",
};
const THREAD: Messages = {
	title: "Re: quarterly planning",
	search: false,
	total: 3,
	messages: [],
	url: "https://mail.google.com/mail/u/0/#all/18e9c",
};
const SEARCH: Messages = {
	title: "from:boss is:unread",
	search: true,
	total: 14,
	messages: [],
	url: "https://mail.google.com/mail/u/0/#search/from%3Aboss%20is%3Aunread",
};
const RUN: CheckRun = {
	...CHECK_RUN,
	name: "ci",
	state: "running",
	step: undefined,
	took: undefined,
	log: undefined,
	url: "https://github.com/purrgrammer/banda/actions/runs/9921",
};
const FOLDER: DriveFile = {
	...PLAN,
	name: "Northstar",
	kind: "folder",
	mimeType: "application/vnd.google-apps.folder",
	description: "",
	url: "https://drive.google.com/drive/folders/1fOlDeR",
};
/** Each object by the name the daemon gives it (a Google object's is its id) and as it is drawn inline. */
const FOLLOWED = {
	pr: {
		name: "purrgrammer/banda #142",
		object: <ObjectLink object={{ ...PR, card: "pull-request" }} href={PR.url ?? ""} />,
	},
	issue: {
		name: "purrgrammer/banda #41",
		object: <ObjectLink object={{ ...ISSUE, card: "issue" }} href={ISSUE.url ?? ""} />,
	},
	check: {
		name: "purrgrammer/banda · check 7781",
		object: <ObjectLink object={{ ...CHECK_RUN, card: "check-run" }} href={CHECK_RUN.url ?? ""} />,
	},
	run: {
		name: "purrgrammer/banda · run 9921",
		object: <ObjectLink object={{ ...RUN, card: "check-run" }} href={RUN.url ?? ""} />,
	},
	// a notification is drawn as the thing it is about, never inline: its line names it
	notification: { name: "notification 2048" },
	repository: {
		name: "purrgrammer/banda",
		object: <ObjectLink object={{ ...REPOSITORY, card: "repository" }} href={REPOSITORY.url ?? ""} />,
	},
	discussion: {
		name: "purrgrammer/banda · discussion #52",
		object: <ObjectLink object={{ ...DISCUSSION, card: "discussion" }} href={DISCUSSION.url ?? ""} />,
	},
	email: { name: "18f2a", object: <ObjectLink object={{ ...EMAIL, card: "email" }} href={EMAIL.url ?? ""} /> },
	thread: {
		name: "conversation 18e9c",
		object: <ObjectLink object={{ ...THREAD, card: "messages" }} href={THREAD.url ?? ""} />,
	},
	search: {
		name: "mail matching from:boss is:unread",
		object: <ObjectLink object={{ ...SEARCH, card: "messages" }} href={SEARCH.url ?? ""} />,
	},
	event: {
		name: "cGxhbm5pbmc",
		object: <ObjectLink object={{ ...PLANNING, card: "event" }} href={PLANNING.url ?? ""} />,
	},
	file: { name: "1aBcD_eFgH-ijk", object: <ObjectLink object={{ ...PLAN, card: "file" }} href={PLAN.url ?? ""} /> },
	folder: {
		name: "folder 1fOlDeR",
		object: <ObjectLink object={{ ...FOLDER, card: "file" }} href={FOLDER.url ?? ""} />,
	},
	contact: { name: "c1234567890", object: <ObjectLink object={{ ...ANA, card: "contact" }} href={ANA.url ?? ""} /> },
};
const AT = (hour: number, minute: number) => new Date(2026, 10, 8, hour, minute).getTime();

/** A watch's line as the chat draws it: `changes` on `of`, with the words `watchWords` gives them. */
function saw(
	of: { readonly name: string; readonly object?: ReactNode },
	changes: readonly string[],
	time: string,
	more: { ended?: string; resumed?: true; gap?: true; burst?: number } = {},
) {
	return (
		<WatchLine
			name={of.name}
			object={of.object}
			ended={more.ended !== undefined}
			time={time}
			text={watchWords({ object: { key: "", ref: "", connection: "", service: "", name: of.name }, changes, ...more })}
		/>
	);
}

/** An agent's name too long for a phone's bubble. */
const LONG_NAME = "Ana María de la Vega Ortega Fernández Hidalgo";

function NativePrompts() {
	const [question, setQuestion] = useState<QuestionState>({ kind: "open" });
	const [approval, setApproval] = useState<"open" | "done" | "declined">("open");
	return (
		<Group label="Native prompts" className="flex-col items-start">
			<QuestionCard
				question="Which train works for you?"
				choices={["09:15", "11:30"]}
				state={question}
				onChoose={(answer) => setQuestion({ kind: "answered", answer })}
				onDismiss={() => setQuestion({ kind: "dismissed" })}
			/>
			<ApprovalCard
				bubble
				agent="Mara"
				what="Allow requests to calendar.example.com"
				verb="Allow"
				state={approval === "done" ? { kind: "done", words: "Allowed" } : { kind: approval }}
				onApprove={() => setApproval("done")}
				onDecline={() => setApproval("declined")}
			/>
		</Group>
	);
}

export function Parts() {
	return (
		<>
			<Section id="messages" note="Bubbles in runs; the owner's filled, an agent's framed.">
				<div className="flex max-w-2xl flex-col gap-4">
					<DaySeparator>Today</DaySeparator>
					<Run time="10:20">
						<Bubble>Can you look at flights to Lisbon for the long weekend? Mornings, window seat.</Bubble>
						<Bubble reaction="👍" copy="And ask @Atlas whether Friday is free.">
							And ask <Mention who={ATLAS} /> whether Friday is free.
						</Bubble>
						{/* a mention never breaks across lines; a name too long for the bubble ends in an ellipsis */}
						<Bubble copy="Loop in @Ana María de la Vega Ortega Fernández Hidalgo too.">
							Loop in <Mention who={{ id: "ana", face: sampleFace("sprout", "#56a875"), name: LONG_NAME }} /> too.
						</Bubble>
					</Run>
					<Run who={MARA} time="10:21">
						<Bubble>
							<p>On it. I'll check the three airlines you use and keep to €300.</p>
							<p>
								I asked <Mention who={ATLAS} /> about Friday.
							</p>
							{/* a mention near the end of a line moves to the next one whole, face and name together */}
							<p>
								Friday is clear for now, but before I book anything I want <Mention who={ATLAS} /> and{" "}
								<Mention who={{ id: "ana", face: sampleFace("sprout", "#56a875"), name: LONG_NAME }} /> to agree on the
								train back.
							</p>
						</Bubble>
					</Run>
					<UnreadDivider count={3} />
					<Run who={MARA} time="10:42" compact>
						<Bubble>Compact, on the phone: the face alone.</Bubble>
					</Run>
					<div className="flex justify-center">
						<JumpToLatest count={3} />
					</div>
				</div>
			</Section>
			<Section
				id="source-links"
				note="An icon identifies the source. An empty label uses its message or name. A link written before ids, by the app's own route, still opens."
			>
				<SourceLabels.Provider
					value={async (href) => ({
						label: href.includes("artifact")
							? "Lisbon itinerary"
							: href.startsWith("group:") || href.includes("/g/")
								? "Morning train confirmed"
								: "Take the 09:15 train",
					})}
				>
					<SourceAgents.Provider value={() => "mara"}>
						<Markdown>
							{
								"[Our decision](chat:3/42) · [Group discussion](group:7/12)\n\n[](chat:3/42) · [](group:7/12)\n\n[Our decision](#/a/mara?at=42) · [](#/g/7?at=12) · [](#/artifact/abcdef0123456789)"
							}
						</Markdown>
					</SourceAgents.Provider>
				</SourceLabels.Provider>
			</Section>
			<Section id="message-layout" note="Copy keeps its own space beside the words; headings keep theirs.">
				<Run time="10:42">
					<Bubble copy="Hi">Hi</Bubble>
				</Run>
				{[1, 2, 3].map((level) => {
					const text = `${"#".repeat(level)} First heading\n\nThe first heading starts at the message's top inset.\n\n${"#".repeat(level)} Next heading\n\nThis one keeps space above it.`;
					return (
						<Run key={level} who={MARA}>
							<Bubble copy={text}>
								<Markdown>{text}</Markdown>
							</Bubble>
						</Run>
					);
				})}
			</Section>
			<Section id="files" note="Every file previews: images zoom, a PDF shows its first page, a sheet its rows.">
				<Group label="Image · PDF · video" className="items-start">
					<ImageFile src={PHOTO} alt="coast.jpg" width={260} />
					<PdfFile
						file={{ name: "Booking terms.pdf", size: "1.2 MB" }}
						pages={12}
						title="Booking terms and conditions"
						lines={[
							"1. Who these terms are between",
							"These terms are between you and Alfama Stays, Rua dos Remédios 12, Lisbon.",
							"2. Your booking",
							"A booking is confirmed once paid in full.",
						]}
					/>
					<PdfFile file={{ name: "Scan.pdf", size: "3 MB" }} pages={1} />
					<VideoFile file={{ name: "street.mov", size: "18 MB" }} duration="0:42" poster={POSTER} />
					<PlainFile file={{ name: "backup.zip", size: "48 MB" }} />
					<FileChip name="notes.md" onRetry={() => {}} />
				</Group>
				<Group label="Document · sheet · code" className="items-start">
					<DocumentFile
						file={{ name: "Itinerary.md", size: "4 KB" }}
						lines={[
							"Friday: 9:15 to Lisbon, window 14A",
							"Hotel in Alfama, two nights",
							"Saturday: lunch with Inês",
							"Sunday: back at 18:40",
						]}
					/>
					<SheetFile
						file={{ name: "Flights.csv", size: "2 KB" }}
						total={214}
						rows={[
							["Flight", "Leaves", "Price"],
							["TP 1351", "9:15", "€214"],
							["FR 7211", "6:40", "€96"],
							["IB 3105", "11:05", "€288"],
						]}
					/>
					<CodeFile
						file={{ name: "fetch_prices.py", size: "1 KB" }}
						language="Python"
						highlightAs="python"
						code={
							'import httpx\n\ndef prices(route: str) -> list[float]:\n    r = httpx.get(f"https://api.example/{route}")\n    return [f["price"] for f in r.json()]'
						}
					/>
				</Group>
				<Group label="Audio" className="items-start">
					<AudioFile file={{ name: "call.m4a", size: "3 MB" }} duration="2:14" />
					<AudioFile file={{ name: "call.m4a", size: "3 MB" }} duration="0:51 / 2:14" playing />
				</Group>
			</Section>
			<Section
				id="voice"
				note="A voice message either way: yours transcribed and sent with its audio, an agent's answered aloud."
			>
				<div className="flex max-w-2xl flex-col gap-4">
					<Run time="10:20">
						<VoiceMessage mine duration="0:05" segments={VOICE} />
					</Run>
					<Run who={MARA} time="10:44">
						<VoiceMessage duration="0:04" segments={REPLY_VOICE} at={2} playing />
					</Run>
				</div>
			</Section>
			<Section id="cards" note="What an agent made, sees, asks, or hands you.">
				<div className="flex max-w-2xl flex-col gap-3">
					<ArtifactCard title="Lisbon long weekend" kind="Plan" version="3 versions · you edited the last" />
					<Group label="An artifact a message's words link: its icon and its title in the Library, opening it; no card">
						<p className="text-ui text-ink">
							The plan is in <ArtifactLink title="Lisbon long weekend" kind="Document" href="#/specimen" />, and the
							budget in{" "}
							<ArtifactLink
								title="A budget with a title long enough to be cut short on a phone"
								kind="Table"
								href="#/specimen"
							/>
							.
						</p>
						<p className="text-ui text-ink">
							Removed since: <ArtifactLink title="the old notes" kind="Artifact" unavailable />.
						</p>
					</Group>
					<Group label="An artifact that is an image: the image, as an attached one shows; a tap opens the artifact">
						<ArtifactImage src={PAGE} title="Lisbon coast" versions={3} onOpen={() => {}} />
						<ArtifactImage
							src={PAGE}
							title="A first sketch, with one version and a long title"
							versions={1}
							onOpen={() => {}}
						/>
					</Group>
					<ViewCard host="flights.example" title="Lisbon, Fri 14 Nov" shot={PAGE} />
					<Group label="After the browser closed: what it opened stays, where it happened">
						<Browsed pages={["https://en.wikipedia.org/wiki/Lisbon"]} />
						<Browsed
							pages={[
								"https://en.wikipedia.org/wiki/Braga",
								"https://en.wikipedia.org/wiki/Porto",
								"https://en.wikipedia.org/wiki/Coimbra",
							]}
						/>
					</Group>
					<QuestionCard
						question="Which flight should I book?"
						choices={["TP 1351 at 9:15", "IB 3105 at 11:05", "Neither"]}
					/>
					<QuestionCard
						question="Which flight should I book?"
						choices={[]}
						state={{ kind: "answered", answer: "TP 1351 at 9:15" }}
					/>
					<Group label="Open, with choices too long for a line: each wraps inside its button">
						<QuestionCard
							question="Which release notes should I quote?"
							choices={[
								"https://docs.example.test/releases/2026/november/very-long-path-segment-without-breaks/notes?tab=files",
								"opaque-ref-aVeryLongOpaqueTokenWithoutAnySpacesThatWouldOverflowTheCard_0123456789abcdef",
								"Neither",
							]}
							state={{ kind: "open" }}
						/>
					</Group>
					<Group label="Settled, each as it ended: answered in the chat, a long answer, no answer in time, stopped">
						<QuestionCard
							question="Where should the notes go?"
							choices={[]}
							state={{ kind: "answered", inChat: true }}
						/>
						<QuestionCard
							question="Which page has the fare rules?"
							choices={[]}
							state={{
								kind: "answered",
								answer: "https://www.flytap.com/en-pt/fare-rules/economy-discount-classic-plus-lisbon-porto-2026",
							}}
						/>
						<QuestionCard
							question="Should I hold the 9:15?"
							choices={[]}
							state={{ kind: "expired", words: "No answer in time" }}
						/>
						<QuestionCard
							question="Which seat?"
							choices={[]}
							state={{ kind: "cancelled", words: "Stopped before an answer" }}
						/>
					</Group>
					<SignInCard agent="Mara" site="flights.example" />
					<PullRequestCard pr={PR} />
					<PullRequestCard
						pr={{
							...PR,
							number: 35,
							state: "draft",
							title: "Routines wake in their agent's chat",
							checks: { passed: 6, failed: 1, running: 0 },
							reviews: "None yet",
							asOf: "9:12",
						}}
					/>
					{/* Follow from its menu, refused: the daemon's words beneath the card, the menu's button described by them */}
					<div className="flex flex-col gap-3">
						<PullRequestCard
							pr={PR}
							actions={
								<ObjectMenu
									name={PR.title}
									details={[["Read", "today 09:40"]]}
									follow={{ ends: ["merged", "closed"], onFollow: async () => {}, act: FOLLOW_REFUSED }}
								/>
							}
						/>
						<ActProblem act={FOLLOW_REFUSED} />
					</div>
				</div>
			</Section>
			<Section id="approvals" note="Native prompts appear in bubbles. Drafts with previews use cards.">
				<div className="flex max-w-2xl flex-col gap-3">
					<NativePrompts />
					<Group label="Allow → Approved · same card height" className="flex-col items-start">
						{(["open", "done"] as const).map((kind) => (
							<ApprovalCard
								key={kind}
								agent="Sancho"
								what="Use GitHub's label_write as @purrgrammer"
								verb="Allow"
								as="@purrgrammer on GitHub"
								state={kind === "open" ? { kind } : { kind, words: "Approved" }}
							/>
						))}
					</Group>
					<ApprovalCard
						agent="Octo"
						what="Comment on purrgrammer/banda #34"
						verb="Comment"
						as="@bandarra on GitHub"
						object={<PullRequestCard pr={PR} />}
						text={"Looks good to me. One nit: the routine card still says routine.\nOtherwise ready to merge."}
						scope="Don't ask again for this task"
						ask="specimen"
					/>
					<ApprovalCard
						agent="Mara"
						what="Send an email to Inês"
						verb="Send"
						text={"Hi Inês, we land Friday at 11:30. Lunch on Saturday?"}
						state={{ kind: "open", editing: true }}
					/>
					<ApprovalCard
						agent="Octo"
						what="Merge purrgrammer/banda #34"
						verb="Merge"
						as="@bandarra on GitHub"
						state={{ kind: "done", words: "Merged · 10:52" }}
					/>
					<Group
						label="Open, with a scope too long for a line: it wraps inside the card"
						className="flex-col items-start"
					>
						<ApprovalCard
							agent="Sancho"
							what="send a message to someone.with.a.really.long.address@subdomain.of.an.example-organisation.test"
							verb="Allow"
							scope="Send messages to someone.with.a.really.long.address@subdomain.of.an.example-organisation.test without asking until this task is done"
							ask="specimen"
							state={{ kind: "open" }}
						/>
					</Group>
					<Group label="Neither yes nor no: no answer in time, stopped before it ran" className="flex-col items-start">
						<ApprovalCard
							agent="Octo"
							what="Run npm run build && npm test && git push origin fix/quiet-hours"
							verb="Run"
							state={{ kind: "expired", words: "No answer in time; it did not run" }}
						/>
						<ApprovalCard
							agent="Octo"
							what="Comment on purrgrammer/banda #34"
							verb="Comment"
							as="@bandarra on GitHub"
							state={{ kind: "cancelled", words: "Stopped before your answer was used" }}
						/>
					</Group>
					<ApprovalCard
						agent="Mara"
						what="Book TP 1351 for €214"
						verb="Book"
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
						state={{ kind: "declined" }}
					/>
					<ApprovalCard
						agent="Mara"
						what="send a request from www.cp.pt to api-gateway.cp.pt/cp/services/travel-api/journeys"
						verb="Send"
						object={
							<>
								<Facts
									rows={[
										["sends › departureStationCode", "94-31039"],
										["sends › arrivalStationCode", "94-2006"],
										["sends › travelDate", "2026-12-12"],
										["sends › filters", "(3 fields)"],
									]}
								/>
								<Details
									rows={[
										["page", "www.cp.pt"],
										["method", "POST"],
										["address", "https://api-gateway.cp.pt/cp/services/travel-api/journeys"],
										[
											"headers",
											[
												"Origin: https://www.cp.pt",
												"Content-Type: application/json",
												"x-api-key: ca39… (32 characters)",
												"x-cp-connect-id: 5f0e… (36 characters)",
												"x-cp-connect-secret: hidden (12 characters)",
											].join("\n"),
										],
										[
											"body",
											'{"departureStationCode":"94-31039","arrivalStationCode":"94-2006","travelDate":"2026-12-12","filters":{"class":2,"adults":1,"children":0}}',
										],
									]}
								/>
							</>
						}
					/>
					<ApprovalCard
						agent="Octo"
						what="Push 3 files to purrgrammer/banda"
						verb="Push"
						as="@bandarra on GitHub"
						object={
							<>
								<Facts
									rows={[
										["branch", "routines-in-chat"],
										["message", "feat: routines wake in their agent's chat"],
									]}
								/>
								<FileChanges
									files={[
										{
											path: "src/core/routines.ts",
											content: 'export function wake(routine: string) {\n\treturn "woke " + routine;\n}\n',
											lines: 3,
										},
										{ path: "src/core/routines.test.ts", content: 'import { wake } from "./routines.ts";\n', lines: 1 },
										{ path: "README.md", content: "# banda\n\nRoutines wake in chat.\n", lines: 3 },
									]}
								/>
							</>
						}
					/>
					<ApprovalCard
						agent="Sancho"
						what="Create an issue on purrgrammer/banda"
						verb="Create"
						as="@purrgrammer on GitHub"
						object={<Facts rows={[["title", "Approval cards say a tool's name as a verb"]]} />}
						text={"The card for issue_write read “issue write” and its button said “Issue”."}
						scope="Create an issue on purrgrammer/banda as @purrgrammer without asking until this task is done"
						ask="specimen"
					/>
					<ApprovalCard
						agent="Sancho"
						what="Use GitHub's label_write as @purrgrammer"
						verb="Allow"
						as="@purrgrammer on GitHub"
						object={
							<Facts
								rows={[
									["method", "create"],
									["name", "needs-review"],
								]}
							/>
						}
						scope="Use GitHub's label_write as @purrgrammer without asking until this task is done"
						ask="specimen"
					/>
					<ChangeCard
						agent="Mara"
						what="its personality"
						after={
							"Warm and brief. Plans trips for the family, keeps to the budget, prefers morning flights and window seats, and asks before booking."
						}
						before={"Warm and brief. Plans trips for the family and asks before booking."}
					/>
				</div>
			</Section>
			<Section
				id="working"
				note="At the foot of the feed for as long as agents work: their faces, and what they do now in words: what the running tool does, Thinking…, or Working… when nothing says more. The words stay for the whole of the work, after what the agent showed too. A tap opens the activity. The header says nothing of the work."
			>
				<Group label="A chat with one agent">
					<div className="flex max-w-xl flex-col gap-3">
						<Run time="10:41">
							<Bubble mine>Which train should I take to Madrid on Saturday?</Bubble>
						</Run>
						<WorkingLine who={[OCTO]} onOpen={() => {}} />
					</div>
				</Group>
				<Group label="What the running tool does">
					<div className="flex max-w-xl flex-col gap-3">
						<WorkingLine who={[OCTO]} text="Reading timetable.md…" onOpen={() => {}} />
						<WorkingLine who={[OCTO]} text="Running a command…" onOpen={() => {}} />
						<WorkingLine who={[OCTO]} text="Thinking…" thinking onOpen={() => {}} />
					</div>
				</Group>
				<Group label="It said something and works on: the words stay">
					<div className="flex max-w-xl flex-col gap-3">
						<Run time="10:41">
							<Bubble mine>Which train should I take to Madrid on Saturday?</Bubble>
						</Run>
						<Run who={OCTO} compact time="10:42">
							<Bubble>The 9:15 is direct. Checking the way back.</Bubble>
						</Run>
						<WorkingLine who={[OCTO]} text="Using its browser…" onOpen={() => {}} />
					</div>
				</Group>
				<Group label="A group: one member at work">
					<WorkingLine who={[MARA]} onOpen={() => {}} />
				</Group>
				<Group label="Two members">
					<WorkingLine who={[MARA, SANCHO]} onOpen={() => {}} />
				</Group>
				<Group label="Three members">
					<WorkingLine who={[MARA, SANCHO, OCTO]} onOpen={() => {}} />
				</Group>
				<Group label="Five members: three faces and a count">
					<WorkingLine who={[MARA, SANCHO, OCTO, ATLAS, OTTO]} onOpen={() => {}} />
				</Group>
				<Group label="At phone width">
					<div className="flex w-full max-w-[390px] flex-col gap-3 rounded-card border border-line-soft bg-paper p-4">
						<Run time="10:05">
							<Bubble mine>
								<Mention who={MARA} /> book the 9:15. <Mention who={SANCHO} /> add it to my calendar.
							</Bubble>
						</Run>
						<WorkingLine who={[MARA, SANCHO]} onOpen={() => {}} />
					</div>
				</Group>
				<Group label="At phone width: a long file name ends in an ellipsis">
					<div className="flex w-full max-w-[390px] flex-col gap-3 rounded-card border border-line-soft bg-paper p-4">
						<WorkingLine
							who={[OCTO]}
							text="Writing quarterly-figures-with-a-very-long-name-2026.xlsx…"
							onOpen={() => {}}
						/>
					</div>
				</Group>
				<Group label="The chat title while work appears in the feed">
					<HeaderStage>
						<Header name="Octo" face={OCTO.face} />
					</HeaderStage>
				</Group>
			</Section>
			<Section id="lines" note="What no one said: a routine ran, a sign-in to finish, a failure, a run you stopped.">
				<div className="flex flex-col gap-3">
					<Line icon={CalendarClockIcon} time="8:00">
						Morning brief ran
					</Line>
					<Line icon={KeyRoundIcon} action={{ label: "Finish" }}>
						GitHub sign-in isn't finished
					</Line>
					<Line icon={CircleAlertIcon} tone="danger" action={{ label: "Try again" }}>
						Your message didn't reach Mara
					</Line>
					<Line icon={CircleAlertIcon} tone="danger" action={{ label: "Try again" }}>
						Mara didn't answer
					</Line>
					<Line icon={CircleAlertIcon} tone="danger" action={{ label: "Try again" }}>
						Mara's message didn't reach you
					</Line>
					<Line icon={SquareIcon}>Stopped. Send a message to go on.</Line>
				</div>
			</Section>
			<Section
				id="routine-items"
				note="An agent's routine waits for you as its card; once answered, and each time it runs, it is a line."
			>
				<div className="flex max-w-2xl flex-col gap-3">
					<RoutineProposal
						routine={{
							agent: "Atlas",
							title: "Morning brief",
							kind: "new",
							when: "Weekdays at 08:00",
							next: ["Thu 08:00", "Fri 08:00", "Mon 08:00"],
							ask: "Tell me what is on my plate today: meetings, deadlines, and anything waiting on me.",
							schedule: "cron 0 8 * * 1-5",
						}}
						onAllow={async () => {}}
						onDecline={async () => {}}
					/>
					<RoutineProposal
						routine={{
							agent: "Octo",
							title: "PR watch",
							kind: "changed",
							when: "Every 2 hours",
							next: ["10:00", "12:00"],
							ask: "Check my open pull requests and tell me only when one needs me.",
						}}
					/>
					<RoutineProposal
						routine={{ agent: "Sancho", title: "Portugal fun fact", kind: "removed", when: "", next: [], ask: "" }}
					/>
					{/* its file renamed by hand: allowed as a move, it is the routine it was, its runs and history kept */}
					<RoutineProposal
						routine={{
							agent: "Atlas",
							title: "Weekday brief",
							kind: "moved",
							was: "Morning brief",
							when: "Weekdays at 08:00",
							next: [],
							ask: "Tell me what is on my plate today: meetings, deadlines, and anything waiting on me.",
						}}
						onAllow={async () => {}}
						onDecline={async () => {}}
					/>
					{/* written in one agent's chat into another's folder: it runs as that other agent, and says so */}
					<RoutineProposal
						routine={{
							agent: "Curro",
							runsAs: "Sancho",
							title: "Probe",
							kind: "new",
							when: "Mondays at 06:00",
							next: ["Mon 06:00"],
							ask: "Check the inbox and say what needs the owner.",
						}}
						onAllow={async () => {}}
						onDecline={async () => {}}
					/>
					{/* its own routine beside a shared one of the same name that also wakes it: both run */}
					<RoutineProposal
						routine={{
							agent: "Curro",
							twin: "shared",
							title: "Weekly summary draft",
							kind: "new",
							when: "Every day at 09:30, Madrid time",
							next: ["Tomorrow 09:30"],
							ask: "Draft the weekly summary.",
						}}
						onAllow={async () => {}}
						onDecline={async () => {}}
					/>
					{/* the daemon refused the answer: the card says why and keeps its buttons; stale and gone read apart */}
					<RoutineProposal
						routine={{
							agent: "Atlas",
							title: "Morning brief",
							kind: "new",
							when: "Weekdays at 08:00",
							next: ["Thu 08:00", "Fri 08:00", "Mon 08:00"],
							ask: "Tell me what is on my plate today.",
							schedule: "cron 0 8 * * 1-5",
						}}
						problem="Couldn't set it up. Agents/atlas/routines/morning-brief.md changed since you saw it: look again"
						onAllow={async () => {}}
						onDecline={async () => {}}
					/>
					<RoutineProposal
						routine={{ agent: "Sancho", title: "Portugal fun fact", kind: "removed", when: "", next: [], ask: "" }}
						problem="Couldn't stop it. There is no routine sancho/portugal-fun-fact: it is gone from the box and the store"
						onAllow={async () => {}}
						onDecline={async () => {}}
					/>
					<Line icon={CalendarClockIcon}>Setting up Morning brief…</Line>
					<Line icon={CalendarClockIcon}>Morning brief set up · weekdays at 08:00</Line>
					<Line icon={CalendarXIcon}>Lisbon weekday weather not set up</Line>
					<Line icon={CalendarXIcon}>Portugal fun fact stopped</Line>
					<Line icon={CalendarCheckIcon} time="19:50">
						PR 142 check · done: PR #142 merged this morning.
					</Line>
					<Line icon={CalendarClockIcon} time="08:00">
						Morning brief ran
					</Line>
				</div>
			</Section>
			<Section
				id="routine-run"
				note="A run's line opens its own conversation beneath it, in a box: read only when you open it, and the same parts the chat draws. The routine's name alone opens the routine."
			>
				<div className="flex flex-col gap-6">
					<Group label="Closed: a run that said something, your own Run now, one still going">
						<div className="flex w-full flex-col gap-3">
							<RunSpecimen words="Morning brief ran" time="8:00" />
							<RunSpecimen words="You ran Morning brief" time="12:14" />
							<RunSpecimen words="Running Morning brief…" working />
						</div>
					</Group>
					<Group label="Open it: nothing was read before; it reads, then shows (try it)">
						<RunSpecimen words="Morning brief ran" time="8:00" lazy />
					</Group>
					<Group label="Reading">
						<RunSpecimen words="Morning brief ran" time="8:00" open run="reading" />
					</Group>
					<Group label="Read: the routine's words as your message, then what it sent; its activity opens from the message, as in a chat">
						<RunSpecimen words="Morning brief ran" time="8:00" open />
					</Group>
					<Group label="Still running: the working line says what it does, and opens its activity">
						<RunSpecimen words="Running Morning brief…" working open />
					</Group>
					<Group label="A run that had nothing to say: the line opens its activity">
						<RunSpecimen words="You ran Morning brief" time="12:14" open quiet />
					</Group>
					<Group label="An older run, from before runs had a conversation of their own">
						<RunSpecimen
							words="Morning brief ran"
							time="8:00"
							open
							run={{ none: "This run worked here in the chat: what it did is around this line" }}
						/>
					</Group>
					<Group label="Could not be read">
						<RunSpecimen words="Morning brief ran" time="8:00" open run={{ failed: "The run could not be loaded" }} />
					</Group>
				</div>
			</Section>
			<Section
				id="watch-items"
				note="Each change a kind's rules say matters is a line in the chat's own voice, the object drawn as your own references are; the eyes mark following and its end, nothing else. One line of each kind banda ships can follow."
			>
				<div className="flex max-w-2xl flex-col gap-5">
					<div className="flex flex-col gap-3">
						<WatchProposal
							watch={{
								agent: "Mara",
								title: "purrgrammer/banda #142",
								object: <Named>{FOLLOWED.pr.object}</Named>,
								kind: "new",
								until: "merged",
								account: "@bandarra",
								ask: "Tell me when it is approved or a check fails. If Ana asks for changes, summarise what she wants.",
							}}
						/>
						{/* press Follow it: the daemon refuses (its first look failed), and the card says why beside its buttons */}
						<WatchProposal
							watch={{
								agent: "Mara",
								title: "acme/banda #150",
								kind: "new",
								until: "merged",
								account: "@bandarra",
								ask: "Tell me when it merges.",
							}}
							onAllow={() => Promise.reject(new Refused("it could not be read: GitHub did not answer", 502))}
							onDecline={() => Promise.resolve()}
						/>
						{/* a change to follow what its connection cannot read: no one can allow it, so the card says why once,
						    in place of what it does, and offers only Don't */}
						<WatchProposal
							watch={{
								agent: "Mara",
								title: "acme/banda · Release run 20",
								kind: "changed",
								until: "it ends",
								account: "@bandarra",
								ask: "Tell me if the run fails, and why.",
								unreadable: UNREADABLE.refused,
							}}
							onDecline={() => Promise.resolve()}
						/>
						<WatchProposal
							watch={{
								agent: "Mara",
								title: "purrgrammer/banda #142",
								object: <Named>{FOLLOWED.pr.object}</Named>,
								kind: "changed",
								until: "merged",
								account: "@bandarra",
								wakesADay: 6,
								ask: "Tell me when it is approved or a check fails.",
							}}
						/>
						{/* a shared watch from before agents had folders, asked for in Otto's chat: it wakes Mara, and her own
						    follows the same pull request too */}
						<WatchProposal
							watch={{
								agent: "Otto",
								runsAs: "Mara",
								shared: true,
								twin: true,
								title: "purrgrammer/banda #142",
								object: <Named>{FOLLOWED.pr.object}</Named>,
								kind: "changed",
								until: "merged",
								account: "@bandarra",
								ask: "Tell me when it is approved.",
							}}
						/>
						<Line icon={EyeIcon}>
							Mara followed <Named>{FOLLOWED.pr.object}</Named>
						</Line>
						<Line icon={EyeOffIcon}>Mara isn't following purrgrammer/banda #150</Line>
						<Line icon={EyeIcon} tone="danger">
							Mara couldn't follow it: no connection you have recognises that link
						</Line>
					</div>
					<Group label="GitHub" className="flex-col items-stretch">
						{saw(FOLLOWED.pr, ["ana approved", "lint failed"], "09:10")}
						<PullRequestCard pr={{ ...PR, checks: { passed: 2, failed: 1, running: 0 }, reviews: "Approved by ana" }} />
						{saw(FOLLOWED.pr, ["ana requested changes", "bob commented", "lint failed"], "10:02", {
							burst: AT(9, 58),
						})}
						{saw(FOLLOWED.pr, ["checks finished"], "10:40")}
						{saw(FOLLOWED.pr, ["lint failed", "ana commented"], "11:30", { resumed: true })}
						{saw(FOLLOWED.pr, ["lint failed"], "12:05", { gap: true })}
						{saw(FOLLOWED.pr, ["merged"], "17:02", { ended: "merged" })}
						{saw(FOLLOWED.issue, ["bob commented", "labelled bug"], "11:15")}
						{saw(FOLLOWED.issue, ["assigned to bandarra"], "11:20")}
						{saw(FOLLOWED.issue, ["closed"], "16:48", { ended: "closed" })}
						{saw(FOLLOWED.check, ["failed"], "09:31", { ended: "completed" })}
						{saw(FOLLOWED.run, ["a job failed"], "09:33")}
						{saw(FOLLOWED.run, ["succeeded"], "09:52", { ended: "completed" })}
						{saw(FOLLOWED.notification, ["new comment"], "10:05")}
						{saw(FOLLOWED.notification, [], "10:30", { ended: "read" })}
						{saw(
							FOLLOWED.repository,
							["ana-k opened #143: Follow a repository's releases", "released v0.1.0-alpha.6"],
							"08:40",
						)}
						{saw(FOLLOWED.repository, ["new commits on the default branch"], "09:05")}
						{saw(FOLLOWED.discussion, ["ana commented"], "13:40")}
						{saw(FOLLOWED.discussion, ["new reply (author not known)"], "14:12")}
						{saw(FOLLOWED.discussion, ["answered"], "15:30", { ended: "answered" })}
					</Group>
					<Group label="Gmail" className="flex-col items-stretch">
						{saw(FOLLOWED.email, ["starred"], "10:26")}
						{saw(FOLLOWED.email, [], "10:41", { ended: "read" })}
						{saw(FOLLOWED.thread, ["Mira from Northstar <mira@northstar.example> replied"], "16:42")}
						{saw(FOLLOWED.thread, ["archived"], "17:10")}
						{saw(FOLLOWED.search, ["Inês Duarte <ines@example.com>: Numbers for Thursday's review"], "11:02")}
					</Group>
					<Group label="Calendar" className="flex-col items-stretch">
						{saw(FOLLOWED.event, ["Mira accepted", "Teo declined"], "09:20")}
						{saw(FOLLOWED.event, ["location: Northstar HQ, 4th floor", "Bo Lindqvist invited"], "12:00")}
						{saw(FOLLOWED.event, ["cancelled"], "18:05", { ended: "cancelled" })}
					</Group>
					<Group label="Drive" className="flex-col items-stretch">
						{saw(FOLLOWED.file, ["Ana García edited it"], "16:42")}
						{saw(FOLLOWED.file, ["renamed: Q1 rollout plan v2", "shared with Teo Ruiz"], "16:50")}
						{saw(FOLLOWED.file, ["trashed"], "18:30", { ended: "trashed" })}
						{saw(FOLLOWED.folder, ["new file: Q1 budget"], "13:15")}
					</Group>
					<Group label="Contacts" className="flex-col items-stretch">
						{saw(FOLLOWED.contact, ["new phone +34 611 111 111", "now at Aurora", "title: Lead"], "08:02")}
					</Group>
					<Group label="Health" className="flex-col items-stretch">
						<Line icon={CircleAlertIcon} tone="danger" time="13:10">
							purrgrammer/banda #98 · can't reach GitHub since 12:10 · GitHub did not answer
						</Line>
						<Line icon={CircleAlertIcon} tone="danger" time="15:40">
							purrgrammer/banda #120 · paused: it woke 24 times today, the most it may. Resume it in the panel
						</Line>
					</Group>
				</div>
			</Section>
			<Section
				id="feed-lines"
				note="Memory, work done within a permission, a refusal, a change to the band's files; one quiet line each."
			>
				<div className="flex max-w-2xl flex-col gap-3">
					<Line icon={BrainIcon}>Remembered: your sister Ana lives in Lisbon; her birthday is 12 December</Line>
					<Line icon={BrainIcon}>Forgot: you prefer aisle seats</Line>
					<Line icon={ShieldCheckIcon}>Commented on purrgrammer/banda #34, as you allowed for this task</Line>
					<Line icon={CircleAlertIcon} tone="danger">
						Not done: that site is not on the list your computer may reach
					</Line>
					<Line icon={FilePenIcon}>Allowed: the routine Morning briefing</Line>
					<Line icon={FileXIcon}>Not allowed: a change to Mara's file</Line>
					<ApprovalCard
						agent="Octo"
						what="set up a routine: Morning briefing"
						verb="Allow"
						object={<Facts rows={[["What it does", "Summarises the day's mail at nine"]]} />}
					/>
				</div>
			</Section>
			<Section
				id="composer"
				note="Words, files and a voice message, the same while the agent works: what is sent shows at once. Send is off until there is something to send. The last one keeps its draft across a reload."
			>
				<div className="flex max-w-2xl flex-col gap-5">
					<Composer to="Mara" />
					<Composer to="Mara" files={ATTACHED} draft="Here are the photos and the terms. Which hotel is closer?" />
					<Composer to="Octo" draft="Also check the 10:40, it might be cheaper." />
					<Composer to="Mara" state="recording" />
					<Composer to="Trip" group />
					<div className="flex justify-center">
						<WaitingPill ask="book the 9:15 to Lisbon?" />
					</div>
					<SteerComposer />
				</div>
			</Section>
			<Section id="object-in-chat" note="A link the daemon knows unfurls beneath the words.">
				<div className="flex max-w-2xl flex-col gap-2">
					<Run who={OCTO} time="10:31">
						<Bubble>CI is green again on github.com/purrgrammer/banda/pull/34.</Bubble>
						<PullRequestCard pr={PR} />
					</Run>
				</div>
			</Section>
		</>
	);
}

/** A composer while Octo works, live: what is sent goes in the queue (listed under it), and its draft is kept. */
function SteerComposer() {
	const scheme = useContext(FrameContext);
	const [sent, setSent] = useState<readonly string[]>([]);
	return (
		<div id="composer-steer" className="flex flex-col gap-2">
			<Composer
				to="Octo"
				keep={`specimen:steer:${scheme}`}
				onSend={async (text, files) => {
					// on its way a moment, as over a network: words written meanwhile stay in the composer
					await new Promise((resolve) => setTimeout(resolve, 600));
					setSent((was) => [...was, [text, ...files.map((file) => file.name)].filter(Boolean).join(" + ")]);
				}}
			/>
			<ul data-sent className="px-3 text-meta text-ink-2">
				{sent.map((each, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a fixture's log, appended only
					<li key={index}>Sent: {each}</li>
				))}
			</ul>
		</div>
	);
}

/** A run's line with its conversation, as the feed will draw it; `lazy` reads only once opened, as the app does. */
function RunSpecimen({
	words,
	time,
	working = false,
	open: opened = false,
	run: given,
	lazy = false,
	quiet = false,
}: {
	words: string;
	time?: string;
	working?: boolean;
	open?: boolean;
	run?: RunRead;
	lazy?: boolean;
	quiet?: boolean;
}) {
	const [open, setOpen] = useState(opened);
	const [read, setRead] = useState<RunRead>(given ?? (lazy ? "reading" : "read"));
	return (
		<RoutineRun
			words={words}
			name="Morning brief"
			onRoutine={() => {}}
			time={time}
			working={working}
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (next && lazy && read === "reading") setTimeout(() => setRead("read"), 900);
			}}
			run={read}
			onTryAgain={() => setRead("read")}
		>
			{/* the routine's own words open its run as the owner's message: they are what the owner asks each time */}
			<Run time={time}>
				<Bubble>Tell me what matters today, in five lines. Skip anything that can wait.</Bubble>
			</Run>
			{/* its work is inspected as a chat's is: the working line, or the message's own action, opens the activity */}
			{quiet ? (
				<Line className="px-0" onClick={() => {}}>
					It sent nothing: nothing was worth your attention
				</Line>
			) : working ? (
				<WorkingLine who={[MARA]} text="Reading timetable.md…" onOpen={() => {}} />
			) : (
				<Run who={MARA} time={time} compact>
					<Bubble
						copy="Two things today: the Lisbon flight leaves at 9:40, and Ana moved the review to 16:00."
						onActivity={() => {}}
					>
						<p>Two things today: the Lisbon flight leaves at 9:40, and Ana moved the review to 16:00.</p>
					</Bubble>
				</Run>
			)}
		</RoutineRun>
	);
}
