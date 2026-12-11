import type { AvatarDefinition } from "open-bot-avatar";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { AvatarFace } from "../../../src/core/avatar-face.ts";
import { Tile } from "../chat/Cards.tsx";
import { lookOf, moves } from "../chat/face-words.ts";
import type { FaceState } from "../chat/types.ts";
import { useGladBeat } from "../lib/glad.ts";
import { sameFace, singleFlight } from "./candidate.ts";
import { PreviewControls } from "./Preview.tsx";
import { AvatarRenderer } from "./Renderer.tsx";

/**
 * Previewing, toggling motion and leaving the card never writes identity. Only Use this face calls onUse; once the face is
 * the agent's, the card is just the preview, at the same width.
 */
export function AvatarCandidateCard({
	definition,
	current,
	name,
	onUse,
}: {
	definition: AvatarDefinition;
	current: AvatarFace;
	name: string;
	onUse: (face: AvatarFace) => Promise<void>;
}) {
	const [look, setLook] = useState<FaceState>("idle");
	const [glad, setGlad] = useState(false);
	const [cheered, cheer] = useGladBeat();
	const [state, setState] = useState<"preview" | "saving" | "failed">("preview");
	const [once] = useState(singleFlight);
	const same = sameFace(current, definition);
	const use = async () => {
		if (same) return;
		await once(async () => {
			setState("saving");
			try {
				await onUse({ definition, color: current.color });
				setState("preview");
				cheer();
			} catch {
				setState("failed");
			}
		});
	};
	return (
		<Tile className="flex w-[22rem] max-w-full flex-col gap-3 p-4">
			<div>
				<p className="text-meta text-ink-2">Face preview for {name}</p>
				<p className="text-body font-semibold text-ink">{definition.name}</p>
			</div>
			<div
				role="img"
				aria-label={`${definition.name}, face preview`}
				className="flex items-center justify-center rounded-tile bg-paper-3 py-4"
			>
				<AvatarRenderer
					definition={definition}
					color={current.color}
					size={128}
					animated={moves(lookOf(look, glad || cheered))}
					{...lookOf(look, glad || cheered)}
				/>
			</div>
			<PreviewControls
				label="Face preview"
				state={look}
				glad={glad}
				onState={setLook}
				onGlad={setGlad}
				className="self-center"
			/>
			{same ? null : (
				<>
					<p className="text-ui text-ink-2">Nothing changes until you use this face. Your colour stays the same.</p>
					<Button className="self-start" disabled={state === "saving"} onClick={() => void use()}>
						{state === "saving" ? "Applying…" : "Use this face"}
					</Button>
					{state === "failed" ? (
						<p role="alert" className="text-ui text-danger">
							Couldn't change the face. Check the agent's current settings and try again.
						</p>
					) : null}
				</>
			)}
		</Tile>
	);
}
