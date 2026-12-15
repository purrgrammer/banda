/** Faces: an agent's accepted avatar at every size, every state it takes, a group's stacked faces, and a playground. */
import type { ReactNode } from "react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { COLORS, SHAPES } from "../../avatar/choices.ts";
import { FinishChoice, PreviewControls } from "../../avatar/Preview.tsx";
import { AvatarRenderer } from "../../avatar/Renderer.tsx";
import { Face, FaceStack } from "../../chat/Face.tsx";
import { drawnName, type Glad, LOOKS, lookOf } from "../../chat/face-words.ts";
import type { FaceState } from "../../chat/types.ts";
import { WorkingLine } from "../../chat/WorkingLine.tsx";
import { ATLAS, MARA, OCTO, SANCHO, sampleFace } from "../fixtures.ts";
import { Group, Labelled, Section } from "../stage.tsx";

/** A face under its label, at its own size. */
function At({ label, children }: { label: string; children: ReactNode }) {
	return (
		<Labelled label={label}>
			<span className="self-start">{children}</span>
		</Labelled>
	);
}

const BAND = [
	SANCHO,
	MARA,
	OCTO,
	ATLAS,
	{ face: sampleFace("watering-can", "#66a8a3"), name: "Dune" },
	{ face: sampleFace("barbell", "#d99368"), name: "Bea" },
] as const;

/** The states a row, a header or a panel shows; thinking is the working line's alone. */
const STATES: readonly { readonly state: FaceState; readonly label: string }[] = [
	{ state: "idle", label: "idle" },
	{ state: "working", label: "working" },
	{ state: "waiting", label: "waiting on you" },
	{ state: "question", label: "asks you" },
	{ state: "failed", label: "failed" },
	{ state: "said", label: "said (a routine's run)" },
	{ state: "dozing", label: "routines paused" },
];

export function Faces() {
	return (
		<Section
			id="faces"
			note="Each agent has a shape and colour. The face says what it does, in banda's looks: works, waits on you, asks you a question, failed, said something (a routine's run), dozes while its routines are paused. Thinking is the working line's alone. Glad rides on any look, and a yes of the owner's nods."
		>
			<Group label="Sizes: hero 96 · panel 64 · row 40 · message 28 · mention 20">
				<Face {...SANCHO} size="hero" />
				<Face {...SANCHO} size="panel" />
				<Face {...SANCHO} size="row" />
				<Face {...SANCHO} size="message" />
				<Face {...SANCHO} size="mention" />
			</Group>
			<Group
				label="Text: as tall as the words around it, centred on their capitals (a mention)"
				className="items-baseline gap-6"
			>
				{(["text-meta", "text-ui", "text-body", "text-heading", "text-display"] as const).map((size) => (
					<span key={size} className={size}>
						<Face {...SANCHO} size="text" /> Sancho
					</span>
				))}
			</Group>
			<Group label="States at row size" className="gap-6">
				{STATES.map(({ state, label }) => (
					<At key={state} label={label}>
						<Face {...MARA} state={state} />
					</At>
				))}
			</Group>
			<Group label="The same, glad" className="gap-6">
				{STATES.map(({ state, label }) => (
					<At key={state} label={label}>
						<Face {...MARA} state={state} glad />
					</At>
				))}
			</Group>
			<Group label="The owner said yes: one glad nod, then its look" className="gap-6">
				{STATES.map(({ state, label }) => (
					<At key={state} label={label}>
						<Face {...MARA} state={state} glad="nod" />
					</At>
				))}
			</Group>
			<Group label="The same at panel size" className="gap-6">
				{STATES.map(({ state, label }) => (
					<At key={state} label={label}>
						<Face {...OCTO} size="panel" state={state} />
					</At>
				))}
			</Group>
			<Group label="At work with an ask open, and paused" className="gap-6">
				<At label="working, an ask open">
					<Face {...MARA} state="working" waiting />
				</At>
				<At label="routines paused">
					<Face {...MARA} paused />
				</At>
				<At label="paused, working">
					<Face {...MARA} state="working" paused />
				</At>
			</Group>
			<Group
				label="The working line: thinking beside its words, working beside a tool's"
				className="flex-col items-start gap-3"
			>
				<WorkingLine who={[OCTO]} text="Thinking…" thinking />
				<WorkingLine who={[OCTO]} text="Reading timetable.md…" />
				<WorkingLine who={[MARA, SANCHO]} text="Thinking…" thinking />
			</Group>
			<Group label="A group: two shapes and a count; the working member comes forward" className="gap-6">
				<FaceStack name="Trip" faces={BAND.slice(0, 2)} />
				<FaceStack name="Desk" faces={BAND.slice(0, 3)} />
				<FaceStack name="Everyone" faces={BAND} />
				<FaceStack name="Trip" faces={BAND.slice(0, 2)} size="panel" />
				<FaceStack name="Trip" faces={[{ ...BAND[0], state: "working" }, BAND[1]]} />
				<FaceStack name="Trip" faces={[BAND[0], { ...BAND[1], state: "working" }]} />
				<FaceStack name="Trip" faces={[{ ...BAND[0], state: "failed" }, BAND[1]]} />
				<FaceStack name="New group" faces={[]} />
				<FaceStack name="New group" faces={[]} size="panel" />
			</Group>
			<Group label="A band of faces" className="gap-4">
				{BAND.map((face) => (
					<Face key={face.name} {...face} />
				))}
			</Group>
		</Section>
	);
}

