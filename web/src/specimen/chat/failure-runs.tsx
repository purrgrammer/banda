/**
 * The same failure, one after another, folds into one; a different one never hides under it. The real feed, drawn from
 * transcript items as the app reads them. The failures are recorded in banda's own words, which the chat shows as they
 * are wherever they are put into words (the web or the daemon), so this reads the same either way.
 */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Item } from "../../../../src/server/api.ts";
import { FeedView } from "../../app/Feed.tsx";
import { view } from "../../lib/chat.ts";
import { MARA } from "../fixtures.ts";
import { Group, Section } from "../stage.tsx";

const IDLE = { busy: false, running: [], thinking: false };
const AT = Date.UTC(2026, 11, 11, 9, 0);
const BUSY = "the model provider is busy.";
const KEY = "the model provider refused its key.";
const LOST = "the connection to the model provider was lost.";
const AWAY = "banda couldn't reach the model provider.";
const owner = (id: number, text: string): Item => ({ id, role: "user", text, at: AT + id * 60_000 }) as Item;
const failed = (id: number, error: string): Item =>
	({ id, role: "assistant", text: "", error, at: AT + id * 60_000 }) as Item;
const said = (id: number, text: string): Item =>
	({
		id,
		role: "assistant",
		text: "",
		at: AT + id * 60_000,
		calls: [{ id: `m${id}`, name: "message_user", args: { text } }],
	}) as Item;
/** A routine's run that failed, `days` after the first. */
const brief = (id: number, days: number): Item =>
	({
		id,
		role: "notice",
		text: "",
		routine: {
			routine: "brief",
			description: "Morning brief",
			at: AT + days * 86_400_000,
			trouble: "failed",
			why: LOST,
		},
		at: AT + days * 86_400_000,
	}) as Item;

const ASKED = owner(1, "Book the 9:15 to Lisbon on Saturday.");

function Feed({ items, label }: { items: readonly Item[]; label: string }) {
	return (
		<section aria-label={label} className="flex w-full max-w-2xl flex-col gap-4">
			<FeedView chat={1} who={MARA} segments={view(items, [], IDLE)} compact={false} onTryAgain={() => {}} />
		</section>
	);
}

/** The same failure three times in a row, and a press that makes one more: the run counts it where it stands. */
function Growing() {
	const [more, setMore] = useState(0);
	const items = [ASKED, ...Array.from({ length: 3 + more }, (_, i) => failed(2 + i, BUSY))];
	return (
		<div className="flex w-full flex-col items-start gap-4">
			<Feed items={items} label="Three failures in a row" />
			<Button variant="outline" size="sm" onClick={() => setMore(more + 1)}>
				Fail once more
			</Button>
		</div>
	);
}

export function FailureRunsSection() {
	return (
		<Section
			id="failure-runs"
			note="The same failure one after another folds into one: the newest in full, with Try again, and the ones before it behind a control that says how many. A different failure never folds under another, so each fix stays in sight; one failure alone shows as it is; the owner's words, an answer or a new day end a run."
		>
			<div className="flex max-w-2xl flex-col gap-8">
				<Group label="The same failure, three times">
					<Growing />
				</Group>
				<Group label="Two different failures">
					<Feed items={[ASKED, failed(2, BUSY), failed(3, KEY)]} label="Two different failures" />
				</Group>
				<Group label="Couldn't reach, then busy">
					<Feed
						items={[ASKED, failed(2, AWAY), failed(3, AWAY), failed(4, BUSY)]}
						label="Couldn't reach twice, then busy"
					/>
				</Group>
				<Group label="One alone">
					<Feed items={[ASKED, failed(2, LOST)]} label="One failure" />
				</Group>
				<Group label="An answer between">
					<Feed
						items={[ASKED, failed(2, LOST), said(3, "Booked: seat 14C."), failed(4, LOST)]}
						label="Failure, answer, failure"
					/>
				</Group>
				<Group label="The same failure, day after day">
					<Feed items={[brief(1, -2), brief(2, -1), brief(3, 0)]} label="A failure each day" />
				</Group>
			</div>
		</Section>
	);
}
