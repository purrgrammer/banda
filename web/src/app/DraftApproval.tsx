/** One approval view for direct chats and groups: the daemon's verb, account, stored facts and editable bytes. */

import { type ReactNode, useEffect, useState } from "react";
import { FieldGroup } from "@/components/ui/field";
import { ApprovalCard, type ApprovalState, Details, Facts, HostsWarning } from "../chat/Approval.tsx";
import { EditableText } from "../chat/EditableText.tsx";
import { FileChanges } from "../chat/FileChanges.tsx";
import { type Ask, answerWait, blobFile } from "../lib/api.ts";
import { attempt } from "../lib/attempt.ts";
import { argList, draftParts, type HeldFile, isHeldFile, wildcardWarning } from "../lib/chat.ts";
import { fileChanges } from "../lib/file-changes.ts";
import { scopeOf, scopesOf } from "../lib/permissions.ts";
import { sizeOf } from "../lib/size.ts";
import { CONTACT_DRAFT, ContactDraftPreview } from "./ContactDraftPreview.tsx";
import { DRIVE_DRAFT, DriveDraftPreview } from "./DriveDraftPreview.tsx";
import { EmailDraftPreview } from "./EmailDraftPreview.tsx";
import { CALENDAR_DRAFT, EventDraftPreview, eventDraftWhat } from "./EventDraftPreview.tsx";
import { ObjectPreviews } from "./Objects.tsx";
import { SLACK_DRAFT, SLACK_REACTION, SlackDraftPreview, SlackReactionPreview } from "./SlackDraftPreview.tsx";

type Props = {
	chat: number;
	agent: { readonly id?: string | undefined; readonly name: string };
	ask: Extract<Ask, { type: "approval" }>;
	label: string;
	wait?: string | undefined;
	state?: ApprovalState | undefined;
	/** The object the draft acts on, drawn already (the specimen's), instead of read from the daemon. */
	drawn?: ReactNode;
	/**
	 * Approved as the owner edited it, what the agent drafted: `ask` holds what ran, and each field the owner changed
	 * says so against this.
	 */
	drafted?: { readonly [arg: string]: unknown } | undefined;
};

/** The text arguments that are one line: a title, a commit's title. */
const TITLES = new Set(["title", "commit_title", "subject"]);

/**
 * A text argument as the card names it: a body is what will be sent, or a description beside a title (a pull request,
 * an issue); any other its name in words.
 */