const SIZES = [128, 96, 64, 40, 28, 20] as const;

/** Every shape, colour, state, gladness and finish, on one face at every size: to try, not to read. */
export function FacePlayground() {
	const [shape, setShape] = useState<string>("chat");
	const [color, setColor] = useState<string>("#8a9cc7");
	const [state, setState] = useState<FaceState>("working");
	const [glad, setGlad] = useState(false);
	const definition = (SHAPES.find((each) => each.id === shape) ?? SANCHO.face).definition;
	return (
		<Section
			id="face-playground"
			note="Try a face: any shape and colour, every state, glad or not, and the finish this device draws every face with."
		>
			<Group label="Controls" className="flex-col items-start gap-3">
				<PreviewControls state={state} glad={glad} onState={setState} onGlad={setGlad} named />
				<FinishChoice />
				<div className="flex flex-wrap gap-1">
					{SHAPES.map((each) => (
						<button
							key={each.id}
							type="button"
							aria-label={each.name}
							aria-pressed={shape === each.id}
							onClick={() => setShape(each.id)}
							className={cn(
								"flex size-12 items-center justify-center rounded-tile border hover:bg-paper-3",
								shape === each.id ? "border-ink" : "border-transparent",
							)}
						>
							<AvatarRenderer definition={each.definition} color={color} size={36} />
						</button>
					))}
				</div>
				<div className="flex flex-wrap gap-1">
					{COLORS.map((each) => (
						<button
							key={each.value}
							type="button"
							aria-label={each.name}
							aria-pressed={color === each.value}
							onClick={() => setColor(each.value)}
							className={cn(
								"flex size-9 items-center justify-center rounded-full border-2",
								color === each.value ? "border-ink" : "border-transparent",
							)}
						>
							<span aria-hidden="true" className="size-6 rounded-full" style={{ backgroundColor: each.value }} />
						</button>
					))}
				</div>
			</Group>
			<Group label="At every size" className="items-end gap-6">
				{SIZES.map((size) => (
					<At key={size} label={`${size}`}>
						<AvatarRenderer definition={definition} color={color} size={size} animated {...lookOf(state, glad)} />
					</At>
				))}
			</Group>
			<Group label="Every state at once, at row size" className="gap-6">
				{LOOKS.map((each) => (
					<At key={each.look} label={each.label}>
						<AvatarRenderer definition={definition} color={color} size={40} animated {...lookOf(each.look, glad)} />
					</At>
				))}
			</Group>
		</Section>
	);
}

type Signal = { readonly what: string; readonly source: string };

type Reference = {
	readonly look: FaceState;
	readonly glad?: Glad;
	readonly paused?: boolean;
	/** Drawn as the working line draws it: the face beside its words. */
	readonly line?: string;
	/** Everything that asks for this look, and where banda knows it. */
	readonly signals: readonly Signal[];
	/** Which faces show it. */
	readonly where: string;
};

