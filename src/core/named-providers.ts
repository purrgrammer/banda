/**
 * The provider ids the home still names, whether or not a provider has the id now: what a new account or custom
 * provider must not be given, or it would take over what is kept under it.
 */
import type { Context } from "@earendil-works/chord/context";
import { type ConversationId, type DocumentReader, UsageDoc } from "@earendil-works/pi-durable";
import { Accepted, AgentChats, parseAgent } from "./agents.ts";
import { Companion } from "./companion.ts";
import { RoutineRuns } from "./routines.ts";
import { SystemUsage } from "./system-usage.ts";

/** Every provider id in the usage ledger (`provider/model`), the companion's choice and overrides, and agent files. */
export async function providersNamed(reader: Pick<DocumentReader, "snapshot">, ctx: Context): Promise<Set<string>> {
	const named = new Set<string>();
	const fromModel = (model: string) => named.add(model.split("/")[0] ?? model);
	const chats = new Set([
		...Object.keys((await reader.snapshot(RoutineRuns, ctx))?.runs ?? {}),
		...Object.keys((await reader.snapshot(AgentChats, ctx))?.chats ?? {}),
	]);
	for (const chat of chats)
		for (const model of Object.keys(
			(await reader.snapshot(UsageDoc, Number(chat) as ConversationId, ctx))?.models ?? {},
		))
			fromModel(model);
	for (const models of Object.values((await reader.snapshot(SystemUsage, ctx))?.systems ?? {}))
		for (const model of Object.keys(models)) fromModel(model);
	const choice = (await reader.snapshot(Companion, ctx)) ?? {};
	if (choice.provider !== undefined) named.add(choice.provider);
	for (const provider of Object.keys(choice.overrides ?? {})) named.add(provider);
	for (const [path, file] of Object.entries((await reader.snapshot(Accepted, ctx))?.files ?? {})) {
		const agent = /^agents\/([^/]+)\.md$/.exec(path)?.[1];
		const parsed = agent === undefined ? undefined : parseAgent(agent, file.text);
		if (parsed !== undefined && "agent" in parsed && parsed.agent.model !== undefined)
			named.add(parsed.agent.model.provider);
	}
	return named;
}
