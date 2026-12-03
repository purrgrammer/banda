/**
 * Artifacts (DESIGN.md "The app"): a file of the box published to the Library with every version it had, the owner's
 * edits and restores as versions of their own, written back into the box and told to the chat as the owner's words,
 * every version restorable byte for byte, and the bytes never served as a page on the daemon's origin.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createRegistry, type Harness } from "@earendil-works/pi-durable";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ARTIFACT_ID, Artifacts, defineArtifacts, publish, Refused, removeArtifact } from "../src/core/artifacts.ts";
import { BlobStore, Blobs } from "../src/core/blobs.ts";
import { context, openStore } from "../src/core/store.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { ArtifactView, ChatRow, Item } from "../src/server/api.ts";
import type { Deps } from "../src/server/routes/area.ts";
import { artifacts as artifactArea } from "../src/server/routes/artifacts.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome, until } from "./helpers.ts";
import { pbtRuns } from "./pbt.ts";

const HOUR = 60 * 60_000;
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

type Said = { role: string; content: unknown };
const textOf = (content: unknown) =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content.map((part: { text?: string }) => part.text ?? "").join("")
			: "";

/**
 * A daemon on a host box whose faux model publishes what each message names, `publish <path> [title] [| change]`, or
 * shows published artifacts again by id, `show <id> [<id>…]`.
 */
async function daemon() {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const web = join(home, "web");
	await mkdir(web, { recursive: true });
	await writeFile(join(web, "index.html"), "<!doctype html><title>banda</title>");
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	/** Every context the model was asked with: what it read. */
	const contexts: Said[][] = [];
	faux.setResponses(
		Array.from({ length: 200 }, () => (ctx: { messages: readonly Said[] }) => {
			contexts.push([...ctx.messages]);
			const last = ctx.messages.at(-1);
			// `publish+show <path>`: one run publishes, then shows by its id what that publish just drew
			const asked = [...ctx.messages].reverse().find((message) => message.role === "user");
			const again = /^publish\+show /.test(textOf(asked?.content));
			const made = /its id is ([0-9a-f]{16})/.exec(textOf(last?.content))?.[1];
			if (last?.role === "toolResult" && again && made !== undefined)
				return fauxAssistantMessage([fauxToolCall("message_user", { text: "Here it is.", artifacts: [made] })], {
					stopReason: "toolUse",
				});
			if (last?.role !== "user") return fauxAssistantMessage("done");
			const said = textOf(last.content).replace(/^publish\+show /, "publish ");
			// a message as the model wrote it, its arguments whole
			const whole = /^say (\{.*\})$/s.exec(said);
			if (whole !== null)
				return fauxAssistantMessage([fauxToolCall("message_user", JSON.parse(whole[1] ?? "{}"))], {
					stopReason: "toolUse",
				});
			const shown = /^show (.+)$/.exec(said);
			if (shown !== null)
				return fauxAssistantMessage(
					[fauxToolCall("message_user", { text: "Here it is again.", artifacts: (shown[1] ?? "").split(" ") })],
					{ stopReason: "toolUse" },
				);
			const published = /^publish (\S+)(?: ([^|]+))?(?: \| (.+))?$/.exec(said);
			if (published === null) return fauxAssistantMessage("ok");
			const [, path, title, change] = published;
			return fauxAssistantMessage(
				[
					fauxToolCall("publish", {
						path: path ?? "",
						...(title === undefined ? {} : { title: title.trim() }),
						...(change === undefined ? {} : { change }),
					}),
				],
				{ stopReason: "toolUse" },
			);
		}) as never,
	);
	const running = await startDaemon({ home, port: 0, models, log: () => {}, box: hostBox(home), web });
	const token = (await readDaemonFile(home))!.token!;
	const url = `http://127.0.0.1:${running.port}`;
	const call = (path: string, init: RequestInit = {}) =>
		fetch(`${url}/api${path}`, {
			...init,
			headers: { authorization: `Bearer ${token}`, ...init.headers },
		});
	const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
		const response = await call(path, init);
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	let thread = randomUUID();
	let chat: number | undefined;
	/** Say `text` in the one chat and wait for its run to end. */
	const say = async (text: string) => {
		const before = contexts.length;
		const posted = await api<{ chat: number }>("/messages", {
			method: "POST",
			body: JSON.stringify({ id: randomUUID(), text, ...(chat === undefined ? { thread } : { chat }) }),
		});
		chat = posted.chat;
		await until(
			async () =>
				contexts.length > before && (await api<ChatRow[]>("/chats")).find((row) => row.chat === chat)?.state === "idle",
		);
	};
	/** The chat's whole transcript, page after page. */
	const items = async () => {
		const all: Item[] = [];
		let after: number | undefined = 0;
		while (after !== undefined) {
			const page: { items: Item[]; next?: number } = await api(`/chats/${chat}/items?after=${after}`);
			all.push(...page.items);
			after = page.next;
		}
		return all as readonly Item[];
	};
	const library = () => api<ArtifactView[]>("/artifacts");
	const box = (path: string) => join(home, "workspace", path);
	/** The id the Library holds the artifact published from `path` under. */
	const idOf = async (path: string) => {
		const id = (await library()).find((artifact) => artifact.path === box(path))?.id;
		expect(id).toMatch(ARTIFACT_ID);
		return id as string;
	};
	/** Talk in another chat from now on. */
	const elsewhere = () => {
		thread = randomUUID();
		chat = undefined;
	};
	return { home, api, call, say, elsewhere, items, library, box, idOf, contexts, close: () => running.close() };
}

