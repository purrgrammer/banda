/** The tool calls banda made on connections' servers, grouped as Settings → Usage shows them. Pure: no DOM. */
import type { ConnectionCallRow } from "../../../src/core/connection-calls.ts";

/** What asked for a call, each with its column's name. */
export const sources = [
	["chat", "From agents"],
	["approved", "Approved"],
	["card", "Cards"],
	["watch", "Watches"],
	["sign-in", "Sign-ins"],
] as const;

export type CallGroup = Omit<ConnectionCallRow, "tool"> & { tools: ConnectionCallRow[] };

/** The rows by connection and account, the most called first; each keeps its tools, the most called first. */
export function callsByAccount(rows: readonly ConnectionCallRow[]): CallGroup[] {
	const groups = new Map<string, CallGroup>();
	for (const row of rows) {
		const key = JSON.stringify([row.connection, row.account]);
		const group = groups.get(key) ?? {
			connection: row.connection,
			account: row.account,
			chat: 0,
			approved: 0,
			card: 0,
			watch: 0,
			"sign-in": 0,
			total: 0,
			tools: [],
		};
		for (const [source] of sources) group[source] += row[source];
		group.total += row.total;
		group.tools.push(row);
		groups.set(key, group);
	}
	return [...groups.values()].sort((a, b) => b.total - a.total);
}
