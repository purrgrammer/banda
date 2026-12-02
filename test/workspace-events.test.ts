/**
 * A definition the box wrote reaches the app on its one stream when the tool that wrote it completes, a failed one
 * too, and is shown, never accepted; and the owner's answer to it from another client reaches it the same way. No
 * filesystem watcher and no polling: the app learns of both from `GET /api/events`, read here as the app reads it.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentTools } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { shaOf } from "../src/core/agents.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { AgentView, ShellEvent } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, until } from "./helpers.ts";

const READER = "---\ndescription: Reads carefully\n---\nRead carefully.\n";

it("a definition the box wrote reaches the app as shown, not accepted, and the owner's answer reaches it too", async () => {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const models = createModels();
	const faux = fauxProvider();
	models.setProvider(faux.provider);
	let made = false;
	faux.setResponses(
		Array.from({ length: 8 }, () => (request) => {
			if (made) return fauxAssistantMessage("");
			if (!getCurrentTools(request.messages).some((tool) => tool.name === "bash"))
				return fauxAssistantMessage([fauxToolCall("tool_search", { query: "bash", limit: 1 })], {
					stopReason: "toolUse",
				});
			made = true;
			// a nonzero exit still leaves a definition the owner must be shown, without accepting it
			return fauxAssistantMessage(
				[
					fauxToolCall("bash", {
						command:
							"mkdir -p agents; printf '%s\\n' '---' 'description: Reads carefully' '---' 'Read carefully.' > agents/reader.md; exit 3",
					}),
				],
				{ stopReason: "toolUse" },
			);
		}),
	);
	const daemon = await startDaemon({ home, port: 0, models, box: hostBox(home), log: () => {} });
	const token = (await readDaemonFile(home))?.token;
	const base = `http://127.0.0.1:${daemon.port}`;
	const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
	const stop = new AbortController();
	const agents: (readonly AgentView[])[] = [];
	const reading = (async () => {
		const response = await fetch(`${base}/api/events`, { headers, signal: stop.signal });
		const reader = response.body?.getReader();
		if (reader === undefined) throw new Error("no stream");
		const decoder = new TextDecoder();
		let buffered = "";
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) return;
			buffered += decoder.decode(chunk.value, { stream: true });
			for (let end = buffered.indexOf("\n\n"); end !== -1; end = buffered.indexOf("\n\n")) {
				const frame = buffered.slice(0, end);
				buffered = buffered.slice(end + 2);
				const data = frame
					.split("\n")
					.filter((line) => line.startsWith("data: "))
					.map((line) => line.slice(6))
					.join("\n");
				if (data === "") continue;
				const event = JSON.parse(data) as ShellEvent;
				if (event.type === "agents") agents.push(event.agents);
			}
		}
	})().catch((error: unknown) => {
		if (!stop.signal.aborted) throw error;
	});
	const reader = (view: readonly AgentView[]) => view.find((agent) => agent.name === "reader");
	try {
		await until(() => agents.length > 0);
		expect(reader(agents.at(-1) ?? [])).toBeUndefined();
		const response = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers,
			body: JSON.stringify({ id: crypto.randomUUID(), thread: "agent:sancho", text: "Make a reader." }),
		});
		expect(response.ok).toBe(true);
		// the bash call ended, with exit 3: its definition is pushed as a change to look at, not as an agent in effect
		const shown = await until(() => {
			const found = reader(agents.at(-1) ?? []);
			return found?.change === undefined ? undefined : found;
		});
		expect(shown.change).toMatchObject({ sha: shaOf(READER) });
		expect(shown.accepted).toBeUndefined();

		// another client keeps the file as it was: this stream hears the file-only change too
		const kept = await fetch(`${base}/api/agents/reader/decline`, {
			method: "POST",
			headers,
			body: JSON.stringify({ sha: shaOf(READER) }),
		});
		expect(kept.ok).toBe(true);
		await until(() => {
			const latest = agents.at(-1) ?? [];
			return reader(latest)?.change === undefined;
		});
		expect(reader(agents.at(-1) ?? [])?.accepted).toBeUndefined();
	} finally {
		stop.abort();
		await reading;
		await daemon.close();
	}
}, 60_000);
