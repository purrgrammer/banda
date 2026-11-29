/**
 * A routine whose file an agent renamed by hand, through the app at phone and desktop width: Sancho's routine, set up
 * and run once, is renamed with `mv`; the chat shows one card that says it is that routine moved, not a removal beside
 * a new routine, and allowing the move keeps its id and its runs under the new name. `BANDA_SHOTS=<dir>` saves shots.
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
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { ControlView, RoutineRunsPage } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const SHOTS = process.env.BANDA_SHOTS;

const visible = "el.getClientRects().length > 0";
const button = (text: string) =>
	`[...document.querySelectorAll('button')].find(el => ${visible} && el.textContent.trim() === ${JSON.stringify(text)})`;
const shows = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;

const textOf = (content: unknown) =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content.map((part: { text?: string }) => part.text ?? "").join("")
			: "";

/** A daemon whose model schedules Sancho's routine `tea` when asked, and renames its file when asked. */
async function daemonOn(home: string) {
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	const workspace = join(home, "workspace");
	const plans: { [said: string]: { tool: string; args: object } } = {
		"sancho schedules": {
			tool: "schedule",
			args: { name: "tea", description: "Tea time", cron: "0 16 * * *", ask: "TEA ASK: remind the owner." },
		},
		"sancho renames it": {
			tool: "bash",
			args: {
				command: `mv ${workspace}/agents/sancho/routines/tea.md ${workspace}/agents/sancho/routines/tea-break.md`,
			},
		},
	};
	const respond = (ctx: ModelContext) => {
		const last = ctx.messages.filter((m) => m.role !== "system").at(-1);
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
	faux.setResponses(Array.from({ length: 200 }, () => respond as never));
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
	const say = (text: string) =>
		api("/messages", "POST", { id: randomUUID(), thread: "agent:sancho", agent: "sancho", text });
	return { daemon, base, token, api, say, workspace };
}

for (const width of [390, 1440])
	it.skipIf(!hasChrome())(
		`a routine renamed by hand is one card, and allowing the move keeps its id and runs, at ${width}px`,
		async () => {
			const home = await tempHome();
			if (SHOTS !== undefined) await mkdir(SHOTS, { recursive: true });
			await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
			const { daemon, base, token, api, say, workspace } = await daemonOn(home);
			const routines = async () => (await api<ControlView>("/control")).routines;
			try {
				await until(async () => existsSync(join(workspace, "agents", "sancho.md")));
				// set up and run once, as any routine would have been
				await say("sancho schedules");
				await until(async () => (await routines()).find((each) => each.name === "tea")?.change !== undefined, 30_000);
				const tea = (await routines()).find((each) => each.name === "tea");
				const id = tea?.id ?? "";
				await api(`/routines/${id}/accept`, "POST", {
					id,
					sha: tea?.change && "sha" in tea.change ? tea.change.sha : "",
				});
				await api(`/routines/${id}/run`, "POST", { id, key: randomUUID() });
				await until(async () => (await api<RoutineRunsPage>(`/routines/${id}/runs`)).runs.length === 1, 30_000);
				// the agent renames its file
				await say("sancho renames it");
				await until(async () => (await routines()).some((each) => each.moves === id), 30_000);
				const server = await webServer({
					server: { proxy: { "/api": { target: base, changeOrigin: true, headers: { origin: base } } } },
				});
				try {
					await withPage(`${server.origin}/#token=${token}`, { width, height: 900 }, async (page) => {
						const shot = async (name: string) => {
							expect(await page.run("document.documentElement.scrollWidth <= innerWidth"), `${name}: sideways`).toBe(
								true,
							);
							expect(page.errors(), `${name}: page errors`).toEqual([]);
							await page.until(
								"document.getAnimations().every(a => a.playState !== 'running' || !(a.effect?.getComputedTiming().endTime < 2000))",
							);
							if (SHOTS !== undefined) await page.shoot(join(SHOTS, `${width}-${name}.png`));
						};
						await page.run(`location.hash='#/a/sancho'`);
						await page.until(button("Move it"));
						await page.until(shows("It is Tea, moved"));
						await page.until(shows("Sancho asks to move a routine"));
						// the old file's removal is part of the move's card, never a card of its own
						expect(await page.run<boolean>(`${button("Stop it")} !== undefined`)).toBe(false);
						await shot("1-moved");

						await page.click(button("Move it"));
						await until(async () => {
							const now = await routines();
							return (
								now.length === 1 && now[0]?.id === id && now[0].name === "tea-break" && now[0].change === undefined
							);
						});
						expect((await api<RoutineRunsPage>(`/routines/${id}/runs`)).runs).toHaveLength(1);
						await page.until(`${button("Move it")} === undefined`);
						await shot("2-allowed");
						expect(page.errors()).toEqual([]);
					});
				} finally {
					await server.close();
				}
			} finally {
				await daemon.close();
			}
		},
		120_000,
	);
