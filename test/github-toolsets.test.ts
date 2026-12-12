/**
 * The GitHub connection banda ships asks GitHub's hosted server for every tool group, so an Actions run can be read
 * and watched. Against a fake that lists tools by endpoint as github-mcp-server's docs/remote-server.md says: its
 * default toolset at `/mcp/`, every toolset at `/mcp/x/all`.
 */
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, expect, it } from "vitest";
import { Accepted, AgentChats, shaOf } from "../src/core/agents.ts";
import { connectionTools } from "../src/core/connections.ts";
import { context } from "../src/core/store.ts";
import { createWatch, watches } from "../src/server/watches.ts";
import { openConnected, signInAsOwner } from "./fixtures/connected.ts";
import { startGithubObjects } from "./fixtures/github-objects.ts";
import { tempHome } from "./helpers.ts";

const SHIPPED = JSON.parse(readFileSync(new URL("../shipped/connections/github.json", import.meta.url), "utf8")) as {
	url: string;
	client?: string;
};
/** Tools of toolsets GitHub's default leaves out. */
const OUTSIDE_DEFAULT = ["actions", "notification", "discussion"];

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const close of cleanup.splice(0).reverse()) await close();
});

/** The shipped definition, its URL's path kept and its origin the fake's, connected and signed in for an agent. */
async function connect(path: string) {
	const fake = await startGithubObjects();
	cleanup.push(() => fake.close());
	const all = [
		...fake.tools,
		{
			name: "actions_run_trigger",
			description: "Trigger GitHub Actions workflow operations: run, re-run, cancel.",
			inputSchema: { type: "object", properties: { method: { type: "string" } }, required: ["method"] },
			readOnlyHint: false,
		},
	];
	fake.tools = all.filter((tool) => !OUTSIDE_DEFAULT.some((group) => tool.name.includes(group)));
	fake.toolsAt = (at) => (at === "/mcp/x/all" ? all : at === "/mcp/" ? fake.tools : []);
	const reads = fake.onCall;
	fake.onCall = async (tool, args, auth) =>
		tool === "actions_get" && args.method === "get_workflow_run"
			? { text: JSON.stringify({ id: args.resource_id, name: "ci", status: "in_progress", conclusion: null }) }
			: tool === "actions_list"
				? { text: JSON.stringify({ total_count: 1, jobs: [{ name: "unit", status: "in_progress" }] }) }
				: (reads as NonNullable<typeof reads>)(tool, args, auth);
	const home = await tempHome();
	const shipped = join(home, "shipped");
	await mkdir(shipped, { recursive: true });
	// GitHub's own OAuth client signs in on github.com: the fake registers one of its own instead
	const ship = async (at: string) => {
		const { client: _, ...definition } = { ...SHIPPED, url: new URL(at, fake.origin).href };
		await writeFile(join(shipped, "github.json"), JSON.stringify(definition));
	};
	await ship(path);
	const s = await openConnected({ home, respond: () => fauxAssistantMessage("done"), shipped, watchReads: true });
	cleanup.push(() => s.close());
	const agent = "---\nname: Reader\ndescription: Watches runs\nconnections: [github]\n---\nWatch.";
	await s.harness.commit(async (tx) => {
		const chat = Number((await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
		(await tx.doc(Accepted)).files["agents/reader.md"] = { text: agent, sha: shaOf(agent), at: 1 };
		(await tx.doc(AgentChats)).chats[chat] = "reader";
	}, context);
	await s.capabilities.addShipped("github");
	fake.user = "alice";
	expect(await signInAsOwner(s.capabilities, "github", { agent: "reader" })).toMatchObject({ ok: true });
	const tools = await s.harness.commit((tx) => connectionTools(tx), context);
	return { s, fake, tools, home, shipped, ship };
}

it("the shipped GitHub connection asks for every toolset, and lists Actions tools: reads read, a trigger asks", async () => {
	expect(new URL(SHIPPED.url).pathname).toBe("/mcp/x/all");
	const { tools } = await connect(new URL(SHIPPED.url).pathname);
	const read = Object.fromEntries(tools.map((tool) => [tool.tool, tool.read]));
	expect(read).toMatchObject({
		actions_get: true,
		actions_list: true,
		get_notification_details: true,
		get_discussion: true,
		// a write by the definition's reads, which come from upstream's ReadOnlyHint: it asks the owner
		actions_run_trigger: false,
	});
});

it("a watch of an Actions run reads the run and its jobs", async () => {
	const { s, fake } = await connect(new URL(SHIPPED.url).pathname);
	const made = await createWatch(
		s.harness,
		s.workspace,
		async () => {},
		(harness, id, ctx) => s.core.lookWatch(harness, id, ctx),
		{ agent: "reader", object: "https://github.com/acme/banda/actions/runs/20" },
		Date.now(),
	);
	expect(made.id).toBeTruthy();
	expect(fake.calls.map((call) => [call.tool, (call.args as { method?: string }).method])).toEqual([
		["actions_get", "get_workflow_run"],
		["actions_list", "list_workflow_jobs"],
	]);
});

it("the default endpoint, as banda asked before, neither lists nor calls Actions tools", async () => {
	const { tools, fake } = await connect("/mcp/");
	expect(tools.map((tool) => tool.tool).filter((name) => name.startsWith("actions_"))).toEqual([]);
	expect(tools.map((tool) => tool.tool)).toContain("pull_request_read");
	const token = [...fake.tokens][0] as string;
	const call = async (path: string) =>
		(await (
			await fetch(new URL(path, fake.origin), {
				method: "POST",
				headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "tools/call",
					params: {
						name: "actions_get",
						arguments: { method: "get_workflow_run", owner: "acme", repo: "banda", resource_id: "20" },
					},
				}),
			})
		).json()) as { result?: unknown; error?: unknown };
	expect(await call("/mcp/")).toMatchObject({ error: { message: "unknown tool: actions_get" } });
	expect(await call("/mcp/x/all")).toMatchObject({ result: {} });
});