describe("artifacts in the daemon", () => {
	it("publish returns the id; a message shows it again at the version current then, and refuses an id not in the Library", async () => {
		const d = await daemon();
		try {
			await mkdir(join(d.home, "workspace"), { recursive: true });
			await writeFile(d.box("plan.md"), "# Friday\n");
			await d.say("publish plan.md Trip");
			const id = await d.idOf("plan.md");
			const result = (await d.items()).find((item) => item.role === "tool" && item.name === "publish");
			expect(result).toMatchObject({ error: false });
			expect(result?.role === "tool" && result.text).toMatch(
				new RegExp(`^Published as version 1; its id is ${id}\\. `),
			);
			await d.say(`show ${id}`);
			const shownResult = () =>
				d.items().then((items) => items.filter((item) => item.role === "tool" && item.name === "message_user"));
			expect((await shownResult()).at(-1)).toMatchObject({
				error: false,
				receipt: { kind: "artifacts", artifacts: [{ id, n: 1 }] },
			});
			// a new version later: the old message still names the one it showed
			await writeFile(d.box("plan.md"), "# Friday\n\nback at six\n");
			await d.say("publish plan.md");
			expect((await shownResult()).at(-1)).toMatchObject({ receipt: { artifacts: [{ id, n: 1 }] } });
			// an id the Library does not hold is refused, naming the chat's own
			await d.say("show 0123456789abcdef");
			const refused = (await shownResult()).at(-1);
			expect(refused).toMatchObject({ error: true });
			expect(refused?.role === "tool" && refused.text).toMatch(
				new RegExp(`^Not sent: no artifact 0123456789abcdef in the Library; this chat's are ${id} \\(Trip\\)`),
			);
		} finally {
			await d.close();
		}
	});

	it("tells the model what the owner sees: a publish's card, the same bytes as no new version, and an artifact linked in its words or shown as a card", async () => {
		const d = await daemon();
		try {
			await mkdir(join(d.home, "workspace"), { recursive: true });
			await writeFile(d.box("plan.md"), "# Friday\n");
			await writeFile(d.box("old.md"), "# Old\n");
			const results = async (name: string) =>
				(await d.items()).flatMap((item) => (item.role === "tool" && item.name === name ? [item] : []));
			const last = async (name: string) => (await results(name)).at(-1);
			// a first publish: the version it made, that the card shows now, and how to show or name it later
			await d.say("publish plan.md Trip plan");
			const id = await d.idOf("plan.md");
			expect((await last("publish"))?.text).toBe(
				`Published as version 1; its id is ${id}. The owner sees “Trip plan” here now, as its card at version 1; ` +
					`showing it again in this run adds nothing. Later, \`artifacts: ["${id}"]\` in a message shows its card ` +
					`again; \`[words](artifact:${id})\` in its text links it by its title.`,
			);
			// the same bytes again make no version, and the model is not told it made one
			await d.say("publish plan.md");
			expect((await last("publish"))?.text).toMatch(
				new RegExp(`^Unchanged: the file holds version 1's bytes, so no new version; its id is ${id}\\. `),
			);
			await writeFile(d.box("plan.md"), "# Friday\n\nback at six\n");
			await d.say("publish plan.md | back at six");
			expect((await last("publish"))?.text).toMatch(/^Published as version 2; .* as its card at version 2;/);

			// linked in the words and shown as a card, side by side: both, each said
			await d.say(`say ${JSON.stringify({ text: `See [my notes](artifact:${id}).`, artifacts: [id] })}`);
			expect(await last("message_user")).toMatchObject({
				error: false,
				text: "Sent. The owner sees “Trip plan” as its card, at version 2; “Trip plan” as a link in your words.",
				receipt: { kind: "artifacts", artifacts: [{ id, n: 2 }] },
			});
			// linked alone: no card, no receipt
			await d.say(`say ${JSON.stringify({ text: `Read [this](artifact:${id}) first.` })}`);
			const linked = await last("message_user");
			expect(linked).toMatchObject({ error: false, text: "Sent. The owner sees “Trip plan” as a link in your words." });
			expect(linked?.role === "tool" && linked.receipt).toBeFalsy();
			const sent = (await d.items()).filter((item) => item.role === "assistant");
			expect(JSON.stringify(sent)).toContain(`Read [this](artifact:${id}) first.`);

			// an id the Library does not hold, or one it held and the owner removed: nothing is sent, and the model
			// hears this chat's ids
			const count = (await results("message_user")).length;
			await d.say(`say ${JSON.stringify({ text: "See [it](artifact:0123456789abcdef)." })}`);
			await d.say("publish old.md Old notes");
			const old = await d.idOf("old.md");
			expect((await d.call(`/artifacts/${old}`, { method: "DELETE" })).ok).toBe(true);
			await d.say(`say ${JSON.stringify({ text: `See [the old one](artifact:${old}).` })}`);
			// not an artifact link: the scheme in another case, or no id
			await d.say(`say ${JSON.stringify({ text: `See [x](Artifact:${id}).` })}`);
			await d.say(`say ${JSON.stringify({ text: "Run [x](artifact:javascript:alert(1))." })}`);
			const refused = (await results("message_user")).slice(count).map((item) => item.role === "tool" && item);
			expect(refused.map((item) => item && [item.error, item.text])).toEqual([
				[true, `Not sent: no artifact 0123456789abcdef in the Library; this chat's are ${id} (Trip plan).`],
				[true, `Not sent: no artifact ${old} in the Library; this chat's are ${id} (Trip plan).`],
				[
					true,
					`Not sent: "Artifact:${id}" is no artifact link: link one as [words](artifact:<id>), its id as \`publish\` returned it.`,
				],
				[
					true,
					'Not sent: "artifact:javascript:alert(1)" is no artifact link: link one as [words](artifact:<id>), its id as `publish` returned it.',
				],
			]);
		} finally {
			await d.close();
		}
	}, 60_000);

	it("says a card is not drawn again when a publish of the same run drew it, and names another chat's artifact by its id", async () => {
		const d = await daemon();
		try {
			await mkdir(join(d.home, "workspace"), { recursive: true });
			await writeFile(d.box("plan.md"), "# Friday\n");
			const shownResults = async () =>
				(await d.items()).filter((item) => item.role === "tool" && item.name === "message_user");
			// one run: publish, then show it by its id; the app draws that version once, and the result says so
			await d.say("publish+show plan.md Trip plan");
			const id = await d.idOf("plan.md");
			const same = (await shownResults()).at(-1);
			expect(same).toMatchObject({
				error: false,
				text: "Sent. The owner sees “Trip plan” at version 1 as the card your publish drew in this run, not a second one.",
				// the receipt is what was asked: the app's once-per-run rule is what leaves the card out
				receipt: { kind: "artifacts", artifacts: [{ id, n: 1 }] },
			});
			// a later run shows it again: its own card
			await d.say(`show ${id}`);
			expect((await shownResults()).at(-1)).toMatchObject({
				error: false,
				text: "Sent. The owner sees “Trip plan” as its card, at version 1.",
			});
			// from another chat: the same artifact, shown or linked, named by its id, never its title from there
			d.elsewhere();
			await d.say(`say ${JSON.stringify({ text: `See [it](artifact:${id}).`, artifacts: [id] })}`);
			expect((await shownResults()).at(-1)).toMatchObject({
				error: false,
				text: `Sent. The owner sees the artifact ${id} as its card, at version 1; the artifact ${id} as a link in your words.`,
			});
		} finally {
			await d.close();
		}
	}, 60_000);

	it("reads artifact links as the app draws them: entities, escapes, references and titles count; code and escaped brackets do not", async () => {
		const d = await daemon();
		try {
			await mkdir(join(d.home, "workspace"), { recursive: true });
			await writeFile(d.box("plan.md"), "# Friday\n");
			await d.say("publish plan.md Trip plan");
			const id = await d.idOf("plan.md");
			const said = async (text: string) => {
				const words = `say ${JSON.stringify({ text })}`;
				await d.say(words);
				// this message's call's result: the first after the owner's words that asked for it, once its run ended (a
				// refused one is nudged, then noticed)
				const result = await until(async () => {
					const items = await d.items();
					const asked = items.map((item) => item.role === "user" && item.text === words).lastIndexOf(true);
					const after = asked < 0 ? [] : items.slice(asked);
					const found = after.find((item) => item.role === "tool" && item.name === "message_user");
					// its run ended: the chat idle once it went, and noticed once it was refused (and nudged)
					const idle = (await d.api<ChatRow[]>("/chats")).every((row) => row.state === "idle");
					const ended = found?.role === "tool" && (found.error ? after.at(-1)?.role === "notice" : idle);
					return ended ? found : undefined;
				});
				return result.role === "tool" ? [result.error, result.text] : undefined;
			};
			const never = "0123456789abcdef";
			const missing = `Not sent: no artifact ${never} in the Library; this chat's are ${id} (Trip plan).`;
			const linked = "Sent. The owner sees “Trip plan” as a link in your words.";
			const noLink = (href: string) =>
				`Not sent: ${JSON.stringify(href)} is no artifact link: link one as [words](artifact:<id>), its id as \`publish\` returned it.`;
			// what the app draws as a link to an id the Library never held is refused, however it is written
			expect(await said(`[x](&#97;rtifact:${never})`)).toEqual([true, missing]);
			expect(await said(`[x](&#x61;rtifact:${never})`)).toEqual([true, missing]);
			expect(await said(`[x](artifact\\:${never})`)).toEqual([true, missing]);
			expect(await said(`[x][r]\n\n[r]:\n  artifact:${never}`)).toEqual([true, missing]);
			expect(await said(`[x][r]\n\n[r]:\n  artifact:javascript:alert(1)`)).toEqual([
				true,
				noLink("artifact:javascript:alert(1)"),
			]);
			// a destination in brackets keeps its space, as the app's href does: no artifact link
			expect(await said(`[x](<artifact:${id} >)`)).toEqual([true, noLink(`artifact:${id}%20`)]);
			// what the app draws as a link to it: sent, and said
			expect(await said(`[x](&#97;rtifact:${id})`)).toEqual([false, linked]);
			expect(await said(`[x](artifact:${id} "its title")`)).toEqual([false, linked]);
			expect(await said(`[x][plan]\n\n[plan]: artifact:${id}`)).toEqual([false, linked]);
			// what the app draws as no link at all: sent as words, and nothing said of an artifact
			expect(await said("Write `[words](artifact:<id>)` to link one.")).toEqual([false, "Sent."]);
			expect(await said("```\n[x](artifact:nope)\n```")).toEqual([false, "Sent."]);
			expect(await said("\\[x\\](artifact:nope)")).toEqual([false, "Sent."]);
			expect(await said(`[unused]: artifact:${never}`)).toEqual([false, "Sent."]);
			// nor as an image, nor in raw HTML, which the app parses too
			expect(await said(`![x](artifact:${id})`)).toEqual([
				true,
				"Not sent: an artifact is linked, [words](artifact:<id>), never shown as an image.",
			]);
			expect(await said(`<a href="&#97;rtifact:${id}">x</a>`)).toEqual([
				true,
				"Not sent: link an artifact in markdown, [words](artifact:<id>), not in HTML.",
			]);
		} finally {
			await d.close();
		}
	}, 60_000);

	it("publishes versions, keeps the same bytes as one, and the owner's edit and restore reach the box and the chat", async () => {
		const d = await daemon();
		try {
			await mkdir(join(d.home, "workspace"), { recursive: true });
			await writeFile(d.box("plan.md"), "# Friday\n\n09:10 Porto → Lisbon\n");
			await d.say("publish plan.md Lisbon trip plan");
			const [first] = await d.library();
			expect(first).toMatchObject({
				id: expect.stringMatching(ARTIFACT_ID),
				title: "Lisbon trip plan",
				kind: "markdown",
				mimeType: "text/markdown",
				path: d.box("plan.md"),
			});
			expect(first?.versions.map((v) => [v.n, v.by])).toEqual([[1, "companion"]]);
			const id = first!.id;
			// the same bytes again: no new version, and the call still finds the one it published
			await d.say("publish plan.md");
			const again = (await d.library())[0]!;
			expect(again.versions).toHaveLength(1);
			expect(Object.values(again.published)).toEqual([1, 1]);
			// changed bytes: v2, with what changed
			await writeFile(d.box("plan.md"), "# Friday\n\n09:10 Porto → Lisbon\n18:00 back\n");
			await d.say("publish plan.md | added the return train");
			expect((await d.library())[0]?.versions.map((v) => [v.n, v.by, v.change])).toEqual([
				[1, "companion", undefined],
				[2, "companion", "added the return train"],
			]);

			// the owner's edit: v3, theirs, in the box, and told to the chat as their words
			const mine = "# Friday\n\n09:10 Porto → Lisbon\n19:30 back, later\n";
			const edited = await d.api<ArtifactView>(`/artifacts/${id}/versions`, {
				method: "POST",
				body: JSON.stringify({ text: mine, base: 2 }),
			});
			expect(edited.versions.at(-1)).toMatchObject({ n: 3, by: "owner", sha: sha(mine) });
			// the write-back moves the box's file aside for a moment: read past that
			const inBox = () => readFile(d.box("plan.md")).catch(() => Buffer.alloc(0));
			await until(async () => (await inBox()).toString() === mine);
			await until(async () => (await d.library())[0]?.versions[2]?.box === "written");
			const told = await until(async () =>
				(await d.items()).find((item) => item.role === "user" && item.text === "Edited “Lisbon trip plan” (v3)"),
			);
			// the app matches its card to the version by the entry's own {id, n}
			expect(told).toMatchObject({ artifact: { id, n: 3 } });
			// the model reads it, at its next run, as the owner's words
			await d.say("ping");
			const read = d.contexts.at(-1)!.map((m) => (m.role === "user" ? textOf(m.content) : ""));
			expect(
				read.some(
					(text) =>
						text.startsWith('The owner edited the artifact titled "Lisbon trip plan"') &&
						text.split("\n").includes("+ 19:30 back, later") &&
						text.split("\n").includes('- "18:00 back"'),
				),
			).toBe(true);

			// a stale base is refused, and nothing changes
			const stale = await d.call(`/artifacts/${id}/versions`, {
				method: "POST",
				body: JSON.stringify({ text: "lost", base: 2 }),
			});
			expect(stale.status).toBe(409);
			expect((await d.library())[0]?.versions).toHaveLength(3);

			// restore v1: v4 holds v1's bytes, in the box too
			const v1 = (await d.library())[0]!.versions[0]!;
			const restored = await d.api<ArtifactView>(`/artifacts/${id}/restore`, {
				method: "POST",
				body: JSON.stringify({ n: 1, base: 3 }),
			});
			expect(restored.versions.at(-1)).toMatchObject({ n: 4, by: "owner", restored: 1, sha: v1.sha });
			await until(async () => sha(await inBox()) === v1.sha);
			// every version, byte for byte, by its route
			for (const version of restored.versions) {
				const bytes = Buffer.from(await (await d.call(`/artifacts/${id}/versions/${version.n}`)).arrayBuffer());
				expect(sha(bytes)).toBe(version.sha);
			}
			// and its words, as JSON, for the app to show
			expect(await d.api<{ text: string }>(`/artifacts/${id}/versions/3/text`)).toEqual({ text: mine });
		} finally {
			await d.close();
		}
	}, 60_000);

	it("never overwrites a change the box made since: the owner's version stays the Library's, and the chat reads it", async () => {
		const d = await daemon();
		try {
			await mkdir(join(d.home, "workspace"), { recursive: true });
			await writeFile(d.box("notes.txt"), "one\n");
			await d.say("publish notes.txt Notes");
			const id = (await d.library())[0]!.id;
			// the companion changed the file and has not published it
			await writeFile(d.box("notes.txt"), "one\ntwo, the companion's\n");
			await d.api(`/artifacts/${id}/versions`, {
				method: "POST",
				body: JSON.stringify({ text: "one\nmine\n", base: 1 }),
			});
			await until(async () => (await d.library())[0]?.versions[1]?.box === "kept");
			expect(await readFile(d.box("notes.txt"), "utf8")).toBe("one\ntwo, the companion's\n");
			await d.say("ping");
			const read = d.contexts.at(-1)!.map((m) => (m.role === "user" ? textOf(m.content) : ""));
			expect(read.some((text) => text.includes("was left as it is") && text.split("\n").includes("+ mine"))).toBe(true);
		} finally {
			await d.close();
		}
	}, 60_000);

	it("serves a page's bytes only as a download, refuses to edit what is not text, and removes an artifact", async () => {
		const d = await daemon();
		try {
			await mkdir(join(d.home, "workspace"), { recursive: true });
			await writeFile(d.box("budget.html"), "<script>fetch('/api/chats')</script><h1>Budget</h1>");
			await d.say("publish budget.html Budget page");
			const [page] = await d.library();
			expect(page?.kind).toBe("page");
			const response = await d.call(`/artifacts/${page!.id}/versions/1`);
			expect(response.headers.get("content-type")).toBe("application/octet-stream");
			expect(response.headers.get("content-disposition")).toMatch(/^attachment/);
			expect(response.headers.get("content-security-policy")).toBe("default-src 'none'");
			const edit = await d.call(`/artifacts/${page!.id}/versions`, {
				method: "POST",
				body: JSON.stringify({ text: "<h1>mine</h1>", base: 1 }),
			});
			expect(edit.status).toBe(400);
			// a link in the box is never followed: the message is refused
			const { symlink } = await import("node:fs/promises");
			await symlink(join(d.home, "config.json"), d.box("sneaky.md"));
			await d.say("publish sneaky.md");
			expect((await d.library()).map((artifact) => artifact.title)).toEqual(["Budget page"]);
			expect((await d.items()).some((item) => item.role === "tool" && item.error && /link/.test(item.text))).toBe(true);
			const removed = await d.call(`/artifacts/${page!.id}`, { method: "DELETE" });
			expect(removed.status).toBe(200);
			expect(await d.library()).toEqual([]);
			expect((await d.call(`/artifacts/${page!.id}/versions/1`)).status).toBe(404);
		} finally {
			await d.close();
		}
	}, 60_000);
});

