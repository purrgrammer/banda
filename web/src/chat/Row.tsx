/**
 * A row of the band: an agent or a group, its last message, when, and what it wants of the owner. Unread rows are
 * ink; an open ask reads as the ask itself; chips at the excerpt's end say what waits, what reacted and what is unread;
 * the face says whether the agent works or rests.
 */
import { HandIcon, HeartIcon, PinIcon, PinOffIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Face, FaceStack } from "./Face.tsx";
import { chipsOf, faceOf, type RowChip, rowLabel, tileMark } from "./face-words.ts";
import { Inline } from "./inline.tsx";
import type { RowView } from "./types.ts";

export type { RowView, Who } from "./types.ts";

export function Row({
	row,
	selected = false,
	collapsed = false,
	revealed = false,
	arriving = false,
	onSelect,
	onPin,
	onHold,
}: {
	row: RowView;
	selected?: boolean;
	/** The rail: the face alone, and a dot when something is unread. */
	collapsed?: boolean;
	/** It just came back from the pinned: its words arrive after its face. */
	arriving?: boolean;
	/** Show the pin as a pointer over the row would (the specimen). */
	revealed?: boolean;
	onSelect?: () => void;
	/** The pin over the row's time, on hover or focus: it goes up among the pinned. */
	onPin?: (() => void) | undefined;
	/** A long press on the phone: what can be done with the row. */
	onHold?: (() => void) | undefined;
}) {
	const [first] = row.faces;
	const group = row.faces.length > 1;
	const unread = (row.unread ?? 0) > 0;
	// a reaction alone never makes the row loud
	const loud = unread || row.ask !== undefined;
	// the face moves or rests; what waits on the owner is the ask's chip, never a dot on the face
	const { state } = faceOf(row);
	const face = (
		<Flies id={row.id}>
			{group || first === undefined ? (
				<FaceStack faces={row.faces} name={row.name} />
			) : (
				<Face
					face={first.face}
					name={row.name}
					state={state === "waiting" ? "idle" : state}
					paused={row.paused ?? false}
				/>
			)}
		</Flies>
	);
	const label = rowLabel(row, false);
	if (collapsed)
		return (
			<button
				type="button"
				aria-label={label}
				aria-current={selected ? "page" : undefined}
				onClick={onSelect}
				className={cn(
					"relative flex size-12 items-center justify-center rounded-tile hover:bg-paper-3",
					selected && "bg-paper-3",
				)}
			>
				{face}
				{/* the rail has room for a dot alone: what waits on the owner or is unread, never a reaction */}
				{unread || chipsOf(row).some((chip) => chip.kind === "ask") ? (
					<span
						aria-hidden="true"
						className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-ink ring-2 ring-paper-2"
					/>
				) : null}
			</button>
		);
	return (
		<div className="group/row relative">
			<button
				type="button"
				aria-label={label}
				aria-current={selected ? "page" : undefined}
				onClick={onSelect}
				onContextMenu={held(onHold)}
				className={cn(
					"flex h-[var(--row-height)] w-full items-center rounded-tile text-left",
					"gap-2 px-1",
					"transition-colors duration-[var(--duration-fast)] hover:bg-paper-3",
					selected && "bg-paper-3",
				)}
			>
				{face}
				<Arrives arriving={arriving} className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="flex items-baseline gap-2">
						<span className={cn("truncate text-ui text-ink", loud ? "font-semibold" : "font-medium")}>{row.name}</span>
						<span
							className={cn(
								"ml-auto shrink-0 text-meta",
								unread ? "text-ink" : "text-ink-2",
								onPin !== undefined && "group-focus-within/row:invisible group-hover/row:invisible",
								onPin !== undefined && revealed && "invisible",
							)}
						>
							{row.time}
						</span>
					</span>
					<span className="flex items-center gap-1.5">
						<span className={cn("min-w-0 flex-1 truncate text-ui", loud ? "text-ink" : "text-ink-2")}>
							{/* a group's ask has no words of its own ("2 asks"): its chip says it, and its last message stays */}
							{row.ask !== undefined && !group ? (
								<span className="font-medium text-ink">{row.ask}</span>
							) : (
								<>
									{row.by === undefined ? null : <span className={unread ? "text-ink-2" : undefined}>{row.by}: </span>}
									<Inline>{row.excerpt}</Inline>
								</>
							)}
						</span>
						{chipsOf(row).map((chip) => (
							<Chip key={chip.kind} chip={chip} />
						))}
					</span>
				</Arrives>
			</button>
			{onPin === undefined ? null : (
				<button
					type="button"
					aria-label={`Pin ${row.name}`}
					title="Pin to the top"
					onClick={onPin}
					className={cn(
						"absolute top-1.5 right-1 inline-flex size-6 items-center justify-center rounded-field text-ink-2 hover:bg-paper-2 hover:text-ink",
						"opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100",
						revealed && "opacity-100",
					)}
				>
					<PinIcon className="size-3.5" />
				</button>
			)}
		</div>
	);
}

