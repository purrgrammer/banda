/**
 * A routine runs as the agent whose folder holds it, whoever wrote it, through the daemon's API as the app answers:
 * Curro's plain `write` into Sancho's folder, allowed, runs as Sancho;
 * the lead's write into Curro's folder runs as Curro, with Curro's instructions and none of the lead's; a target archived
 * before Allow is refused; Sancho's own routine beside a shared one that wakes Sancho too says both will run, and
 * Curro's beside it (another agent's) does not. What the card says of it is web/src/chat/routine-card.ts.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	getCurrentTools,
	type Context as ModelContext,
} from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { shaOf } from "../src/core/agents.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { ControlView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until } from "./helpers.ts";

const NAME = "weekly-summary-draft";
const CURRO =
	"---\nname: Curro\ndescription: Drafts summaries\ntools: [read, write]\n---\nCURRO INSTRUCTIONS: be brief.\n";
const SHARED = "---\ndescription: Weekly summary draft\ncron: 0 7 * * 1\n---\nSHARED ASK: the old shared one.\n";
const PROBE = "---\ndescription: Probe by Curro\ncron: 0 6 * * 1\n---\nPROBE ASK written by Curro.\n";

const textOf = (content: unknown) =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content.map((part: { text?: string }) => part.text ?? "").join("")
			: "";

async function daemonOn(home: string) {
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	const requests: { system: string; text: string }[] = [];
	const plans: { [said: string]: { tool: string; args: object } } = {
		"sancho schedules": {
			tool: "schedule",
			args: { name: NAME, description: "Sancho weekly summary", cron: "30 8 * * 2", ask: "SANCHO ASK: draft it." },
		},
		"curro schedules": {
			tool: "schedule",
			args: { name: NAME, description: "Curro weekly summary", cron: "30 9 * * *", ask: "CURRO ASK: draft it." },
		},
		"sancho writes into curro": {
			tool: "write",
			args: {
				path: "agents/curro/routines/probe2.md",
				content: "---\ndescription: Probe by Sancho\ncron: 0 5 * * 1\n---\nPROBE2 ASK written by Sancho.\n",
			},
		},
		"sancho writes into curro again": {
			tool: "write",
			args: {
				path: "agents/curro/routines/probe3.md",
				content: "---\ndescription: Probe three\ncron: 0 4 * * 1\n---\nPROBE3 ASK.\n",
			},
		},
		"curro writes into sancho": {
			tool: "write",
			args: { path: "agents/sancho/routines/probe.md", content: PROBE },
		},
	};
	const respond = (ctx: ModelContext) => {
		const last = ctx.messages.filter((m) => m.role !== "system").at(-1);
		requests.push({
			system: JSON.stringify(ctx.messages.filter((m) => m.role === "system")),
			text: textOf(last?.content),
		});
		if (last?.role === "toolResult" && last.toolName !== "tool_search") return fauxAssistantMessage("done");
		const input = [...ctx.messages].reverse().find((message) => message.role === "user");
		const plan = plans[textOf(input?.content)];
		if (plan === undefined) return fauxAssistantMessage("nothing to say");
		if (!getCurrentTools(ctx.messages).some((tool) => tool.name === plan.tool))
			return fauxAssistantMessage([fauxToolCall("tool_search", { query: plan.tool, limit: 1 })], {
				stopReason: "toolUse",
			});
		return fauxAssistantMessage([fauxToolCall(plan.tool, plan.args as never)], { stopReason: "toolUse" });
	};
	faux.setResponses(Array.from({ length: 300 }, () => respond as never));
	const daemon = await startDaemon({ home, port: 0, models, box: hostBox(home), log: () => {} });
	const base = `http://127.0.0.1:${daemon.port}`;
	const token = (await readDaemonFile(home))!.token!;
	const api = async <T>(path: string, method = "GET", body?: object): Promise<T> => {
		const response = await fetch(`${base}/api${path}`, {
			method,
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
		return response.json() as Promise<T>;
	};
	return { daemon, base, token, api, requests };
}

it("a routine runs as the agent whose folder holds it, and a target archived before Allow is refused", async () => {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const { daemon, api, requests } = await daemonOn(home);
	const routines = async () => (await api<ControlView>("/control")).routines;
	/** The routine named `name` in `agent`'s folder, or the shared one, as the app reads it. */
	const at = async (name: string, agent?: string) =>
		(await routines()).find(
			(each) =>
				each.name === name && (agent === undefined ? each.shared === true : !each.shared && each.agent === agent),
		);
	const idOf = async (name: string, agent?: string) => {
		const id = (await at(name, agent))?.id;
		if (id === undefined) throw new Error(`no routine ${name}`);
		return id;
	};
	/** What the card's Allow sends: the change as the owner was shown it, unedited. */
	const allow = async (name: string, agent: string) => {
		const pending = (await at(name, agent))?.change as { sha: string };
		await api(`/routines/${await idOf(name, agent)}/accept`, "POST", { sha: pending.sha });
		await until(async () => (await at(name, agent))?.change === undefined);
	};
	const say = (text: string, agent: string) =>
		api("/messages", "POST", { id: randomUUID(), thread: `agent:${agent}`, agent, text });
	const workspace = join(home, "workspace");
	try {
		await until(async () => existsSync(join(workspace, "agents", "sancho.md")));
		await api("/agents/curro", "PUT", { text: CURRO, base: null });
		await mkdir(join(workspace, "routines"), { recursive: true });
		await writeFile(join(workspace, "routines", `${NAME}.md`), SHARED);
		await until(async () => (await at(NAME))?.change !== undefined);
		await api(`/routines/${await idOf(NAME)}/accept`, "POST", { sha: shaOf(SHARED) });
		await say("curro writes into sancho", "curro");
		await say("sancho schedules", "sancho");
		await until(async () => (await at("probe", "sancho"))?.change !== undefined, 30_000);
		await until(async () => (await at(NAME, "sancho"))?.change !== undefined, 30_000);

		// Curro wrote it into Sancho's folder: it runs as Sancho, with none of Curro's instructions
		await allow("probe", "sancho");
		await api(`/routines/${await idOf("probe", "sancho")}/run`, "POST", { key: "probe" });
		const probe = await until(async () => requests.find((each) => each.text.includes("PROBE ASK")), 30_000);
		expect(probe.system).not.toContain("CURRO INSTRUCTIONS");
		expect(probe.system).toContain("You are the owner's lead agent");
		expect(probe.system).toContain("Your stable agent id is sancho");

		// Sancho's own beside the shared one that wakes Sancho too is a twin; Curro's beside it is not
		expect((await at(NAME, "sancho"))?.twins).toBeDefined();
		await say("curro schedules", "curro");
		await until(async () => (await at(NAME, "curro"))?.change !== undefined, 30_000);
		expect((await at(NAME, "curro"))?.twins).toBeUndefined();

		// the lead writes into Curro's folder: it runs as Curro, with Curro's instructions and none of the lead's
		await allow(NAME, "sancho");
		await say("sancho writes into curro", "sancho");
		await until(async () => (await at("probe2", "curro"))?.change !== undefined, 30_000);
		await allow("probe2", "curro");
		await api(`/routines/${await idOf("probe2", "curro")}/run`, "POST", { key: "probe2" });
		const probe2 = await until(async () => requests.find((each) => each.text.includes("PROBE2 ASK")), 30_000);
		expect(probe2.system).toContain("CURRO INSTRUCTIONS");
		expect(probe2.system).toContain("Your stable agent id is curro");
		expect(probe2.system).not.toContain("You are the owner's lead agent");

		// the agent it would run as archived before Allow: refused, and nothing is accepted
		await say("sancho writes into curro again", "sancho");
		const third = await until(async () => {
			const found = await at("probe3", "curro");
			return found?.change === undefined ? undefined : found;
		}, 30_000);
		const agents = await api<{ accepted?: { agent?: { id: string }; text: string; sha: string } }[]>("/agents");
		const curro = agents.find((each) => each.accepted?.agent?.id === "curro")?.accepted;
		if (curro === undefined) throw new Error("Curro is not in effect");
		const archived = curro.text.replace("---\nCURRO", "state: archived\n---\nCURRO");
		expect(archived).not.toBe(curro.text);
		await api("/agents/curro", "PUT", { text: archived, base: curro.sha });
		await expect(
			api(`/routines/${third.id}/accept`, "POST", { sha: (third.change as { sha: string }).sha }),
		).rejects.toThrow(/409/);
		expect((await at("probe3", "curro"))?.accepted).toBeUndefined();
	} finally {
		await daemon.close();
	}
}, 120_000);
