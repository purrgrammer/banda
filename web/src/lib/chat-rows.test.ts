/**
 * A chat's tier is kept apart from the rest of its row: a tier picked changes the tier selector's view and nothing
 * else, so no other screen that reads the rows draws again; a tier unchanged keeps its view as it was.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TIERS } from "../../../src/core/tiers.ts";
import type { ChatRow } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { splitRows } from "./chat-rows.ts";

const row = (chat: number): fc.Arbitrary<ChatRow> =>
	fc.record(
		{
			chat: fc.constant(chat),
			origin: fc.constant({ kind: "web" } as unknown as ChatRow["origin"]),
			agent: fc.constantFrom("sancho", "curro"),
			title: fc.string({ maxLength: 6 }),
			state: fc.constantFrom("idle", "working") as fc.Arbitrary<ChatRow["state"]>,
			asks: fc.nat(3),
			unanswered: fc.nat(3),
			unread: fc.nat(3),
			reactions: fc.nat(3),
			read: fc.nat(9),
			tier: fc.constantFrom(...TIERS),
			custom: fc.constant(true as const),
		},
		{
			requiredKeys: ["chat", "origin", "agent", "title", "state", "asks", "unanswered", "unread", "reactions", "read"],
		},
	);
const rows = fc.uniqueArray(fc.nat(20), { maxLength: 6 }).chain((chats) => fc.tuple(...chats.map(row)));

describe("the shell's chat rows", () => {
	it("change only when something other than a tier changed, and an unchanged tier keeps its view", () => {
		fc.assert(
			fc.property(rows, fc.array(fc.option(fc.constantFrom(...TIERS), { nil: undefined })), (before, picked) => {
				const first = splitRows(before, { tiers: new Map(), rows: [] });
				const after = before.map((each, n) => (picked[n] === undefined ? each : { ...each, tier: picked[n] }));
				const second = splitRows(after, { tiers: first.tiers, rows: first.rows ?? [] });
				expect(second.rows).toBeUndefined();
				for (const each of after) {
					if (each.tier === undefined) expect(second.tiers.has(each.chat)).toBe(false);
					else {
						expect(second.tiers.get(each.chat)).toEqual({ tier: each.tier, custom: each.custom === true });
						const was = before.find((one) => one.chat === each.chat);
						if (was?.tier === each.tier) expect(second.tiers.get(each.chat)).toBe(first.tiers.get(each.chat));
					}
				}
				const renamed = after.map((each) => ({ ...each, title: `${each.title}!` }));
				if (renamed.length > 0)
					expect(splitRows(renamed, { tiers: second.tiers, rows: first.rows ?? [] }).rows).toBeDefined();
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
