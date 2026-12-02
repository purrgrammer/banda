/**
 * Released clients (DESIGN.md "Clients"): every request a released app sends is kept under test/fixtures/clients/,
 * with the outcome it gets, and never changes. A build that changes what one of them means either keeps the old meaning
 * for requests below the API number that changed it, or refuses them with words that say what to do; an entry's
 * outcome changes only for the second, and then says the words.
 *
 * Each is replayed against a daemon on a throwaway home, in the file's order, without `x-banda-api`, as that app sends
 * it: seeded through the API with one of each thing its placeholders name (and the box's own changes written where the
 * box writes them), each placeholder taken as the old app takes it, and GitHub served here as a connection banda could
 * ship.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	type Context as ModelContext,
} from "@earendil-works/pi-ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shaOf } from "../src/core/agents.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { API } from "../src/server/api.ts";
import { githubObjectDefinition, startGithubObjects } from "./fixtures/github-objects.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { until } from "./helpers.ts";

type Outcome = { readonly status: number; readonly reads?: readonly string[]; readonly words?: string };
type Entry = {
	readonly method: string;
	readonly path: string;
	readonly body?: unknown;
	readonly upload?: { readonly type: string; readonly name: string; readonly text: string };
	readonly stream?: readonly string[];
	readonly bytes?: true;
	readonly outcome: Outcome;
};

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/clients/0.1.0.json", import.meta.url), "utf8")) as {
	readonly requests: readonly Entry[];
};

const CURRO = "---\nname: Curro\ndescription: Drafts summaries\n---\nCurro drafts summaries.\n";
const MARA = "---\nname: Mara\ndescription: Follows things\nconnections: [github]\n---\nFollow things for the owner.\n";

const textOf = (content: unknown) =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content.map((part: { text?: string }) => part.text ?? "").join("")
			: "";

/** The model: asks a question, sends the owner a file or publishes one, when the owner's message says to; else a word. */
function respond(ctx: ModelContext) {
	const last = ctx.messages.at(-1);
	if (last?.role === "toolResult") return fauxAssistantMessage("done");
	const said = textOf([...ctx.messages].reverse().find((message) => message.role === "user")?.content);
	if (said.startsWith("ask "))
		return fauxAssistantMessage([fauxToolCall("ask_user", { question: said.slice(4) })], { stopReason: "toolUse" });
	if (said.startsWith("send "))
		return fauxAssistantMessage([fauxToolCall("message_user", { text: "Here.", files: [said.slice(5)] })], {
			stopReason: "toolUse",
		});
	if (said.startsWith("publish "))
		return fauxAssistantMessage([fauxToolCall("publish", { path: said.slice(8), title: "Trip" })], {
			stopReason: "toolUse",
		});
	return fauxAssistantMessage("ok");
}

type Answer = { readonly status: number; readonly body: unknown; readonly text: string };

/**
 * A daemon on a throwaway home that outlives each case: the replay is one owner's session, so the home is this file's,
 * removed after it, not each case's (`tempHome`).
 */
async function started() {
	const home = await mkdtemp(join(tmpdir(), "banda-clients-"));
	const github = await startGithubObjects({ auth: "oauth" });
	github.user = "owner";
	const shipped = join(home, "shipped");
	await mkdir(shipped, { recursive: true });
	await writeFile(join(shipped, "github.json"), githubObjectDefinition(github.url));
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const web = join(home, "web");
	await mkdir(web, { recursive: true });
	await writeFile(join(web, "index.html"), "<!doctype html><title>banda</title>");
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	faux.setResponses(Array.from({ length: 500 }, () => respond as never));
	const daemon = await startDaemon({ home, port: 0, models, box: hostBox(home), shipped, web, log: () => {} });
	const base = `http://127.0.0.1:${daemon.port}`;
	const token = (await readDaemonFile(home))!.token!;
	/** A request as the v0.1.0 app makes it: the token, JSON, and no `x-banda-api`. */
	const ask = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
		const response = await fetch(`${base}${path}`, {
			method,
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
			...(body === undefined
				? {}
				: { body: typeof body === "string" || body instanceof Blob ? body : JSON.stringify(body) }),
		});
		const text = await response.text();
		let parsed: unknown;
		try {
			parsed = JSON.parse(text);
		} catch {
			parsed = undefined;
		}
		return { status: response.status, body: parsed, text } satisfies Answer;
	};
	const get = async <T>(path: string): Promise<T> => {
		const answer = await ask("GET", path);
		if (answer.status !== 200) throw new Error(`${path}: ${answer.status} ${answer.text}`);
		return answer.body as T;
	};
	return { home, token, daemon, github, ask, get, workspace: join(home, "workspace") };
}

