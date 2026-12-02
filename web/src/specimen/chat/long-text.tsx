/**
 * Long text, folded: an email, a Slack message and quote, a file's description and a harness's words, each short and
 * long, and an event's description. A short one shows whole with no button; a long one stands at its fold, fading out, with "Read more".
 */
import { HarnessTranscript } from "../../chat/Harness.tsx";
import { EmailCard, EventCard, FileCard, type Messages, MessagesCard } from "../../chat/Object.tsx";

type Message = Messages["messages"][number];

import { PLANNING } from "../connections/calendar.tsx";
import { PLAN } from "../connections/drive.tsx";
import { SLACK_THREAD } from "../connections/slack.tsx";
import { Group, Section } from "../stage.tsx";

const [FIRST, SECOND, THIRD] = SLACK_THREAD.messages as [Message, Message, Message];

const LONG_EMAIL = [
	"Hi Bandarra,",
	"",
	"Following up on Thursday's planning call, here is everything we agreed, in the order teams move.",
	"",
	"1. Copy. Ana confirms the final launch copy with legal by Monday noon; anything later slips the whole week.",
	"2. Rollout. Teo turns the flag on for 5% of accounts on Tuesday, 25% on Wednesday and everyone on Thursday, if the error rate stays under the line we set.",
	"3. Support. Inês briefs the support team on Monday afternoon and shares the macro for the three questions we expect.",
	"4. Billing. Nothing changes for existing plans; new plans start at the next renewal, never mid-cycle.",
	"5. Partners. Olga tells the partner API team on Tuesday, once the first 5% is healthy.",
	"",
	"Open questions: who owns the status page during the rollout, and whether the Friday retro moves to Monday.",
	"",
	"The spreadsheet with dates and owners is attached; the doc with the reasoning is linked from it.",
	"",
	"Thanks,",
	"Mira",
].join("\n");

const LONG_SLACK =
	"Quick summary of where the release stands, since a few of you asked in DMs:\n" +
	"- the migration ran clean on staging twice, about 14 minutes each\n" +
	"- the API change is behind the flag and off everywhere\n" +
	"- docs are drafted but not reviewed; Ana is on it this afternoon\n" +
	"- the mobile build is waiting on the store review, which usually takes a day\n" +
	"- we still need someone on call Thursday night\n" +
	"- and the changelog needs a line for the partner API\n" +
	"- the status page owner for the rollout is still open\n" +
	"- and the retro may move to Monday\n" +
	"If nothing moves by tomorrow noon we ship Thursday as planned, cc @ana";

const LONG_QUOTE =
	"> The partner API stays backwards compatible for the whole quarter, and any breaking change waits for the next major version, announced at least six weeks ahead in the developer changelog and by email to every partner's technical contact.\n" +
	"> Deprecated endpoints keep answering for two more quarters after that, with a warning header, and the partner dashboard lists every call that still uses one, so nobody learns about a removal from an outage.";

const LONG_DESCRIPTION = Array.from(
	{ length: 4 },
	() =>
		"Dates, owners and the order teams move in, with the reasoning behind each date and what slips if one does. Read before the planning call, and leave comments on the dates rather than in the chat.",
).join("\n\n");

export function LongTextSection() {
	return (
		<Section
			id="long-text"
			note="A long preview stops at its fold and fades out; Read more opens the rest in place and Show less folds it again. A short one has no button."
		>
			<Group label="An email, short and long" className="flex-col flex-nowrap items-stretch">
				<div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2" data-specimen="email">
					<EmailCard
						message={{
							from: "Ana García <ana@example.com>",
							to: "bandarra@example.com",
							subject: "Lunch?",
							date: "Today · 12:02",
							snippet: "Free at one?",
							body: "Free at one? The usual place.",
							unread: true,
						}}
					/>
					<EmailCard
						message={{
							from: "Mira from Northstar <mira@northstar.example>",
							to: "bandarra@example.com",
							subject: "Re: quarterly planning, everything we agreed",
							date: "Yesterday · 16:42",
							snippet: "Following up on Thursday's planning call…",
							body: LONG_EMAIL,
							unread: false,
						}}
					/>
				</div>
			</Group>
			<Group label="A Slack thread with a long message and a long quote" className="flex-col flex-nowrap items-stretch">
				<div className="min-w-0 max-w-xl" data-specimen="slack">
					<MessagesCard
						list={{
							...SLACK_THREAD,
							total: 3,
							messages: [
								{
									...FIRST,
									id: "long-1",
									text: LONG_SLACK,
									mentions: [{ name: "@ana", url: "https://acme.slack.com/team/U0ANA" }],
								},
								{ ...SECOND, id: "long-2", text: `${LONG_QUOTE}\nAgreed with the above.` },
								{ ...THIRD, id: "short-3", text: "Sounds good" },
							],
						}}
					/>
				</div>
			</Group>
			<Group label="A file's description, short and long" className="flex-col flex-nowrap items-stretch">
				<div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2" data-specimen="drive">
					<FileCard file={PLAN} />
					<FileCard file={{ ...PLAN, name: "Q1 rollout plan, annotated", description: LONG_DESCRIPTION }} />
				</div>
			</Group>
			<Group label="An event's description, short and long" className="flex-col flex-nowrap items-stretch">
				<div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2" data-specimen="event">
					<EventCard event={PLANNING} />
					<EventCard event={{ ...PLANNING, description: `${PLANNING.description}\n\n${LONG_EMAIL}` }} />
				</div>
			</Group>
			<Group label="A harness's words: what was asked, at three lines" className="flex-col flex-nowrap items-stretch">
				<div className="min-w-0 max-w-xl" data-specimen="harness">
					<HarnessTranscript
						session={{
							harness: "Claude Code",
							folder: "~/sancho",
							state: "done",
							elapsed: "4:12",
							steps: [{ kind: "asked", text: LONG_SLACK }],
						}}
					/>
				</div>
			</Group>
		</Section>
	);
}
