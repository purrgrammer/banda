/**
 * An agent's watches in its panel, on the daemon's data: the rows (`watchRows`, from `../lib/watches.ts`, wired to
 * the owner's answers) and the detail the owner opens on one (`WatchDetail`): the object's card, what matters, and
 * the actions, each in effect at once; Edit changes what ends it, its wakes a day and what matters.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_WAKES_A_DAY, MAX_WAKES_A_DAY } from "../../../src/core/watch-limits.ts";
import type { WatchView } from "../../../src/server/api.ts";
import { clickKey } from "../areas/routines.ts";
import { actOnWatch, follow } from "../areas/watches.ts";
import { Facts } from "../chat/Approval.tsx";
import { Confirm } from "../chat/Confirm.tsx";
import { PanelBar, type WatchRowView } from "../chat/Panel.tsx";
import { Field } from "../chat/RoutineEditor.tsx";
import { showWatching } from "../lib/shell.ts";
import { near, watchRows as rows, sawWords, untilWords, wakesADay, watchTitle } from "../lib/watches.ts";
import { ObjectPreviews } from "./Objects.tsx";
import { hrefOf } from "./where.ts";

/** The owner's actions on a watch, wired to the daemon: each in effect at once, the panel drawn from its answer. */
export const watchActions = {
	allow: (id: string, sha: string | null) => actOnWatch(id, { action: "accept", sha }).then(showWatching),
	decline: (id: string) => actOnWatch(id, { action: "decline" }).then(showWatching),
	check: (id: string) => actOnWatch(id, { action: "check", key: clickKey() }).then(showWatching),
	pause: (id: string, paused: boolean) => actOnWatch(id, { action: paused ? "pause" : "resume" }).then(showWatching),
	remove: (id: string) => actOnWatch(id, { action: "remove" }).then(showWatching),
	edit: (
		id: string,
		sha: string,
		change: { readonly until?: string | null; readonly wakesADay?: number; readonly ask?: string },
	) => actOnWatch(id, { action: "edit", sha, ...change }).then(showWatching),
	follow: (made: Parameters<typeof follow>[0]) =>
		follow(made).then(({ control, watches }) => showWatching({ control, watches })),
};

/** Agent `agent`'s watches as its panel's rows, each answer wired to the daemon. */
export const watchRows = (all: readonly WatchView[], agent: string, now: number): WatchRowView[] =>
	rows(all, agent, now, { allow: watchActions.allow, decline: watchActions.decline });

/**
 * A watch's words as its editor holds them: what ends it (null: any of its ends), the most times it may wake in a day
 * (as typed) and what matters.
 */
type WatchDraft = { readonly until: string | null; readonly wakesADay: string; readonly ask: string };

/** The wakes a day a draft gives, when it is a whole number the file may hold. */
const wakesOf = (draft: WatchDraft): number | undefined => wakesADay(draft.wakesADay);

/** The detail's editor: closed, being written, being saved, or refused in the daemon's words. */
export type WatchEdit =
	| { readonly step: "closed" }
	| ({ readonly step: "editing" | "saving" } & WatchDraft)
	| ({ readonly step: "refused"; readonly why: string } & WatchDraft);

/** The Select's value for any end: none of the kind's ends, which are lowercase words, can be it. */
const ANY = "*";

/**
 * One watch, opened from its row: the object's card as the daemon reads it, what the watch is for, how it stands, and
 * its actions. Edit turns what ends it, its wakes a day and what matters into fields, saved over the version shown. `onDone` goes back.
 */
