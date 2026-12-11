/** Failures one after another fold into one: the real feed, drawn from transcript items as the app reads them. */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Item } from "../../../../src/server/api.ts";
import { FeedView } from "../../app/Feed.tsx";
import { view } from "../../lib/chat.ts";
import { MARA } from "../fixtures.ts";
import { Group, Section } from "../stage.tsx";

const IDLE = { busy: false, running: [], thinking: false };
const AT = Date.UTC(2026, 11, 11, 9, 0);
const ERRORS = ["fetch failed", "401 unauthorized", "429 rate limit exceeded"];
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

const ASKED = owner(1, "Book the 9:15 to Lisbon on Saturday.");

function Feed({ items, label }: { items: readonly Item[]; label: string }) {
	return (
		<section aria-label={label} className="flex w-full max-w-2xl flex-col gap-4">
			<FeedView chat={1} who={MARA} segments={view(items, [], IDLE)} compact={false} onTryAgain={() => {}} />
		</section>
	);
}

/** Three failures in a row, and a press that makes one more: the run counts it where it stands. */
function Growing() {
	const [more, setMore] = useState(0);
	const items = [
		ASKED,
		...Array.from({ length: 3 + more }, (_, i) => failed(2 + i, ERRORS[i % ERRORS.length] as string)),
	];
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
			note="Failures one after another fold into one: the newest in full, with Try again, and the ones before it behind a control that says how many. One failure alone shows as it is; the owner's words or an answer end a run."
		>
			<div className="flex max-w-2xl flex-col gap-8">
				<Group label="Three in a row">
					<Growing />
				</Group>
				<Group label="One alone">
					<Feed items={[ASKED, failed(2, "fetch failed")]} label="One failure" />
				</Group>
				<Group label="An answer between">
					<Feed
						items={[ASKED, failed(2, "fetch failed"), said(3, "Booked: seat 14C."), failed(4, "terminated")]}
						label="Failure, answer, failure"
					/>
				</Group>
			</div>
		</Section>
	);
}
