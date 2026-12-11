import type { AvatarDefinition } from "open-bot-avatar";
import { validateBoundedAvatar } from "./avatar-geometry.ts";

export type AvatarValidation = { ok: true; definition: AvatarDefinition } | { ok: false; errors: string[] };

/**
 * A face a model proposed or designed: data only, checked exactly as an agent file's face is read
 * (validateBoundedAvatar), so a candidate that passes is one an agent file can hold. Bytes are capped before parsing.
 */
export function avatarCandidate(text: string): AvatarValidation {
	if (text.length > 16_384 || new TextEncoder().encode(text).byteLength > 16_384)
		return { ok: false, errors: ["The face definition is too large (16 KB maximum)."] };
	let input: unknown;
	try {
		input = JSON.parse(text);
	} catch {
		return { ok: false, errors: ["A face must be a JSON object."] };
	}
	const result = validateBoundedAvatar(input);
	return result.ok ? { ok: true, definition: result.value } : { ok: false, errors: result.errors };
}
