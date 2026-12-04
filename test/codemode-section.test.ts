/**
 * What code mode would cost a fresh chat's prompt (DESIGN.md "The prompt"), measured on the real daemon before the
 * `codemode` tool is installed: pi-durable's extension, over a sandbox that never runs, joins a daemon on pi-ai's faux
 * provider, and the lead's first request is read as the provider receives it. Two numbers, in the tokens pi-durable
 * budgets by (four characters each): the tool's fixed description, the same for every conversation, and the `codemode`
 * section, which lists the tools scripts may call (`agent.callable`, deferred ones left out) as TypeScript declarations
 * within `inlineBudget`. The section must list every scriptable tool, so no script has to search for one banda's own
 * agents all have; `BANDA_CODEMODE_BUDGET=print` prints what was measured (with `--disable-console-intercept`).
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type Context,
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	getCurrentSystemPrompt,
	getCurrentTools,
	type SystemMessage,
} from "@earendil-works/pi-ai";
import { createCodemodeExtension, DEFAULT_CODEMODE_INLINE_BUDGET } from "@earendil-works/pi-durable/codemode";
import { describe, expect, it } from "vitest";
import { MAIN_THREAD } from "../src/core/gateway.ts";
import { MESSAGE_USER, SCRIPTABLE } from "../src/core/toolsets.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until } from "./helpers.ts";

/** pi-durable's estimate: characters per token, as `codemodeSection` spends its budget. */
const CHARS_PER_TOKEN = 4;
const tokens = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN);

/** The budget banda gives the section: pi-durable's default, which every scriptable tool fits with room to spare. */
const INLINE_BUDGET = DEFAULT_CODEMODE_INLINE_BUDGET;

/** The tools the section declares, by the heading each declaration starts with. */
const declared = (section: string) => [...section.matchAll(/^### `([^`]+)`/gm)].map((match) => match[1]);

describe("what code mode adds to a fresh chat's prompt", () => {
	it("one fixed description and a section that lists every scriptable tool within its budget", async () => {
		const home = await tempHome();
		await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
		const web = join(home, "web");
		await mkdir(web, { recursive: true });
		await writeFile(join(web, "index.html"), "<!doctype html><title>banda</title>");
		const faux = fauxProvider();
		const models = createModels();
		models.setProvider(faux.provider);
		const sent: Context[] = [];
		faux.setResponses(
			Array.from({ length: 20 }, () => (context: Context) => {
				sent.push(structuredClone(context));
				if (context.messages.at(-1)?.role === "toolResult") return fauxAssistantMessage("done");
				return fauxAssistantMessage([fauxToolCall(MESSAGE_USER, { text: "ok" })], { stopReason: "toolUse" });
			}),
		);
		// the sandbox is never reached: no script runs here, only the words about them are measured
		const sandbox = {} as Parameters<typeof createCodemodeExtension>[0]["sandbox"];
		const codemode = createCodemodeExtension({ sandbox, models: false, inlineBudget: INLINE_BUDGET });
		const daemon = await startDaemon({
			home,
			port: 0,
			models,
			log: () => {},
			box: hostBox(home),
			web,
			extensions: [codemode],
		});
		try {
			const token = (await readDaemonFile(home))!.token!;
			await until(async () => existsSync(join(home, "workspace", "agents", "sancho.md")));
			const response = await fetch(`http://127.0.0.1:${daemon.port}/api/messages`, {
				method: "POST",
				headers: { authorization: `Bearer ${token}` },
				body: JSON.stringify({ id: randomUUID(), text: "hello", thread: MAIN_THREAD }),
			});
			expect(response.status).toBe(200);
			const first = await until(async () =>
				sent.find((context) => !context.messages.some((message) => message.role === "assistant")),
			);
			const system = first.messages.find((message): message is SystemMessage => message.role === "system")!;
			const section = system.sections?.codemode;
			expect(typeof section).toBe("string");
			if (typeof section !== "string") throw new Error("no codemode section");
			expect(getCurrentSystemPrompt(first.messages)).toContain(section);
			// the tool is not enabled for any chat until the daemon installs it for real (then every agent gets it); its
			// description is fixed by construction, so the declaration measures what the chat will send
			expect(getCurrentTools(first.messages).some((each) => each.name === "codemode")).toBe(false);
			const tool = codemode.tools!.find((each) => each.name === "codemode")!;
			expect(tool).toBeDefined();

			const listed = declared(section);
			const measured = {
				description: { chars: tool.description.length, tokens: tokens(tool.description) },
				section: { chars: section.length, tokens: tokens(section), tools: listed },
				inlineBudget: INLINE_BUDGET,
			};
			if (process.env.BANDA_CODEMODE_BUDGET === "print") console.log(JSON.stringify(measured, null, "\t"));

			// the section lists the scriptable tools, each one of them, with nothing left for a script to search for
			expect(new Set(listed)).toEqual(SCRIPTABLE);
			expect(section).not.toContain("Some tools are not listed");
			// a connection's reads are deferred, so the section names their group and a script searches it
			expect(section).toContain("## connections");
			expect(section).not.toMatch(/^### `\w+__\w+`/m);
			// what the model reads before any script, in the tokens the budget is spent in
			expect(measured.description.tokens).toBeLessThanOrEqual(450);
			expect(measured.section.tokens).toBeLessThanOrEqual(INLINE_BUDGET);
		} finally {
			await daemon.close();
		}
	});
});
