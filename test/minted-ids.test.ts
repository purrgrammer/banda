/**
 * An id names one thing for good: an agent the owner removed, or a coding agent they added and removed, leaves what
 * the home still holds under its id (a group's member, a stored session), and the next one of the same name gets an
 * id of its own, never the removed one's.
 */
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import { Harnesses, type HarnessSession } from "../src/core/harness.ts";
import { context, openStore } from "../src/core/store.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { HarnessesView } from "../src/server/api/harnesses.ts";
import type { AgentView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until } from "./helpers.ts";

const MARA = "---\nname: Mara\ndescription: plans trips\n---\nPlan the trip.\n";

async function start(home: string) {
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const faux = fauxProvider();
	faux.setResponses(Array.from({ length: 50 }, () => fauxAssistantMessage("ok")));
	const models = createModels();
	models.setProvider(faux.provider);
	const daemon = await startDaemon({ home, port: 0, models, log: () => {}, box: hostBox(home) });
	const token = (await readDaemonFile(home))!.token!;
	const call = (path: string, init: RequestInit = {}) =>
		fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			...init,
			headers: { authorization: `Bearer ${token}`, ...init.headers },
		});
	const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
		const response = await call(path, init);
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });
	await until(() => existsSync(join(home, "workspace", "agents", "sancho.md")));
	return { daemon, call, api, json };
}

type Started = Awaited<ReturnType<typeof start>>;

/** Remove agent `id` as the owner does: its file goes from the box, and they accept the removal. */
async function remove(home: string, s: Started, id: string) {
	await rm(join(home, "workspace", "agents", `${id}.md`));
	await until(
		async () => (await s.api<AgentView[]>("/agents")).find((each) => each.name === id)?.change?.kind === "removed",
	);
	await s.api(`/agents/${id}/accept`, s.json("POST", { sha: null }));
}

const groupMembers = async (s: Started) =>
	(await s.api<{ room: number; members: string[] }[]>("/groups")).map(({ members }) => members);

it("an agent made again by the name of one removed is another agent: it is in none of the old one's groups", async () => {
	const home = await tempHome();
	const s = await start(home);
	try {
		await s.api("/agents/mara", s.json("PUT", { text: MARA, base: null }));
		await s.api("/groups", s.json("POST", { members: ["mara"], name: "Trips" }));
		await remove(home, s, "mara");
		// an older app still names the id itself: the removed one's is refused, and nothing is made
		const again = await s.call("/agents/mara", s.json("PUT", { text: MARA, base: null }));
		expect(again.status).toBe(409);
		expect(((await again.json()) as { error: string }).error).toMatch(/another name/);
		expect((await s.api<AgentView[]>("/agents")).map((each) => each.name)).not.toContain("mara");
		// this app sends the file, and the daemon names it
		const made = await s.api<{ id: string; agents: AgentView[] }>("/agents", s.json("POST", { text: MARA }));
		expect(made.id).toBe("mara-2");
		expect(made.agents.find((each) => each.name === "mara-2")?.accepted?.agent?.name).toBe("Mara");
		expect(await groupMembers(s)).toEqual([["mara"]]);
		// nor does a file the box writes under the removed id become it: the owner is told why it cannot be allowed
		await writeFile(join(home, "workspace", "agents", "mara.md"), MARA);
		const offered = await until(async () =>
			(await s.api<AgentView[]>("/agents")).find((each) => each.name === "mara" && each.change !== undefined),
		);
		expect(offered.change).toMatchObject({ kind: "added", errors: [expect.stringMatching(/another name/)] });
		const sha = (offered.change as { sha: string }).sha;
		expect((await s.call("/agents/mara/accept", s.json("POST", { sha }))).status).toBe(409);
		expect(await groupMembers(s)).toEqual([["mara"]]);
	} finally {
		await s.daemon.close();
	}
});

it("the daemon names a new agent from its file's name, past every agent present and every one removed", async () => {
	const home = await tempHome();
	const s = await start(home);
	try {
		const make = async (text: string) => (await s.api<{ id: string }>("/agents", s.json("POST", { text }))).id;
		expect(await make(MARA)).toBe("mara");
		expect(await make(MARA)).toBe("mara-2");
		await remove(home, s, "mara");
		expect(await make(MARA)).toBe("mara-3");
		expect(await make("---\nname: Ünïcode Friend!\ndescription: x\n---\nHi.\n")).toBe("unicode-friend");
		// a file with no name has nothing to be named from, and one that does not parse is refused as a save is
		const nameless = await s.call("/agents", s.json("POST", { text: "---\ndescription: x\n---\nHi.\n" }));
		expect(nameless.status).toBe(400);
		const broken = await s.call("/agents", s.json("POST", { text: "no frontmatter" }));
		expect(broken.status).toBe(400);
		expect((await s.api<AgentView[]>("/agents")).map((each) => each.name).sort()).toEqual([
			"mara-2",
			"mara-3",
			"sancho",
			"unicode-friend",
		]);
	} finally {
		await s.daemon.close();
	}
});

it("a coding agent added again by the name of one removed is another: the old one's sessions keep their own", async () => {
	const home = await tempHome();
	const command = `${process.execPath} acp`;
	let s = await start(home);
	try {
		const added = await s.api<HarnessesView>("/harnesses", s.json("POST", { service: "My agent", command }));
		expect(added.harnesses.find((each) => each.custom === true)?.name).toBe("my-agent");
	} finally {
		await s.daemon.close();
	}
	// a session it ran, as the store keeps one
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	await store.commit(async (tx) => {
		const session: HarnessSession = {
			chat: 1,
			agent: "sancho",
			harness: "my-agent",
			folder: join(home, "code"),
			prompt: "fix it",
			state: "done",
			at: 1,
			ended: 2,
			steps: [],
			dropped: 0,
			notes: [],
		};
		(await tx.doc(Harnesses)).sessions["1"] = session;
	}, context);
	await store.close(context);
	s = await start(home);
	try {
		await s.api("/harnesses/my-agent/remove", s.json("POST", {}));
		const after = await s.api<HarnessesView>("/harnesses", s.json("POST", { service: "My agent", command }));
		const mine = after.harnesses.filter((each) => each.custom === true);
		expect(mine.map((each) => each.name)).toEqual(["my-agent-2"]);
		// the old session is still the removed one's, not told as the new one's
		expect(after.sessions.map((each) => [each.harness, each.service])).toEqual([["my-agent", "my-agent"]]);
		// one of that name already there is refused, as before
		const twice = await s.call("/harnesses", s.json("POST", { service: "My agent", command }));
		expect(twice.status).toBe(409);
	} finally {
		await s.daemon.close();
	}
});