/** One row per look the app uses, with every signal that asks for it. Precedence on a row: working, waiting, failed, said, idle. */
const REFERENCE: readonly Reference[] = [
	{
		look: "idle",
		signals: [
			{ what: "Nothing runs, waits, failed or spoke", source: "ChatRow.state idle" },
			{ what: "A coding session works: never the face (DESIGN.md)", source: "Harness session" },
		],
		where: "Everywhere",
	},
	{
		look: "working",
		signals: [
			{ what: "A turn or a routine's run is at work", source: "ChatRow.state running (band.ts stateOf)" },
			{
				what: "At work with an ask open: the row's words say the ask",
				source: "ChatRow.state running and ChatRow.ask",
			},
		],
		where: "Row, pinned tile, header, panel, group stack",
	},
	{
		look: "working",
		line: "Reading notes.md…",
		signals: [{ what: "A tool runs in the turn", source: "live.running: the line's words say what it does" }],
		where: "The working line",
	},
	{
		look: "thinking",
		line: "Thinking…",
		signals: [{ what: "The model thinks and no tool runs", source: "live.thinking: the line's words say Thinking…" }],
		where: "The working line alone",
	},
	{
		look: "waiting",
		signals: [
			{
				what: "A draft or a permission waits on the owner",
				source: "ChatRow.state waiting, ChatRow.ask, or GroupRow.waiting for a member",
			},
		],
		where: "Row, tile, header, panel; the row's ask chip says it too",
	},
	{
		look: "question",
		signals: [
			{
				what: 'It asks the owner a question: the body gives way to a "?" for a beat, then rests waiting',
				source: "the open wait's ask is a question",
			},
		],
		where: "Row, tile, header, panel; the row's ask chip says it too",
	},
	{
		look: "failed",
		signals: [
			{
				what: "The newest turn failed: a provider error, a lapsed sign-in",
				source: "ChatRow.look is failed (server/row-state.ts)",
			},
			{ what: "A task of it cannot run, or a routine keeps failing", source: "ChatRow.look is failed" },
			{ what: "A group member's newest run there failed", source: "GroupRow.failed" },
		],
		where: "Row, tile, header, panel, group stack; until a turn answers or the owner writes",
	},
	{
		look: "said",
		signals: [
			{
				what: "A routine's run said something the owner has not read",
				source: "ChatRow.look is said, until the read mark passes it",
			},
		],
		where: "Row, tile, header, panel",
	},
	{
		look: "idle",
		glad: "nod",
		signals: [
			{
				what: "The owner said yes to it: a draft, a routine, a watch, a change of its own, a proposal",
				source: "every yes in the feed (lib/glad.ts gladOnYes)",
			},
		],
		where: "Row, tile, header, panel, group stack: one glad nod, then the look it has",
	},
	{
		look: "idle",
		glad: true,
		signals: [
			{ what: "Its face was just chosen", source: "the face picker and the candidate card" },
			{ what: "First run: the agent meets the owner", source: "the first-run screen" },
		],
		where: "Row, tile, header, panel, face preview, first-run hero; for one beat (two hops), on any look",
	},
	{
		look: "dozing",
		paused: true,
		signals: [
			{
				what: "Its routines are paused and nothing else goes on: eyes closed, breathing slowly",
				source: "RowView.paused",
			},
		],
		where: "Row, tile, header, panel, group stack: dozing and dimmed; at work, its work, dimmed",
	},
];

/** The reference: every look the app uses, how it is drawn, what asks for it, and where it shows; for review. */
export function FaceStates() {
	return (
		<Section
			id="face-states"
			note="Every look an agent's face takes in the app, one row each: how it is drawn, every signal that asks for it and where banda knows it, and which faces show it. The finish (flat, fluffy, glass) is this device's, on every look."
		>
			<div className="overflow-x-auto">
				<table className="w-full min-w-[52rem] border-collapse text-left text-ui">
					<thead>
						<tr className="border-b border-line text-meta text-ink-2">
							<th className="py-2 pr-4 font-medium">Face</th>
							<th className="py-2 pr-4 font-medium">Look</th>
							<th className="py-2 pr-4 font-medium">Drawn as</th>
							<th className="py-2 pr-4 font-medium">Signals, and where banda knows them</th>
							<th className="py-2 font-medium">Shown on</th>
						</tr>
					</thead>
					<tbody>
						{REFERENCE.map((each) => {
							const drawn = lookOf(each.look, each.glad ?? false);
							const name = `${each.look}${each.glad === "nod" ? " + nod" : each.glad ? " + glad" : ""}${each.paused ? " + dim" : ""}${each.line === undefined ? "" : " (line)"}`;
							return (
								<tr key={name} className="border-b border-line-soft align-top">
									<td className="py-3 pr-4">
										{each.line === undefined ? (
											<Face {...MARA} state={each.look} glad={each.glad ?? false} paused={each.paused ?? false} />
										) : (
											<WorkingLine who={[MARA]} text={each.line} thinking={each.look === "thinking"} />
										)}
									</td>
									<td className="py-3 pr-4 whitespace-nowrap">
										<code className="text-meta">{name}</code>
									</td>
									<td className="py-3 pr-4 whitespace-nowrap text-meta text-ink-2">
										{drawnName(drawn.state)} / {drawn.mood}
										{drawn.rest === undefined ? "" : `, then rests: ${drawnName(drawn.rest)}`}
									</td>
									<td className="py-3 pr-4">
										<ul className="flex flex-col gap-1.5">
											{each.signals.map((signal) => (
												<li key={signal.what}>
													<span className="text-ink">{signal.what}</span>
													<span className="block text-meta text-ink-2">{signal.source}</span>
												</li>
											))}
										</ul>
									</td>
									<td className="py-3 text-meta text-ink-2">{each.where}</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</Section>
	);
}
