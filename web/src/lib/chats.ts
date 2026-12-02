/**
 * The owner's chats as the app finds them (DESIGN.md "The app"): each agent's one chat, always the same, the row the
 * daemon marks as its main chat. Pure, for the tests.
 */
import type { ChatRow } from "../../../src/server/api.ts";

/** One permanent agent's stable main chat, once its first message started it. */
export const agentMainOf = (rows: readonly ChatRow[], agent: string): ChatRow | undefined =>
	rows.find((row) => row.main === true && row.agent === agent);
