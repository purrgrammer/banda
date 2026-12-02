import type { AvatarDefinition } from "open-bot-avatar";
import { saveEdit } from "../app/edits.ts";
import { showAgents, useShell } from "../lib/shell.ts";
import { AvatarCandidateCard } from "./CandidateCard.tsx";
import { candidateTarget } from "./candidate.ts";

/** The chat supplies the target, never model arguments. Applying reuses the owner's existing face-edit path. */
export function AvatarCandidateMessage({ agent, definition }: { agent: string; definition: AvatarDefinition }) {
	const shell = useShell();
	// Colour and the save's revision must come from the same accepted file, not separate SSE projections.
	const target = candidateTarget(shell, agent);
	if (target === undefined) return null;
	return (
		<AvatarCandidateCard
			definition={definition}
			current={target.current}
			name={target.name}
			onUse={(face) => saveEdit(agent, { face }, shell.agents, shell.companion, showAgents)}
		/>
	);
}