it("an account connected at the old endpoint signs in again after the upgrade, and a watch says so until it does", async () => {
	const { s, fake, home, shipped, ship } = await connect("/mcp/");
	const made = await createWatch(
		s.harness,
		s.workspace,
		async () => {},
		(harness, id, ctx) => s.core.lookWatch(harness, id, ctx),
		{ agent: "reader", object: "https://github.com/acme/banda/pull/7" },
		Date.now(),
	);
	// the upgrade: banda starts again shipping the connection at /mcp/x/all
	await s.close();
	await ship(new URL(SHIPPED.url).pathname);
	const after = await openConnected({ home, respond: () => fauxAssistantMessage("done"), shipped, watchReads: true });
	cleanup.push(() => after.close());
	const github = async () => (await after.capabilities.view()).connections.find((c) => c.name === "github");
	expect(await github()).toMatchObject({ state: "sign-in", accounts: [{ stale: true }] });
	fake.calls.length = 0;
	const look = () => after.core.lookWatch(after.harness, made.id, context);
	const said = "GitHub needs a new sign-in";
	expect(await look()).toEqual({ outcome: "failed", why: said });
	expect(fake.calls).toEqual([]);
	// its row reads the account as Connections draws it, each time it is read
	const row = async () =>
		(await watches(after.harness, after.workspace, context, undefined, after.capabilities.staleOf)).find(
			(watch) => watch.id === made.id,
		);
	expect((await row())?.failed).toMatchObject({ why: said, stale: true });
	expect(await signInAsOwner(after.capabilities, "github", { agent: "reader" })).toMatchObject({ ok: true });
	const back = await github();
	expect([back?.state, back?.accounts?.map((account) => account.stale)]).toEqual(["connected", [undefined]]);
	// signed in: the row is clear before any look
	expect((await row())?.failed).toBeUndefined();
	expect(fake.calls).toEqual([]);
	expect((await look()).outcome).not.toBe("failed");
	expect(fake.calls.map((call) => call.tool)).toContain("pull_request_read");
});