type Started = Awaited<ReturnType<typeof started>>;

/** Read a stream's first frames until each event type named has come; the types seen, and the frames. */
async function streamed(
	s: Started,
	path: string,
	types: readonly string[],
): Promise<{ status: number; seen: string[]; frames: { type: string }[] }> {
	const stop = new AbortController();
	const response = await fetch(`http://127.0.0.1:${s.daemon.port}${path}`, {
		headers: { authorization: `Bearer ${s.token}` },
		signal: stop.signal,
	});
	const seen: string[] = [];
	const frames: { type: string }[] = [];
	if (response.body === null || !response.ok) return { status: response.status, seen, frames };
	const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let text = "";
	const deadline = setTimeout(() => stop.abort(), 15_000);
	try {
		while (!types.every((type) => seen.includes(type))) {
			const { value, done } = await reader.read();
			if (done) break;
			text += value;
			for (const frame of text.split("\n\n").slice(0, -1))
				if (frame.startsWith("data: ")) {
					const event = JSON.parse(frame.slice(6)) as { type: string; event?: { type: string } };
					frames.push(event);
					seen.push(event.type, ...(event.event === undefined ? [] : [event.event.type]));
				}
			text = text.slice(text.lastIndexOf("\n\n") + 2);
		}
	} catch {
		// aborted at the deadline: what came is what is checked
	} finally {
		clearTimeout(deadline);
		stop.abort();
	}
	return { status: response.status, seen, frames };
}

/** Every object in `value`, deep. */
const objects = (value: unknown): Record<string, unknown>[] =>
	value === null || typeof value !== "object"
		? []
		: Array.isArray(value)
			? value.flatMap(objects)
			: [value as Record<string, unknown>, ...Object.values(value).flatMap(objects)];