const CHIP = "inline-flex h-5 min-w-5 shrink-0 items-center justify-center gap-0.5 rounded-full px-1.5 text-meta";

/**
 * What waits on the owner, drawn small: an ask and the unread count filled in ink, a reaction quiet (never read as a
 * message).
 */
function Chip({ chip }: { chip: RowChip }) {
	switch (chip.kind) {
		case "ask":
			return (
				<span aria-hidden="true" className={cn(CHIP, "bg-ink font-semibold text-paper")} title="Waiting on you">
					<HandIcon className="size-3.5" />
					{chip.count}
				</span>
			);
		case "reaction":
			return (
				<span
					aria-hidden="true"
					className={cn(CHIP, "font-medium text-ink-2 ring-1 ring-ink-2/50 ring-inset")}
					title="Reacted to you"
				>
					<HeartIcon className="size-3.5" />
					{chip.count}
				</span>
			);
		case "unread":
			return (
				<span aria-hidden="true" className={cn(CHIP, "bg-ink font-semibold text-paper")}>
					{chip.count}
				</span>
			);
	}
}

/** A face that flies between the row and the tile of the same agent or group, growing or shrinking on the way. */
function Flies({ id, children }: { id: string; children: ReactNode }) {
	return (
		<motion.span layoutId={`face:${id}`} className="inline-flex shrink-0">
			{children}
		</motion.span>
	);
}

/**
 * Words that arrive after the face that flew ahead of them: a short rise and fade, eased out, timed to land with it.
 * Still when not arriving, or when the owner asks for less motion.
 */
function Arrives({ arriving, className, children }: { arriving: boolean; className?: string; children: ReactNode }) {
	const still = useReducedMotion() === true || !arriving;
	return (
		<motion.span
			className={className}
			initial={still ? false : { opacity: 0, y: 4 }}
			animate={{ opacity: 1, y: 0 }}
			transition={{ duration: 0.2, delay: 0.15, ease: [0.23, 1, 0.32, 1] }}
		>
			{children}
		</motion.span>
	);
}

/** A long press (the phone's context menu) handed to `on`, the browser's own menu kept away; nothing when there is none. */
function held(on: (() => void) | undefined) {
	return on === undefined
		? undefined
		: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				on();
			};
}

/**
 * A pinned agent or group at the top of the band: its face large over its name, every tile the same size. It has no
 * row in the list below. What it wants of the owner shows in one place, at the face's foot: an ask, else the unread
 * count, else a reaction; the name goes ink for an ask or unread, never a reaction. A group's face keeps its member count.
 */