/** A store with the artifacts' task, never resumed: the owner's versions are committed, their write-backs never run. */
async function store(home?: string) {
	const at = home ?? (await tempHome());
	const blobs = new BlobStore(join(at, "blobs"));
	let opened: Harness | undefined;
	const library = defineArtifacts({ blobs, harness: () => opened });
	const registry = createRegistry();
	registry.install(library.extension);
	const harness = await openStore(at, { models: echoModels().models, registry });
	opened = harness;
	// the chat the artifact is published from
	const chat = Number((await harness.createConversation({ ownership: { kind: "ownerless" } }, context)).id);
	return { home: at, blobs, library, harness, chat };
}

const PATH = "/workspace/plan.md";

/** What a `publish` call of `bytes` commits, as the tool does: the blob first, then the version. */
async function published(harness: Harness, blobs: BlobStore, bytes: Buffer, call: string, chat: number) {
	return blobs.exclusive(async () => {
		const stored = await blobs.put(bytes);
		return harness.commit(
			(tx) => publish(tx, { path: PATH, sha: stored, size: bytes.length, chat, call, at: Date.now() }),
			context,
		);
	});
}

describe("artifacts in the store", () => {
	it("mints a new artifact's id: none from its path, and another when the path is published again after a removal", async () => {
		const { harness, blobs, chat } = await store();
		const first = await published(harness, blobs, Buffer.from("v1"), "a", chat);
		expect(first.id).toMatch(ARTIFACT_ID);
		expect(first.id).not.toBe(sha(PATH).slice(0, 16));
		// the same path again is its next version, under the same id
		expect(await published(harness, blobs, Buffer.from("v2"), "b", chat)).toEqual({ id: first.id, n: 2 });
		expect(await removeArtifact(harness, first.id)).toBe(true);
		const second = await published(harness, blobs, Buffer.from("v1"), "c", chat);
		expect(second.id).not.toBe(first.id);
		expect(second).toMatchObject({ n: 1 });
		expect(Object.keys((await harness.snapshot(Artifacts, context))?.artifacts ?? {})).toEqual([second.id]);
		await harness.close(context);
	});

	it("finds an artifact an earlier build stored under its path's hash by its path, and keeps its id on its next version", async () => {
		const { harness, blobs, chat } = await store();
		// as an earlier build left it: the id the first 16 hex of the path's sha256
		const legacy = sha(PATH).slice(0, 16);
		const v1 = await blobs.put(Buffer.from("v1"));
		await harness.commit(async (tx) => {
			const doc = await tx.doc(Artifacts);
			doc.made = 1;
			doc.artifacts[legacy] = {
				gen: 1,
				title: "Plan",
				path: PATH,
				mimeType: "text/markdown",
				kind: "markdown",
				secret: "0".repeat(32),
				chat,
				at: 1,
				versions: [{ n: 1, sha: v1, size: 2, at: 1, by: "companion", chat, call: "a" }],
				published: { [`${chat}:a`]: 1 },
				held: v1,
			};
		}, context);
		expect(await published(harness, blobs, Buffer.from("v2"), "b", chat)).toEqual({ id: legacy, n: 2 });
		const doc = await harness.snapshot(Artifacts, context);
		expect(Object.keys(doc?.artifacts ?? {})).toEqual([legacy]);
		expect(doc?.artifacts[legacy]?.versions.map((version) => [version.n, version.sha])).toEqual([
			[1, v1],
			[2, sha("v2")],
		]);
		expect(doc?.made).toBe(1);
		await harness.close(context);
	});

	it("reads a version by its n, not by where it sits among the versions", async () => {
		const { harness, blobs, library, chat } = await store();
		const id = "00000000000000aa";
		const [one, three] = [await blobs.put(Buffer.from("one")), await blobs.put(Buffer.from("three"))];
		const version = (n: number, at: string) => ({ n, sha: at, size: 3, at: n, by: "companion" as const, chat });
		// numbered with a gap: v3 is the second
		await harness.commit(async (tx) => {
			const doc = await tx.doc(Artifacts);
			doc.made = 1;
			doc.artifacts[id] = {
				gen: 1,
				title: "Plan",
				path: PATH,
				mimeType: "text/markdown",
				kind: "markdown",
				secret: "0".repeat(32),
				chat,
				at: 3,
				versions: [version(1, one), version(3, three)],
				published: {},
				held: three,
			};
		}, context);
		const area = artifactArea.start?.({ harness, blobs, config: {}, changed() {} } as unknown as Deps);
		const get = (path: string) => area?.route?.({ method: "GET", path, json: async () => ({}) } as never);
		expect(await get(`/artifacts/${id}/versions/3/text`)).toEqual({ body: { text: "three" } });
		expect(await get(`/artifacts/${id}/versions/3`)).toMatchObject({ file: { bytes: Buffer.from("three") } });
		await expect(get(`/artifacts/${id}/versions/2`)).rejects.toThrow("there is no v2");
		// a restore finds v1 by its n, on the newest, v3
		const restored = await library.restore(harness, id, 1, 3);
		expect(restored).toMatchObject({ n: 4, restored: 1, sha: one });
		await harness.close(context);
	});

	it("the sweep keeps every version's blob while the artifact lives, and frees them once it is removed", async () => {
		const { harness, blobs, chat } = await store();
		await published(harness, blobs, Buffer.from("v1"), "a", chat);
		const { id } = await published(harness, blobs, Buffer.from("v2"), "b", chat);
		expect(await blobs.sweep(harness, Date.now() + 2 * HOUR)).toBe(0);
		for (const text of ["v1", "v2"]) expect((await blobs.read(sha(text))).toString()).toBe(text);
		expect(await removeArtifact(harness, id)).toBe(true);
		expect(await blobs.sweep(harness, Date.now() + 2 * HOUR)).toBe(2);
		expect((await harness.snapshot(Blobs, context))?.blobs).toEqual({});
		await harness.close(context);
	});

	it("property: publishes, edits and restores make the versions a model says, each restorable byte for byte after a restart", async () => {
		type Op =
			| { readonly kind: "publish"; readonly text: string }
			| { readonly kind: "edit"; readonly text: string }
			| { readonly kind: "restore"; readonly n: number };
		const text = fc.constantFrom("a", "b", "c", "# plan\n", "ünïcode ✓\n");
		const op: fc.Arbitrary<Op> = fc.oneof(
			fc.record({ kind: fc.constant("publish" as const), text }),
			fc.record({ kind: fc.constant("edit" as const), text }),
			fc.record({ kind: fc.constant("restore" as const), n: fc.integer({ min: 1, max: 8 }) }),
		);
		await fc.assert(
			fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 12 }), async (ops) => {
				let s = await store();
				// none until the first publish mints it: an edit or a restore before it finds no artifact
				let id = "0000000000000000";
				// the model: each version's bytes and who made it
				const model: { text: string; by: "companion" | "owner" }[] = [];
				for (const [i, step] of ops.entries()) {
					const newest = model.at(-1);
					if (step.kind === "publish") {
						({ id } = await published(s.harness, s.blobs, Buffer.from(step.text), `call-${i}`, s.chat));
						if (newest?.text !== step.text) model.push({ text: step.text, by: "companion" });
						continue;
					}
					const refused = async (run: () => Promise<unknown>) => {
						try {
							await run();
							return false;
						} catch (error) {
							if (!(error instanceof Refused)) throw error;
							return true;
						}
					};
					if (step.kind === "edit") {
						const was = await refused(() => s.library.edit(s.harness, id, step.text, model.length));
						const expected = newest === undefined || newest.text === step.text;
						expect(was).toBe(expected);
						if (!was) model.push({ text: step.text, by: "owner" });
					} else {
						const was = await refused(() => s.library.restore(s.harness, id, step.n, model.length));
						const old = model[step.n - 1];
						expect(was).toBe(old === undefined || old.text === newest?.text);
						if (!was && old !== undefined) model.push({ text: old.text, by: "owner" });
					}
				}
				// a restart: everything is read back from disk
				await s.harness.close(context);
				s = await store(s.home);
				const artifact = (await s.harness.snapshot(Artifacts, context))?.artifacts[id];
				expect(artifact?.versions.map((v) => v.n) ?? []).toEqual(model.map((_, i) => i + 1));
				expect(artifact?.versions.map((v) => v.by) ?? []).toEqual(model.map((v) => v.by));
				for (const [i, version] of (artifact?.versions ?? []).entries()) {
					const bytes = await s.blobs.read(version.sha);
					expect(bytes.toString()).toBe(model[i]?.text);
					expect(sha(bytes)).toBe(version.sha);
				}
				expect(await s.blobs.sweep(s.harness, Date.now() + 2 * HOUR)).toBe(0);
				await s.harness.close(context);
			}),
			{ numRuns: pbtRuns(15) },
		);
	}, 120_000);
});