describe("the v0.1.0 app", () => {
	let s: Started;
	/** What each request answered, by its method and path as the fixture writes it: later placeholders read it. */
	const answered = new Map<string, Answer>();

	beforeAll(async () => {
		s = await started();
		await until(async () => existsSync(join(s.workspace, "agents", "sancho.md")));
		// one of each thing the placeholders name, through the API, as the owner and the agents make them
		await s.ask("PUT", "/api/agents/curro", { text: CURRO, base: null });
		await s.ask("PUT", "/api/agents/mara", { text: MARA, base: null });
		await s.ask("POST", "/api/capabilities/connections/github/add", {});
		const signin = (await s.ask("POST", "/api/capabilities/connections/github/signin", { agent: "mara" })).body as {
			url: string;
		};
		const consent = await fetch(signin.url, { redirect: "manual" });
		await fetch(consent.headers.get("location") as string, { redirect: "manual" });
		await until(
			async () =>
				(await s.get<{ connections: { name: string; state: string }[] }>("/api/capabilities")).connections.find(
					(each) => each.name === "github",
				)?.state === "connected",
		);
		const say = async (text: string, thread = randomUUID()) => {
			const posted = (await s.ask("POST", "/api/messages", { id: randomUUID(), thread, text })).body as {
				chat: number;
			};
			await until(async () => {
				const rows = await s.get<{ chat: number; state: string }[]>("/api/chats");
				return rows.find((row) => row.chat === posted.chat)?.state !== "running";
			});
			return posted.chat;
		};
		await writeFile(join(s.workspace, "notes.txt"), "tea at five\n");
		chat = await say("send notes.txt");
		await say("ask Which colour?");
		await say("ask Which day?");
		await until(async () => (await s.get<{ waits: unknown[] }>("/api/status")).waits.length === 2);
		await writeFile(join(s.workspace, "trip.md"), "# Trip\n\nLisbon.\n");
		await say("publish trip.md");
		await until(async () => (await s.get<unknown[]>("/api/artifacts")).length === 1);
	}, 120_000);

	afterAll(async () => {
		await s?.daemon.close();
		await s?.github.close();
		if (s !== undefined) await rm(s.home, { recursive: true, force: true });
	});

	let chat = 0;
	const last = <T>(key: string) => answered.get(key)?.body as T;
	const agentView = async (name: string) =>
		(await s.get<{ name: string; accepted?: { sha: string }; change?: { sha?: string } }[]>("/api/agents")).find(
			(each) => each.name === name,
		);
	const control = () =>
		s.get<{
			routines: { name: string; accepted?: { sha: string }; change?: { sha?: string } }[];
			permissions: { id: string }[];
		}>("/api/control");
	/** The id of the watch the owner made, as the answer gives it. */
	const watchId = () => last<{ id: string }>("POST /api/watches").id;
	/** That watch's view, as the shell's watches event says it. */
	const watchView = async () => {
		const { frames } = await streamed(s, "/api/events", ["watches"]);
		const event = frames.find((frame) => frame.type === "watches") as
			| {
					watches: {
						id: string;
						name: string;
						path?: string;
						accepted?: { sha: string };
						change?: { sha?: string };
					}[];
			  }
			| undefined;
		return event?.watches.find((each) => each.id === watchId());
	};
	const github = async () =>
		(
			await s.get<{
				connections: { name: string; accepted?: { version: string }; accounts?: { account: string }[] }[];
			}>("/api/capabilities")
		).connections.find((each) => each.name === "github");
	const artifact = async () => {
		const [first] = await s.get<{ id: string }[]>("/api/artifacts");
		return s.get<{ id: string; versions: { n: number }[] }>(`/api/artifacts/${first?.id}`);
	};
	/** The call that sent the owner a file, as the chat's transcript holds it. */
	const sent = async () =>
		objects((await s.get<{ items: unknown[] }>(`/api/chats/${chat}/items`)).items).find(
			(each) => each.name === "message_user" && typeof each.id === "string",
		)?.id;

	/** Each placeholder, as the old app takes it (the fixture's `from`), read when an entry needs it. */
	const values: Record<string, () => Promise<unknown>> = {
		uuid: async () => randomUUID(),
		chat: async () => chat,
		entry: async () => {
			const { items } = await s.get<{ items: { id: number }[] }>(`/api/chats/${chat}/items`);
			return items.at(-1)?.id;
		},
		blob: async () => last<{ sha: string }>("POST /api/blobs").sha,
		message: sent,
		n: async () => 0,
		wait: async () => (await s.get<{ waits: { key: string }[] }>("/api/status")).waits[0]?.key,
		other_wait: async () => (await s.get<{ waits: { key: string }[] }>("/api/status")).waits[0]?.key,
		permission: async () => (await control()).permissions[0]?.id,
		agent: async () => "curro",
		agent_sha: async () => (await agentView("curro"))?.accepted?.sha,
		agent_change: async () => (await agentView("curro"))?.change?.sha,
		fact: async () =>
			(await s.get<{ facts: { id: string; text: string }[] }>("/api/memory")).facts.find((each) =>
				each.text.includes("tea"),
			)?.id,
		routine: async () => last<{ name: string }>("POST /api/routines").name,
		routine_sha: async () =>
			(await control()).routines.find((each) => each.name === last<{ name: string }>("POST /api/routines").name)
				?.accepted?.sha,
		routine_change: async () =>
			(await control()).routines.find((each) => each.name === last<{ name: string }>("POST /api/routines").name)?.change
				?.sha,
		watcher: async () => "mara",
		watch: async () => (await watchView())?.name,
		watch_sha: async () => (await watchView())?.accepted?.sha,
		watch_change: async () => (await until(async () => (await watchView())?.change))?.sha,
		skill: async () => "tea",
		// the box's SKILL.md is in effect as soon as the daemon reads it (reconcileSkills), so the app that asks sees it
		// accepted rather than as a change; what it accepts is then the box's bytes, the sha of the file it shows
		skill_change: async () => {
			const tea = (
				await s.get<{ name: string; accepted?: { text: string }; change?: { sha?: string } }[]>("/api/skills")
			).find((each) => each.name === "tea");
			return tea?.change?.sha ?? (tea?.accepted === undefined ? undefined : shaOf(tea.accepted.text));
		},
		shipped_skill: async () => (last("GET /api/skills/shipped") as { skills: { name: string }[] }).skills[0]?.name,
		provider: async () => last<{ id: string }>("POST /api/custom-providers").id,
		connection: async () => "github",
		connection_version: async () => (await github())?.accepted?.version,
		account: async () => (await github())?.accounts?.[0]?.account,
		room: async () => last<{ room: number }>("POST /api/groups").room,
		latest: async () => last<{ latest: number }>("GET /api/groups/{room}").latest,
		artifact: async () => (await artifact()).id,
		version: async () => (await artifact()).versions[0]?.n,
		newest: async () => (await artifact()).versions.at(-1)?.n,
	};

	/** What the box writes before a request answers it, as an agent would: the change the app then shows. */
	const before: Record<string, () => Promise<void>> = {
		"POST /api/agents/{agent}/accept": async () => {
			await writeFile(join(s.workspace, "agents", "curro.md"), `${CURRO}At length.\n`);
			await until(async () => (await agentView("curro"))?.change !== undefined);
		},
		"POST /api/agents/{agent}/decline": async () => {
			await writeFile(join(s.workspace, "agents", "curro.md"), `${CURRO}Again.\n`);
			await until(async () => (await agentView("curro"))?.change !== undefined);
		},
		"POST /api/routines/{routine}/accept": async () => {
			const name = last<{ name: string }>("POST /api/routines").name;
			const file = join(s.workspace, "agents", "sancho", "routines", `${name}.md`);
			await writeFile(file, (await readFile(file, "utf8")).replace("Say what is on today.", "Say what is on."));
			await until(async () => (await control()).routines.find((each) => each.name === name)?.change !== undefined);
		},
		"POST /api/watches/{watch}/accept": async () => watchChange("Tell me when it is merged, in a word."),
		"POST /api/watches/{watch}/decline": async () => watchChange("Tell me nothing."),
		"POST /api/skills/{skill}/accept": async () => {
			await writeFile(
				join(s.workspace, "skills", "tea", "SKILL.md"),
				"---\nname: tea\ndescription: Brews tea\n---\nBrew it hot.\n",
			);
		},
		"POST /api/skills": async () => {
			await writeFile(
				join(s.workspace, "skills", "tea", "SKILL.md"),
				"---\nname: tea\ndescription: Brews tea\n---\nBrew it cold.\n",
			);
		},
	};

	/** The box changes what the owner's watch asks, in its file, as its agent would. */
	async function watchChange(ask: string) {
		const path = (await watchView())?.path;
		if (path === undefined) throw new Error("the owner's watch has no file");
		const file = join(s.workspace, path);
		const text = await readFile(file, "utf8");
		await writeFile(file, text.replace(/\n---\n[\s\S]*$/, `\n---\n${ask}\n`));
		await until(async () => (await watchView())?.change);
	}

	/** `template` with each `{placeholder}` the old app's value: a whole-string one keeps the value's type. */
	async function filled(template: unknown): Promise<unknown> {
		if (typeof template === "string") {
			const whole = /^\{([a-z_]+)\}$/.exec(template);
			if (whole !== null) return await value(whole[1] as string);
			let text = template;
			for (const [match, name] of template.matchAll(/\{([a-z_]+)\}/g))
				text = text.replace(match, String(await value(name as string)));
			return text;
		}
		if (Array.isArray(template)) return Promise.all(template.map(filled));
		if (template !== null && typeof template === "object")
			return Object.fromEntries(
				await Promise.all(Object.entries(template).map(async ([key, each]) => [key, await filled(each)])),
			);
		return template;
	}

	async function value(name: string): Promise<unknown> {
		const read = values[name];
		if (read === undefined) throw new Error(`no value for {${name}}`);
		const got = await read();
		if (got === undefined) throw new Error(`{${name}} has no value yet`);
		return got;
	}

	for (const entry of FIXTURE.requests) {
		const key = `${entry.method} ${entry.path}`;
		it(`${key}: ${entry.outcome.words === undefined ? entry.outcome.status : `refused, ${entry.outcome.status}`}`, async () => {
			await before[key]?.();
			const path = (await filled(entry.path)) as string;
			if (entry.stream !== undefined) {
				const { status, seen } = await streamed(s, path, entry.stream);
				expect(status).toBe(entry.outcome.status);
				for (const type of entry.stream) expect(seen, type).toContain(type);
				return;
			}
			const answer =
				entry.upload === undefined
					? await s.ask(entry.method, path, entry.body === undefined ? undefined : await filled(entry.body))
					: await s.ask(entry.method, path, new Blob([entry.upload.text]), {
							"content-type": entry.upload.type,
							"x-file-name": encodeURIComponent(entry.upload.name),
						});
			answered.set(key, answer);
			expect(answer.status, answer.text).toBe(entry.outcome.status);
			if (entry.outcome.words !== undefined)
				expect((answer.body as { error?: string }).error).toBe(await filled(entry.outcome.words));
			for (const field of entry.outcome.reads ?? []) {
				if (field.startsWith("[].")) {
					const list = answer.body as Record<string, unknown>[];
					expect(Array.isArray(list) && list.length > 0, field).toBe(true);
					for (const each of list) expect(each, field).toHaveProperty(field.slice(3));
				} else expect(answer.body, field).toHaveProperty(field);
			}
		});
	}

	it("today's app says the API it speaks, and the daemon answers its own and the build it runs", async () => {
		const status = await s.get<{ api: number; version: string }>("/api/status");
		expect(status.api).toBe(API);
		const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
			version: string;
		};
		expect(status.version).toBe(version);
	});
});