export function WatchDetail({
	agent,
	chat,
	watch,
	now,
	edit: opened = { step: "closed" },
	onDone,
}: {
	/** The agent's id and name, whose chat it wakes. */
	agent: { readonly id: string; readonly name: string };
	/** The agent's chat, whose authority reads the card. */
	chat: number | undefined;
	watch: WatchView;
	now: number;
	/** The editor as it opens; closed unless the specimen shows it open. */
	edit?: WatchEdit;
	onDone: () => void;
}) {
	const file = watch.accepted?.watch;
	const sha = watch.accepted?.sha;
	const title = watchTitle(watch);
	const paused = watch.paused !== undefined;
	const saw = sawWords(watch, now);
	const unreadable = watch.done === undefined ? watch.unreadable : undefined;
	const [edit, setEdit] = useState<WatchEdit>(opened);
	const ends = watch.object?.ends ?? (file?.until === undefined ? [] : [file.until]);
	const save = (draft: WatchDraft) => {
		if (file === undefined || sha === undefined) return;
		const until = file.until ?? null;
		const wakes = wakesOf(draft);
		if (wakes === undefined) return;
		setEdit({ step: "saving", ...draft });
		watchActions
			.edit(watch.id, sha, {
				...(draft.until === until ? {} : { until: draft.until }),
				...(wakes === (file.wakesADay ?? DEFAULT_WAKES_A_DAY) ? {} : { wakesADay: wakes }),
				...(draft.ask === file.ask ? {} : { ask: draft.ask }),
			})
			.then(
				() => setEdit({ step: "closed" }),
				(refused: unknown) =>
					setEdit({ step: "refused", ...draft, why: refused instanceof Error ? refused.message : String(refused) }),
			);
	};
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PanelBar title={title} detail={watch.object?.service} onBack={onDone} />
			<div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-5">
				{watch.object === undefined || chat === undefined ? null : (
					<ObjectPreviews chat={chat} asks={[{ ref: watch.object.ref }]} agent={agent} />
				)}
				<Facts
					rows={[
						["Follows", title],
						...(watch.twins === undefined || watch.twins.length === 0
							? []
							: ([
									[
										"Twice",
										`${watch.twins.length === 1 ? "Another watch" : `${watch.twins.length} other watches`} of ${agent.name} follow it too, as the same account: each wakes on its own`,
									],
								] as const)),
						...(watch.shared === true
							? ([["File", `${watch.path}, shared by no agent's folder: it wakes ${agent.name}`]] as const)
							: []),
						...(edit.step !== "closed"
							? []
							: ([
									[
										"Ends",
										untilWords(watch)?.replace(/^until /, "") ??
											(watch.object?.ends === undefined
												? "at any of its ends"
												: watch.object.ends.length === 0
													? "when you stop it"
													: `when it is ${watch.object.ends.join(" or ")}`),
									],
								] as const)),
						...(watch.object?.account === undefined ? [] : ([["As", watch.object.account]] as const)),
						// what it reads nothing for is said below, in place of what it does, not as its last look
						...(saw === undefined || unreadable !== undefined ? [] : ([["Last", saw]] as const)),
						// one that reads nothing has no look to wait for
						...(watch.next === undefined || paused || watch.done !== undefined || unreadable !== undefined
							? []
							: ([["Next look", near(watch.next, now)]] as const)),
						...(file === undefined || edit.step !== "closed"
							? []
							: ([
									["Wakes", `at most ${file.wakesADay ?? DEFAULT_WAKES_A_DAY} a day`],
									["What matters", file.ask],
								] as const)),
					]}
				/>
				{watch.failed?.off === true && watch.object !== undefined ? (
					<Button
						variant="outline"
						size="sm"
						className="self-start"
						onClick={() => {
							location.hash = hrefOf({ name: "connections", connection: watch.object?.connection as string });
						}}
					>
						Details
					</Button>
				) : null}
				<p className={unreadable === undefined ? "text-meta text-ink-2" : "text-meta text-danger"}>
					{unreadable !== undefined
						? unreadable
						: watch.done !== undefined
							? `It ended: ${watch.done.why}. What it saw stays in the chat.`
							: `banda reads it on its own and wakes ${agent.name} with what changed; ${agent.name} says something only when it matters.`}
				</p>
			</div>
			<div data-watch-controls className="max-h-[70%] shrink-0 overflow-y-auto border-t border-line-soft px-4 py-4">
				{edit.step === "closed" ? null : (
					<form
						className="flex flex-col gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (edit.ask.trim() !== "" && wakesOf(edit) !== undefined) save(edit);
						}}
					>
						{ends.length === 0 ? null : (
							<Field label="Ends">
								<Select
									value={edit.until ?? ANY}
									disabled={edit.step === "saving"}
									onValueChange={(until) => setEdit({ ...edit, step: "editing", until: until === ANY ? null : until })}
								>
									<SelectTrigger aria-label="Ends" className="w-full">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{ends.map((end) => (
											<SelectItem key={end} value={end}>
												When {end}
											</SelectItem>
										))}
										<SelectItem value={ANY}>Any end</SelectItem>
									</SelectContent>
								</Select>
							</Field>
						)}
						<Field
							label="Wakes a day"
							hint={`The most times it may wake ${agent.name} in a day, from 1 to ${MAX_WAKES_A_DAY}; past it, it pauses itself.`}
						>
							<Input
								type="number"
								inputMode="numeric"
								aria-label="Wakes a day"
								aria-invalid={wakesOf(edit) === undefined}
								min={1}
								max={MAX_WAKES_A_DAY}
								step={1}
								value={edit.wakesADay}
								disabled={edit.step === "saving"}
								className="w-24"
								onChange={(event) => setEdit({ ...edit, step: "editing", wakesADay: event.target.value })}
							/>
						</Field>
						<Field label="What matters" hint={`${agent.name} reads this at every wake.`}>
							<Textarea
								value={edit.ask}
								maxLength={8000}
								disabled={edit.step === "saving"}
								className="min-h-28"
								onChange={(event) => setEdit({ ...edit, step: "editing", ask: event.target.value })}
							/>
						</Field>
						{edit.step === "refused" ? (
							<p role="alert" className="text-meta text-danger">
								{edit.why}
							</p>
						) : null}
						<span className="flex flex-wrap items-center gap-2">
							<Button
								type="submit"
								size="sm"
								disabled={edit.step === "saving" || edit.ask.trim() === "" || wakesOf(edit) === undefined}
							>
								{edit.step === "saving" ? "Saving…" : "Save"}
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								disabled={edit.step === "saving"}
								onClick={() => setEdit({ step: "closed" })}
							>
								Cancel
							</Button>
						</span>
					</form>
				)}
				{edit.step !== "closed" ? null : (
					<span className="grid grid-cols-2 gap-2">
						{file === undefined ||
						sha === undefined ||
						watch.done !== undefined ||
						watch.change !== undefined ? null : (
							<Button
								variant="outline"
								size="sm"
								onClick={() =>
									setEdit({
										step: "editing",
										until: file.until ?? null,
										wakesADay: String(file.wakesADay ?? DEFAULT_WAKES_A_DAY),
										ask: file.ask,
									})
								}
							>
								Edit
							</Button>
						)}
						{watch.done !== undefined ? null : (
							// biome-ignore lint/plugin/answers: its refusal is still lost here, to be said in place with useAct
							<Button variant="outline" size="sm" onClick={() => void watchActions.check(watch.id)}>
								Check now
							</Button>
						)}
						{watch.done !== undefined ? null : (
							// biome-ignore lint/plugin/answers: its refusal is still lost here, to be said in place with useAct
							<Button variant="outline" size="sm" onClick={() => void watchActions.pause(watch.id, !paused)}>
								{paused ? "Resume" : "Pause"}
							</Button>
						)}
						{watch.done === undefined ? (
							// stopping is asked first, as every destructive action is
							<Confirm
								title={`Stop following ${title}?`}
								body={`${agent.name} stops looking at it, and no longer wakes for what changes there. What it saw stays in the chat.`}
								action="Stop"
								keep="Keep following"
								onConfirm={() =>
									// biome-ignore lint/plugin/answers: its refusal is still lost here, to be said in place with useAct
									void watchActions.remove(watch.id).then(() => {
										onDone();
									})
								}
							>
								<Button variant="destructive" size="sm">
									Stop
								</Button>
							</Confirm>
						) : (
							<Button
								variant="destructive"
								size="sm"
								onClick={() =>
									// biome-ignore lint/plugin/answers: its refusal is still lost here, to be said in place with useAct
									void watchActions.remove(watch.id).then(() => {
										onDone();
									})
								}
							>
								Remove
							</Button>
						)}
					</span>
				)}
			</div>
		</div>
	);
}