function fieldLabel(name: string, fields: readonly string[]): string {
	if (name === "body") return fields.includes("title") ? "Description" : "What will be sent";
	const words = name.replaceAll("_", " ");
	return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/**
 * What the owner does on a card (the scope ticked, the text edited) is that ask's alone: a card is drawn afresh for
 * each Wait, so another ask in the same place of the feed never starts with the last one's tick.
 */
export function DraftApproval(props: Props) {
	return <Draft key={props.wait ?? "answered"} {...props} />;
}

function Draft({ chat, agent, ask, label, wait, state, drawn, drafted }: Props) {
	const [edits, setEdits] = useState<Record<string, string>>({});
	const [busy, setBusy] = useState(false);
	const interrupted = ask.interrupted === true;
	const readOnly = wait === undefined || interrupted;
	const { fields, rest, details } = draftParts(ask);
	const changes = fileChanges(rest);
	// a file a change sends, as its draft names it (a chat's file by sha): drawn as the file, not as its fields
	const held = Object.entries(changes.rest).filter((entry): entry is [string, HeldFile] => isHeldFile(entry[1]));
	const facts = argList(
		Object.fromEntries(Object.entries(changes.rest).filter(([key]) => !held.some(([name]) => name === key))),
	);
	const emailDraft = ask.tool === "gmail__send_message" && !interrupted;
	const emailRecipient = emailDraft
		? (edits.to ?? (typeof ask.args.to === "string" ? ask.args.to : "the chosen recipient"))
		: undefined;
	const eventDraft = CALENDAR_DRAFT.test(ask.tool) && !interrupted;
	const contactDraft = CONTACT_DRAFT.test(ask.tool) && !interrupted;
	const slackDraft = SLACK_DRAFT.test(ask.tool) && !interrupted;
	const slackReaction = SLACK_REACTION.test(ask.tool) && !interrupted;
	const what =
		emailRecipient !== undefined
			? `Send email to ${emailRecipient}`
			: eventDraft && ask.tool.endsWith("__create_event")
				? eventDraftWhat(ask.args, edits)
				: label;
	const driveDraft = DRIVE_DRAFT.test(ask.tool) && !interrupted;
	const preview = emailDraft || eventDraft || contactDraft || slackDraft;
	const bubble =
		!interrupted &&
		!ask.tool.includes("__") &&
		ask.on === undefined &&
		drawn === undefined &&
		changes.files.length === 0 &&
		details.length === 0 &&
		(fields.length === 0 || ask.tool === "ask_hosts");
	// the daemon's verb, where the effect has one of its own; never a word of the label, which may be a tool's name
	const verb = interrupted ? "Retry" : (ask.verb ?? "Allow");
	const scope = !interrupted && ask.floor === undefined ? scopesOf(ask)[0] : undefined;
	const asAgent = agent.id === undefined ? undefined : { id: agent.id, name: agent.name };
	return (
		<ApprovalCard
			bubble={bubble}
			agent={agent.name}
			what={what}
			verb={verb}
			declineLabel={interrupted ? "Skip" : undefined}
			as={ask.as}
			state={state ?? { kind: "open" }}
			scope={scope?.words}
			object={
				<>
					{interrupted ? (
						<p className="text-body text-ink">
							The earlier attempt may have happened. Retry runs the original action again, exactly as shown. Skip does
							not try again.
						</p>
					) : null}
					{drawn ?? (ask.on === undefined ? null : <ObjectPreviews chat={chat} asks={[ask.on]} agent={asAgent} />)}
					{emailDraft ? (
						<EmailDraftPreview
							args={ask.args}
							edits={edits}
							readOnly={readOnly || busy}
							onEdit={(name, value) => setEdits((prior) => ({ ...prior, [name]: value }))}
						/>
					) : eventDraft ? (
						<EventDraftPreview
							tool={ask.tool}
							args={ask.args}
							edits={edits}
							readOnly={readOnly || busy}
							onEdit={(name, value) => setEdits((prior) => ({ ...prior, [name]: value }))}
						/>
					) : slackDraft ? (
						<SlackDraftPreview
							args={ask.args}
							edits={edits}
							readOnly={readOnly || busy}
							onEdit={(name, value) => setEdits((prior) => ({ ...prior, [name]: value }))}
						/>
					) : slackReaction ? (
						<SlackReactionPreview args={ask.args} />
					) : contactDraft ? (
						<ContactDraftPreview tool={ask.tool} args={ask.args} />
					) : driveDraft ? (
						<DriveDraftPreview tool={ask.tool} args={ask.args} />
					) : facts.length === 0 ? null : (
						<Facts rows={facts} />
					)}
					{held.length === 0 ? null : (
						<span className="flex flex-col gap-2">
							{held.map(([name, file]) => (
								<HeldFilePreview key={name} file={file} />
							))}
						</span>
					)}
					{changes.files.length === 0 ? null : <FileChanges files={changes.files} />}
					{details.length === 0 ? null : <Details rows={details} />}
					{preview || fields.length === 0 ? null : (
						<FieldGroup>
							{fields.map((name) => {
								// answered, `ask` is what ran: the owner's text where they edited it, said against the agent's
								const given = String(ask.args[name]);
								const original = typeof drafted?.[name] === "string" ? (drafted[name] as string) : given;
								const value = readOnly ? given : (edits[name] ?? given);
								// `*` on an ask_hosts draft is every destination: flagged in red, on the text as edited
								const warning = name === "hosts" ? wildcardWarning(ask.tool, value) : undefined;
								return (
									<EditableText
										key={name}
										label={fieldLabel(name, fields)}
										value={value}
										original={original}
										line={!original.includes("\n") && TITLES.has(name)}
										disabled={busy}
										onChange={readOnly ? undefined : (next) => setEdits((prior) => ({ ...prior, [name]: next }))}
									>
										{warning === undefined ? null : <HostsWarning warning={warning} />}
									</EditableText>
								);
							})}
						</FieldGroup>
					)}
				</>
			}
			onApprove={async (scoped) => {
				if (wait === undefined) return;
				setBusy(true);
				try {
					await attempt(verb.toLowerCase(), () =>
						answerWait(
							wait,
							"approve",
							"approval",
							interrupted
								? {}
								: {
										edits,
										...(scoped && scope !== undefined ? { permission: scopeOf(scope.scope) } : {}),
									},
						),
					);
				} finally {
					setBusy(false);
				}
			}}
			onDecline={() =>
				wait === undefined ? undefined : attempt("decline", () => answerWait(wait, "deny", "approval"))
			}
		/>
	);
}

/** The file a change sends, as the owner approves it: an image as itself, any other file by its name and size. */
function HeldFilePreview({ file }: { file: HeldFile }) {
	const image = /^image\/(png|jpeg|gif|webp)$/.test(file.mimeType);
	const [url, setUrl] = useState<string>();
	useEffect(() => {
		if (!image) return;
		let gone = false;
		blobFile(file.sha).then(
			(next) => {
				if (!gone) setUrl(next);
			},
			() => {},
		);
		return () => {
			gone = true;
		};
	}, [file.sha, image]);
	return (
		<span data-held-file="" className="flex flex-col gap-1.5">
			{image && url !== undefined ? (
				<img
					src={url}
					alt={file.name}
					className="max-h-48 w-fit max-w-full rounded-md border border-line-soft object-contain"
				/>
			) : null}
			<span className="text-meta text-ink-2 [overflow-wrap:anywhere]">
				{file.name} · {sizeOf(file.size)}
			</span>
		</span>
	);
}
