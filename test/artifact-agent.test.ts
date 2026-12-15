/**
 * An artifact says which agent published it, from wherever that agent's chat runs: a group's room, and a routine's run,
 * neither of which is a routed chat. Through a daemon whose faux model publishes a new path in each, read back as the
 * app reads it: the Library, and that agent's Library in its panel (`libraryOf` over the chat rows).
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { shaOf } from "../src/core/agents.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { ArtifactView, ChatRow, ControlView } from "../src/server/api.ts";
import { libraryOf } from "../web/src/lib/library.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until } from "./helpers.ts";

type Said = { role: string; content: unknown };
const textOf = (content: unknown) =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content.map((part: { text?: string }) => part.text ?? "").join("")
			: "";

const agentFile = (name: string) => `---\nname: ${name}\ndescription: ${name} things\ntools: [read]\n---\nBe brief.\n`;
const ROUTINE = "---\ndescription: Weekly report\ncron: 0 7 * * 1\n---\nPUBLISH weekly.md\n";

it("a new artifact from a group's room or a routine's run says its agent, and is in that agent's Library", async () => {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	faux.setResponses(
		Array.from({ length: 100 }, () => (ctx: { messages: readonly Said[] }) => {
			const last = ctx.messages.filter((m) => m.role !== "system").at(-1);
			if (last?.role === "toolResult") return fauxAssistantMessage("done");
			const path = /PUBLISH ([\w.]+)/.exec(textOf(last?.content))?.[1];
			if (path === undefined) return fauxAssistantMessage("ok");
			return fauxAssistantMessage([fauxToolCall("publish", { path })], { stopReason: "toolUse" });
		}) as never,
	);
	const daemon = await startDaemon({ home, port: 0, models, log: () => {}, box: hostBox(home) });
	const token = (await readDaemonFile(home))!.token!;
	const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			...init,
			headers: { authorization: `Bearer ${token}`, ...init.headers },
		});
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	const workspace = join(home, "workspace");
	const published = (name: string) =>
		until(async () => (await api<ArtifactView[]>("/artifacts")).find((each) => each.path === join(workspace, name)));
	/** The agent's Library as its panel lists it: by the agent, over the chat rows the shell has for it. */
	const library = async (agent: string) =>
		libraryOf(
			await api<ArtifactView[]>("/artifacts"),
			agent,
			new Set((await api<ChatRow[]>("/chats")).filter((row) => row.agent === agent).map((row) => row.chat)),
		).map((row) => row.title);
	try {
		await until(async () => existsSync(join(workspace, "agents", "sancho.md")));
		for (const [id, name] of [
			["researcher", "Researcher"],
			["writer", "Writer"],
		] as const)
			await api(`/agents/${id}`, { method: "PUT", body: JSON.stringify({ text: agentFile(name), base: null }) });

		// a group's room: the researcher's conversation in it publishes a path never published before
		const { room } = await api<{ room: number }>("/groups", {
			method: "POST",
			body: JSON.stringify({ members: ["researcher", "writer"] }),
		});
		await writeFile(join(workspace, "draft.md"), "# Launch\n");
		await api(`/groups/${room}/messages`, {
			method: "POST",
			body: JSON.stringify({ key: randomUUID(), text: "PUBLISH draft.md", mentions: ["researcher"] }),
		});
		const draft = await published("draft.md");
		expect(draft.agent).toBe("researcher");
		expect(draft.versions.map((version) => version.agent)).toEqual(["researcher"]);

		// a routine's run: the researcher's own routine publishes another new path
		await mkdir(join(workspace, "agents", "researcher", "routines"), { recursive: true });
		await writeFile(join(workspace, "agents", "researcher", "routines", "weekly.md"), ROUTINE);
		const routine = await until(async () =>
			(await api<ControlView>("/control")).routines.find((each) => each.name === "weekly" && each.change !== undefined),
		);
		await api(`/routines/${routine.id}/accept`, { method: "POST", body: JSON.stringify({ sha: shaOf(ROUTINE) }) });
		await writeFile(join(workspace, "weekly.md"), "# Week 1\n");
		await api(`/routines/${routine.id}/run`, { method: "POST", body: JSON.stringify({ key: "week-1" }) });
		const weekly = await published("weekly.md");
		expect(weekly.agent).toBe("researcher");
		expect(weekly.versions.map((version) => version.agent)).toEqual(["researcher"]);

		// both in the researcher's Library, though neither chat is a row of its; none in the writer's
		expect((await library("researcher")).sort()).toEqual(["Draft", "Weekly"]);
		expect(await library("writer")).toEqual([]);

		// the writer publishes a new version of the draft from the same room: the artifact still says the agent whose
		// chat first published it, the version says the writer, and the draft is in both Libraries (as it was on main)
		await writeFile(join(workspace, "draft.md"), "# Launch\n\nEdited.\n");
		await api(`/groups/${room}/messages`, {
			method: "POST",
			body: JSON.stringify({ key: randomUUID(), text: "PUBLISH draft.md", mentions: ["writer"] }),
		});
		const edited = await until(async () => {
			const found = await published("draft.md");
			return found.versions.length === 2 ? found : undefined;
		});
		expect(edited.agent).toBe("researcher");
		expect(edited.versions.map((version) => version.agent)).toEqual(["researcher", "writer"]);
		expect((await library("researcher")).sort()).toEqual(["Draft", "Weekly"]);
		expect(await library("writer")).toEqual(["Draft"]);
	} finally {
		await daemon.close();
	}
}, 60_000);
