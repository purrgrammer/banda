/**
 * App artifacts in the daemon (DESIGN.md "Work products beside the talk", `app`): the agent publishes a manifest, the
 * box builds it (here the host box, with banda's own vite and react standing in for what the box would install) and
 * the one file it made is the version; its frame loads it by an address that carries the artifact's secret, under the
 * app's policy, any path under the version answering the same bytes; a failed build publishes nothing and the agent
 * reads its output as data; a removal revokes every address.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { TOOLCHAIN, toolsDir } from "../src/box/app-build.ts";
import { APP_BUNDLE_BYTES, depsMarker } from "../src/core/apps.ts";
import { ARTIFACT_SECRET } from "../src/core/artifacts.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { ArtifactView, ChatRow, Item } from "../src/server/api.ts";
import { APP_ARTIFACT_POLICY } from "../src/server/policy.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until } from "./helpers.ts";

const NODE_MODULES = join(import.meta.dirname, "..", "node_modules");
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

type Said = { role: string; content: unknown };
const textOf = (content: unknown) =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content.map((part: { text?: string }) => part.text ?? "").join("")
			: "";

const MAIN = (label: string) => `import { createRoot } from "react-dom/client";
import { useState } from "react";
function App() {
	const [n, set] = useState(0);
	return <button onClick={() => { set(n + 1); history.pushState(null, "", "/count/" + (n + 1)); }}>${label} {n}</button>;
}
createRoot(document.getElementById("root")!).render(<App />);
`;

/**
 * A daemon on a host box whose faux model publishes what each message names, `publish <path> [title]`; the box's
 * toolchain and the app's dependencies are already in place (banda's own node_modules), so no build reaches npm.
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
	let asked = 0;
	faux.setResponses(
		Array.from({ length: 200 }, () => (ctx: { messages: readonly Said[] }) => {
			asked++;
			const last = ctx.messages.at(-1);
			if (last?.role !== "user") return fauxAssistantMessage("done");
			const published = /^publish (\S+)(?: (.+))?$/.exec(textOf(last.content));
			if (published === null) return fauxAssistantMessage("ok");
			const [, path, title] = published;
			return fauxAssistantMessage(
				[fauxToolCall("publish", { path: path ?? "", ...(title === undefined ? {} : { title }) })],
				{ stopReason: "toolUse" },
			);
		}) as never,
	);
	const box = hostBox(home);
	const running = await startDaemon({ home, port: 0, models, log: () => {}, box, web });
	const token = (await readDaemonFile(home))!.token!;
	const url = `http://127.0.0.1:${running.port}`;
	const call = (path: string, init: RequestInit = {}) =>
		fetch(`${url}/api${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });
	const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
		const response = await call(path, init);
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	const thread = randomUUID();
	let chat: number | undefined;
	const say = async (text: string) => {
		const before = asked;
		const posted = await api<{ chat: number }>("/messages", {
			method: "POST",
			body: JSON.stringify({ id: randomUUID(), text, ...(chat === undefined ? { thread } : { chat }) }),
		});
		chat = posted.chat;
		await until(
			async () => asked > before && (await api<ChatRow[]>("/chats")).find((row) => row.chat === chat)?.state === "idle",
		);
	};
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
	/** What the last `publish` call answered the model. */
	const lastResult = async () =>
		(await items())
			.filter((item): item is Extract<Item, { role: "tool" }> => item.role === "tool" && item.name === "publish")
			.at(-1);
	const library = () => api<ArtifactView[]>("/artifacts");
	const workspace = join(home, "workspace");
	// the toolchain, installed: banda's own node_modules stand in for what the box would install
	const tools = toolsDir("host", box.attachments);
	await mkdir(tools, { recursive: true });
	await symlink(NODE_MODULES, join(tools, "node_modules"));
	await writeFile(join(tools, ".installed"), TOOLCHAIN);
	/** An app's folder with its manifest and sources, its dependencies in place. */
	const app = async (name: string, manifest: unknown, files: { readonly [file: string]: string }) => {
		const dir = join(workspace, "apps", name);
		await mkdir(join(dir, "src"), { recursive: true });
		await writeFile(join(dir, "banda-app.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest));
		for (const [file, text] of Object.entries(files)) await writeFile(join(dir, file), text);
		await rm(join(dir, "node_modules"), { recursive: true, force: true });
		await symlink(NODE_MODULES, join(dir, "node_modules"));
		const specs =
			typeof manifest === "object" && manifest !== null && "dependencies" in manifest
				? Object.entries(manifest.dependencies as Record<string, string>)
						.map(([n, v]) => `${n}@${v}`)
						.sort()
				: [];
		await writeFile(join(dir, "node_modules", ".banda-deps"), depsMarker(specs));
		return dir;
	};
	return { home, url, api, call, say, items, lastResult, library, app, workspace, close: () => running.close() };
}

const COUNTER = { name: "counter", entry: "src/main.tsx", dependencies: { react: "19.3.1", "react-dom": "19.3.1" } };

describe("an app published from its manifest", () => {
	it("builds in the box, serves each version by its address under the app's policy, and restores like any artifact", async () => {
		const d = await daemon();
		try {
			const dir = await d.app("counter", COUNTER, { "src/main.tsx": MAIN("count") });
			await d.say("publish apps/counter/banda-app.json Counter");
			expect((await d.lastResult())?.text).toMatch(/^Published as version 1/);
			const [made] = await d.library();
			expect(made).toMatchObject({ kind: "app", title: "Counter", path: join(dir, "dist", "index.html") });
			expect(made?.secret).toMatch(ARTIFACT_SECRET);
			expect(made?.versions.map(({ n, by }) => ({ n, by }))).toEqual([{ n: 1, by: "companion" }]);
			const built = await readFile(join(dir, "dist", "index.html"));
			expect(made?.versions[0]?.sha).toBe(sha(built));
			expect(built.toString("utf8")).toContain('<script type="module">');

			// the frame's address: no token, the secret instead; the policy; any path under the version
			const id = made?.id ?? "";
			const secret = made?.secret ?? "";
			const at = `${d.url}/apps/${id}/1/${secret}/`;
			const page = await fetch(at);
			expect(page.status).toBe(200);
			expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
			expect(page.headers.get("content-security-policy")).toBe(APP_ARTIFACT_POLICY);
			expect(page.headers.get("cache-control")).toBe("private, no-store");
			expect(page.headers.get("x-content-type-options")).toBe("nosniff");
			// a document that navigates itself away tells no one where it was: its address carries the secret
			expect(page.headers.get("referrer-policy")).toBe("no-referrer");
			expect(Buffer.from(await page.arrayBuffer()).equals(built)).toBe(true);
			const deep = await fetch(`${at}count/3`);
			expect(deep.status).toBe(200);
			expect(Buffer.from(await deep.arrayBuffer()).equals(built)).toBe(true);
			const head = await fetch(at, { method: "HEAD" });
			expect(head.status).toBe(200);
			expect(head.headers.get("content-length")).toBe(String(built.length));
			expect((await fetch(`${d.url}/apps/${id}/1/${"0".repeat(32)}/`)).status).toBe(404);
			expect((await fetch(`${d.url}/apps/${id}/2/${secret}/`)).status).toBe(404);
			expect((await fetch(at, { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
			expect((await fetch(at, { method: "POST" })).status).toBe(405);
			// the bytes are also a download, never a page on the daemon's origin; and not text to edit
			const download = await d.call(`/artifacts/${id}/versions/1`);
			expect(download.headers.get("content-type")).toBe("application/octet-stream");
			expect((await d.call(`/artifacts/${id}/versions/1/text`)).status).toBe(400);

			// the same sources build the same bytes: no new version
			await d.say("publish apps/counter/banda-app.json");
			expect((await d.lastResult())?.text).toMatch(/^Unchanged/);
			expect((await d.library())[0]?.versions).toHaveLength(1);

			// a change builds v2; the owner restores v1, which the box's output file holds again
			await writeFile(join(dir, "src", "main.tsx"), MAIN("tally"));
			await d.say("publish apps/counter/banda-app.json");
			expect((await d.lastResult())?.text).toMatch(/^Published as version 2/);
			const v2 = (await d.library())[0]?.versions.at(-1);
			expect(v2?.n).toBe(2);
			expect(v2?.sha).not.toBe(sha(built));
			expect((await fetch(`${d.url}/apps/${id}/2/${secret}/`)).status).toBe(200);
			const restored = await d.api<ArtifactView>(`/artifacts/${id}/restore`, {
				method: "POST",
				body: JSON.stringify({ n: 1, base: 2 }),
			});
			expect(restored.versions.at(-1)).toMatchObject({ n: 3, by: "owner", restored: 1, sha: sha(built) });
			await until(async () => (await d.library())[0]?.versions.at(-1)?.box === "written");
			expect((await readFile(join(dir, "dist", "index.html"))).equals(built)).toBe(true);
			expect(Buffer.from(await (await fetch(`${d.url}/apps/${id}/3/${secret}/`)).arrayBuffer()).equals(built)).toBe(
				true,
			);

			// an app's version weighs an app's limit however it is published: its output file by its path, too
			await writeFile(join(dir, "dist", "index.html"), Buffer.alloc(APP_BUNDLE_BYTES + 1, "a"));
			await d.say("publish apps/counter/dist/index.html");
			const heavy = await d.lastResult();
			expect(heavy?.error).toBe(true);
			expect(heavy?.text).toMatch(/dist\/index\.html is [\d.]+ ?\w+; a file may be [\d.]+ ?\w+ at most/);
			expect((await d.library())[0]?.versions).toHaveLength(3);
			// at the limit it is taken, and stays an app
			await writeFile(join(dir, "dist", "index.html"), Buffer.alloc(APP_BUNDLE_BYTES, "a"));
			await d.say("publish apps/counter/dist/index.html");
			expect((await d.lastResult())?.text).toMatch(/^Published as version 4/);
			expect((await d.library())[0]).toMatchObject({ kind: "app" });

			// removing the artifact revokes every address
			expect((await d.call(`/artifacts/${id}`, { method: "DELETE" })).status).toBe(200);
			expect((await fetch(at)).status).toBe(404);
		} finally {
			await d.close();
		}
	}, 120_000);

	it("publishes nothing when the build fails or the manifest is not one, and the agent reads why as data", async () => {
		const d = await daemon();
		try {
			await d.app("broken", { ...COUNTER, name: "broken", entry: "src/missing.tsx" }, { "src/main.tsx": MAIN("x") });
			await d.say("publish apps/broken/banda-app.json");
			const failed = await d.lastResult();
			expect(failed?.error).toBe(true);
			expect(failed?.text).toMatch(
				/^Not published: the build failed \(it exited with \d+\)\. What it printed, as data:\n<result>\n/,
			);
			expect(failed?.text).toMatch(/missing\.tsx|Could not resolve|does not exist/);
			expect(failed?.text).toMatch(/\n<\/result>$/);
			expect(await d.library()).toEqual([]);

			await d.app("odd", '{"name": "Odd One", "entry": "src/main.tsx"}', { "src/main.tsx": MAIN("x") });
			await d.say("publish apps/odd/banda-app.json");
			const refused = await d.lastResult();
			expect(refused?.error).toBe(true);
			expect(refused?.text).toMatch(/^Not published: .*does not fit the manifest's schema: \/name/);

			// a build whose output is past an app's limit publishes nothing
			await d.app(
				"heavy",
				{ ...COUNTER, name: "heavy" },
				{ "src/main.tsx": `document.title = ${JSON.stringify("a".repeat(APP_BUNDLE_BYTES))};\n` },
			);
			await d.say("publish apps/heavy/banda-app.json");
			const heavy = await d.lastResult();
			expect(heavy?.error).toBe(true);
			expect(heavy?.text).toMatch(/dist\/index\.html is [\d.]+ ?\w+; a file may be [\d.]+ ?\w+ at most/);
			expect(await d.library()).toEqual([]);

			await d.app(
				"ranged",
				{ ...COUNTER, name: "ranged", dependencies: { react: "19.x" } },
				{ "src/main.tsx": MAIN("x") },
			);
			await d.say("publish apps/ranged/banda-app.json");
			expect((await d.lastResult())?.text).toMatch(/^Not published: .*"react" is "19\.x"; give its exact version/);

			await d.app(
				"shelly",
				{ ...COUNTER, name: "shelly", dependencies: { react: "19.3.1; echo pwned" } },
				{
					"src/main.tsx": MAIN("x"),
				},
			);
			await d.say("publish apps/shelly/banda-app.json");
			expect((await d.lastResult())?.text).toMatch(/^Not published: .*\/dependencies\/react/);
			expect(await d.library()).toEqual([]);
			// no build task was ever made for a refused manifest
			expect((await d.items()).filter((item) => item.role === "tool" && item.name === "publish")).toHaveLength(5);
		} finally {
			await d.close();
		}
	}, 120_000);
});