export function PinnedTile({
	row,
	selected = false,
	revealed = false,
	arriving = false,
	onSelect,
	onUnpin,
	onHold,
}: {
	row: RowView;
	selected?: boolean;
	/** It was just pinned: its name arrives after its face. */
	arriving?: boolean;
	/** Show the unpin as a pointer over the tile would (the specimen). */
	revealed?: boolean;
	onSelect?: () => void;
	/** The unpin at the tile's corner, on hover or focus: back among the rows. */
	onUnpin?: (() => void) | undefined;
	/** A long press on the phone: what can be done with it. */
	onHold?: (() => void) | undefined;
}) {
	const [first] = row.faces;
	const { state } = faceOf(row);
	const mark = tileMark(row);
	const label = rowLabel(row, true);
	return (
		<div className="group/tile relative flex w-full snap-start">
			<button
				type="button"
				aria-label={label}
				aria-current={selected ? "page" : undefined}
				onClick={onSelect}
				onContextMenu={held(onHold)}
				className={cn(
					"flex w-full flex-col items-center gap-1 rounded-tile px-1 pt-2 pb-1.5",
					"transition-colors duration-[var(--duration-fast)] hover:bg-paper-3",
					selected && "bg-paper-3",
				)}
			>
				<span className="relative inline-flex">
					<Flies id={row.id}>
						{row.faces.length > 1 || first === undefined ? (
							<FaceStack faces={row.faces} name={row.name} size="panel" />
						) : (
							<Face
								face={first.face}
								name={row.name}
								size="panel"
								state={state === "working" ? "working" : "idle"}
								paused={row.paused ?? false}
							/>
						)}
					</Flies>
					{mark === undefined ? null : (
						// the paper's ring sets the mark off the face, under the chip's own outline
						<span className="absolute -right-1 -bottom-0.5 z-20 inline-flex rounded-full bg-paper-2 ring-2 ring-paper-2">
							<Chip chip={mark} />
						</span>
					)}
				</span>
				<Arrives
					arriving={arriving}
					className={cn(
						"max-w-full truncate text-meta",
						mark !== undefined && mark.kind !== "reaction" ? "font-semibold text-ink" : "font-medium text-ink-2",
					)}
				>
					{row.name}
				</Arrives>
			</button>
			{onUnpin === undefined ? null : (
				<button
					type="button"
					aria-label={`Unpin ${row.name}`}
					title="Unpin"
					onClick={onUnpin}
					className={cn(
						// at the top right, as a row's pin is, over the face and a group's member count
						"absolute top-1 right-1 z-30 inline-flex size-6 items-center justify-center rounded-full bg-paper text-ink-2 shadow-composer hover:text-ink",
						"opacity-0 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100",
						revealed && "opacity-100",
					)}
				>
					<PinOffIcon className="size-3.5" />
				</button>
			)}
		</div>
	);
}

/**
 * What a long press on the phone offers for a row or a tile: its face and name, and pinning it to the top or letting
 * it go back among the rows.
 */
export function RowActions({
	row,
	pinned,
	onPin,
}: {
	row: RowView;
	pinned: boolean;
	onPin?: ((pinned: boolean) => void) | undefined;
}) {
	const [first] = row.faces;
	return (
		<div className="flex flex-col gap-1 px-2 pt-3 pb-2">
			<div className="flex items-center gap-3 px-2 pb-2">
				{row.faces.length > 1 || first === undefined ? (
					<FaceStack faces={row.faces} name={row.name} />
				) : (
					<Face face={first.face} name={row.name} />
				)}
				<span className="truncate text-heading font-semibold text-ink">{row.name}</span>
			</div>
			<button
				type="button"
				onClick={() => onPin?.(!pinned)}
				className="flex h-12 items-center gap-3 rounded-tile px-3 text-left text-body text-ink hover:bg-paper-3 active:bg-paper-3"
			>
				{pinned ? <PinOffIcon className="size-5 text-ink-2" /> : <PinIcon className="size-5 text-ink-2" />}
				{pinned ? "Unpin" : "Pin to the top"}
			</button>
		</div>
	);
}
