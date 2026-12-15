/** An agent's accepted shape and colour. Motion lives in the face, never an orbit or working icon. */
import { UsersIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import type { AvatarFace } from "../../../src/core/avatar-face.ts";
import { AvatarRenderer } from "../avatar/Renderer.tsx";
import { useGlad } from "../lib/glad.ts";
import { faceLabel, type Glad, moves, seenLook, stackLabel, stackOrder } from "./face-words.ts";
import type { FaceState, Seen } from "./types.ts";

export type { FaceState } from "./types.ts";

export const FACE_SIZE = { mention: 20, message: 28, row: 40, panel: 64, hero: 96 } as const;
/** A size in pixels, or `text`: as tall as the words it sits among, whatever their size (a mention in a message). */
export type FaceSize = keyof typeof FACE_SIZE | "text";

/** One agent's face as it is drawn, alone or in a stack: its look, glad when the owner just did something for it. */
function Drawing({
	who,
	size,
	glad = false,
	follows = false,
	fill = false,
	className,
}: {
	who: Seen;
	size: number;
	glad?: Glad;
	follows?: boolean;
	fill?: boolean;
	className?: string;
}) {
	const gladdened = useGlad(who.id);
	const look = seenLook(who, glad || gladdened);
	return (
		<span
			className={cn(
				fill ? "block size-full" : "inline-flex",
				"transition-[opacity,filter] duration-[var(--duration-base)] motion-reduce:transition-none",
				who.paused && "opacity-45 grayscale-[60%]",
				className,
			)}
		>
			<AvatarRenderer
				definition={who.face.definition}
				color={who.face.color}
				size={size}
				fill={fill}
				animated={moves(look)}
				follows={follows}
				place={who.place}
				{...look}
			/>
		</span>
	);
}

export function Face({
	face,
	name,
	agent,
	place,
	size = "row",
	state = "idle",
	glad = false,
	waiting = false,
	paused = false,
	follows = false,
	className,
}: {
	face: AvatarFace;
	name: string;
	/** Whose face it is, where it shows what that agent does now: it is glad when the agent is. */
	agent?: string | undefined;
	/** The chat it is seen in (`Seen.place`). */
	place?: string | undefined;
	size?: FaceSize;
	state?: FaceState | undefined;
	/** Glad, whatever it does: its face was just chosen, it meets the owner. */
	glad?: Glad;
	/** Something of its waits on the owner, whatever its state says: said in its words alone. */
	waiting?: boolean;
	paused?: boolean | undefined;
	/** It looks at the pointer, and stays alive at rest: one large face that is the subject of its screen. */
	follows?: boolean;
	className?: string;
}) {
	const text = size === "text";
	return (
		<span
			role="img"
			aria-label={faceLabel(name, state, waiting, paused)}
			data-state={state}
			className={cn(
				"relative inline-flex shrink-0",
				// sized from the text, and centred on its capitals: an inline block with nothing in its lines has its
				// baseline at its bottom edge, so lowering that edge by half of what the face exceeds the capitals by centres it
				text && "inline-block size-[1.1em] align-[calc((1cap_-_1.1em)/2)]",
				className,
			)}
		>
			<Drawing
				who={{ face, name, state, paused, place, ...(agent === undefined ? {} : { id: agent }) }}
				size={text ? FACE_SIZE.mention : FACE_SIZE[size]}
				glad={glad}
				follows={follows}
				fill={text}
			/>
		</span>
	);
}

/** A chat's faces, as `facesOf` says them: one agent's, or its members' stack. */
export function Faces({
	faces,
	name,
	size = "row",
}: {
	faces: readonly Seen[];
	name: string;
	size?: "message" | "row" | "panel";
}) {
	const [first] = faces;
	if (faces.length !== 1 || first === undefined) return <FaceStack faces={faces} name={name} size={size} />;
	return (
		<Face
			face={first.face}
			name={name}
			agent={first.id}
			place={first.place}
			size={size}
			state={first.state}
			paused={first.paused}
		/>
	);
}

/** Two overlapping faces and a count. A working member is always visible. */
export function FaceStack({
	faces,
	name,
	size = "row",
	waiting: awaiting = false,
	className,
}: {
	faces: readonly Seen[];
	name: string;
	size?: "mention" | "message" | "row" | "panel";
	waiting?: boolean;
	className?: string;
}) {
	const box = FACE_SIZE[size];
	const faceSize = Math.round(box * 0.7);
	const offset = box - faceSize;
	const shown = stackOrder(faces).slice(0, 2);
	return (
		<span
			role="img"
			aria-label={stackLabel(name, faces, awaiting)}
			className={cn("relative inline-block shrink-0", className)}
			style={{ width: box, height: box }}
		>
			{faces.length === 0 ? (
				// a group nobody is in yet: an empty seat, not a blank
				<span
					aria-hidden="true"
					className="absolute inset-0 inline-flex items-center justify-center rounded-full border border-dashed border-line text-ink-3"
				>
					<UsersIcon style={{ width: box * 0.42, height: box * 0.42 }} />
				</span>
			) : null}
			{shown.map((who, i) => (
				<span
					key={who.id ?? who.name}
					aria-hidden="true"
					className="absolute inline-flex"
					style={{ left: i ? offset : 0, top: i ? offset : 0, zIndex: shown.length - i }}
				>
					<Drawing who={who} size={faceSize} />
				</span>
			))}
			{size !== "mention" && faces.length > shown.length && (
				<span
					aria-hidden="true"
					className="absolute -top-1 -right-1 z-10 inline-flex min-w-4 items-center justify-center rounded-full bg-paper-3 px-0.5 text-[9px] font-semibold leading-4 text-ink ring-1 ring-paper"
				>
					+{faces.length - shown.length}
				</span>
			)}
		</span>
	);
}
