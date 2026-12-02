/** Settings → Usage's calls on connections: each row counted once in its connection and account, most called first. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ConnectionCallRow } from "../../../src/core/connection-calls.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { callsByAccount, sources } from "./connection-calls.ts";

const row: fc.Arbitrary<ConnectionCallRow> = fc
	.record({
		connection: fc.constantFrom("github", "gmail"),
		account: fc.constantFrom("ana", "bo"),
		tool: fc.constantFrom("read", "write", "list"),
		chat: fc.nat(9),
		approved: fc.nat(9),
		card: fc.nat(9),
		watch: fc.nat(9),
		"sign-in": fc.nat(9),
	})
	.map((one) => ({ ...one, total: one.chat + one.approved + one.card + one.watch + one["sign-in"] }));

describe("calls on connections, by account", () => {
	it("keeps every row once, in its own connection and account, with totals that add up, most called first", () => {
		fc.assert(
			fc.property(fc.array(row, { maxLength: 12 }), (rows) => {
				const groups = callsByAccount(rows);
				expect(groups.flatMap((group) => group.tools)).toHaveLength(rows.length);
				for (const group of groups) {
					for (const tool of group.tools)
						expect([tool.connection, tool.account]).toEqual([group.connection, group.account]);
					for (const [source] of sources)
						expect(group[source]).toBe(group.tools.reduce((sum, tool) => sum + tool[source], 0));
					expect(group.total).toBe(group.tools.reduce((sum, tool) => sum + tool.total, 0));
				}
				expect(new Set(groups.map((group) => `${group.connection}/${group.account}`)).size).toBe(groups.length);
				for (let n = 1; n < groups.length; n++)
					expect((groups[n - 1]?.total ?? 0) >= (groups[n]?.total ?? 0)).toBe(true);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
