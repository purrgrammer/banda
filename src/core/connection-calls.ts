/**
 * The tool calls banda made on each connection's server, by account, tool and what asked for them: some services bill
 * an app's owner per call. A tool that makes several requests is one call; listing a server's tools is none. One
 * bookkeeping doc. A call is counted before it is sent, so a process killed between the two leaves one more than went
 * out; only a count the store failed to write (logged) leaves one fewer.
 */

import type { Context } from "@earendil-works/chord/context";
import type { DocumentReader, Harness } from "@earendil-works/pi-durable";
import { defineDoc } from "@earendil-works/pi-durable";
import { context } from "./store.ts";

/**
 * What asked for a call: an agent's read in a chat, a write the owner approved, an object's card, a watch's look, a
 * sign-in's read of whom it is for.
 */
export type CallSource = "chat" | "approved" | "card" | "watch" | "sign-in";

export const CALL_SOURCES = ["chat", "approved", "card", "watch", "sign-in"] as const satisfies readonly CallSource[];

export type CallCounts = { [S in CallSource]?: number };

export type ConnectionCallsValue = {
	/**
	 * By connection, then account, then tool. The account is `""` for a connection that signs in to none, and for a
	 * sign-in's read of whom it is for, counted before the answer says which account it is.
	 */
	connections: { [connection: string]: { [account: string]: { [tool: string]: CallCounts } } };
};

export const ConnectionCalls = defineDoc<ConnectionCallsValue>({
	kind: "banda.connection-calls",
	version: 1,
	scope: "session",
	initial: () => ({ connections: {} }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 32,
});

/** Commits one call. It never rejects: a call about to go out is not stopped by failing to write it down. */
export type RecordCall = (connection: string, account: string, tool: string, source: CallSource) => Promise<void>;

/** A recorder of connection calls. A record that fails goes to `log`, and the call carries on. */
export function callRecorder(
	harness: Pick<Harness, "commit">,
	log: (line: string) => void = (line) => console.error(line),
): RecordCall {
	return async (connection, account, tool, source) => {
		try {
			await harness.commit(async (tx) => {
				const doc = await tx.doc(ConnectionCalls);
				doc.connections[connection] ??= {};
				const accounts = doc.connections[connection];
				accounts[account] ??= {};
				const tools = accounts[account];
				tools[tool] ??= {};
				const counts = tools[tool];
				counts[source] = (counts[source] ?? 0) + 1;
			}, context);
		} catch (error) {
			log(`call to ${connection} not recorded: ${error instanceof Error ? error.message : String(error)}`);
		}
	};
}

export type ConnectionCallRow = {
	connection: string;
	account: string;
	tool: string;
	total: number;
} & Required<CallCounts>;

/** Every connection, account and tool called, the most called first. */
export async function readConnectionCalls(
	reader: Pick<DocumentReader, "snapshot">,
	ctx: Context,
): Promise<ConnectionCallRow[]> {
	const rows: ConnectionCallRow[] = [];
	const doc = await reader.snapshot(ConnectionCalls, ctx);
	for (const [connection, accounts] of Object.entries(doc?.connections ?? {}))
		for (const [account, tools] of Object.entries(accounts))
			for (const [tool, counts] of Object.entries(tools)) {
				const row = { connection, account, tool, chat: 0, approved: 0, card: 0, watch: 0, "sign-in": 0, total: 0 };
				for (const source of CALL_SOURCES) {
					row[source] = counts[source] ?? 0;
					row.total += row[source];
				}
				rows.push(row);
			}
	return rows.sort(
		(a, b) =>
			b.total - a.total ||
			a.connection.localeCompare(b.connection) ||
			a.account.localeCompare(b.account) ||
			a.tool.localeCompare(b.tool),
	);
}
