/**
 * The band's computer, off and started again by the owner: the app is told why it is off by a code (the failure's own
 * words kept for a developer), and `POST /api/computer/start` brings it up when it is off and does nothing when it is
 * up or on its way, answering with its state.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ComputerError } from "../src/box/problem.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { ComputerView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome, until } from "./helpers.ts";

it("is off with its code, and started only when off", async () => {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	const host = hostBox(home);
	let tries = 0;
	let fixed = false;
	const daemon = await startDaemon({
		home,
		port: 0,
		models: echoModels().models,
		log: () => {},
		box: {
			...host,
			ensure: async (...args) => {
				tries++;
				if (!fixed) throw new ComputerError("docker-stopped", "Cannot connect to the Docker daemon (raw)");
				await host.ensure(...args);
			},
		},
	});
	const token = (await readDaemonFile(home))?.token;
	const headers = { authorization: `Bearer ${token}` };
	const api = `http://127.0.0.1:${daemon.port}/api`;
	/** The computer as the shell stream says it, once `ready` holds. */
	const computer = async (ready: (view: ComputerView) => boolean): Promise<ComputerView> => {
		const abort = new AbortController();
		const response = await fetch(`${api}/events`, { headers, signal: abort.signal });
		const reader = (response.body as ReadableStream<Uint8Array>).pipeThrough(new TextDecoderStream()).getReader();
		let buffer = "";
		try {
			for (;;) {
				const { value, done } = await reader.read();
				if (done) throw new Error("the stream ended");
				buffer += value;
				for (let end = buffer.indexOf("\n\n"); end !== -1; end = buffer.indexOf("\n\n")) {
					const frame = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					if (!frame.startsWith("data: ")) continue;
					const event = JSON.parse(frame.slice("data: ".length)) as { type: string; computer?: ComputerView };
					if (event.type === "computer" && event.computer !== undefined && ready(event.computer)) return event.computer;
				}
			}
		} finally {
			abort.abort();
		}
	};
	const start = (init: RequestInit = {}, query = "") =>
		fetch(`${api}/computer/start${query}`, { method: "POST", headers, ...init });
	try {
		expect(await computer((view) => view.state === "offline")).toMatchObject({
			state: "offline",
			problem: "docker-stopped",
			why: "Cannot connect to the Docker daemon (raw)",
		});
		const seen = tries;
		expect((await fetch(`${api}/computer/start`, { method: "POST" })).status).toBe(401);
		expect((await start({ body: JSON.stringify({ now: true }) })).status).toBe(400);
		expect((await start({}, "?now=1")).status).toBe(400);
		expect(tries).toBe(seen);

		// still off: it tries, says it is starting, and is off again with its code
		const again = await start();
		expect(again.status).toBe(202);
		expect(await again.json()).toMatchObject({ state: "starting" });
		await until(() => tries === seen + 1);
		expect(await computer((view) => view.state === "offline")).toMatchObject({ problem: "docker-stopped" });

		// fixed: it comes up
		fixed = true;
		expect(await (await start()).json()).toMatchObject({ state: "starting" });
		await computer((view) => view.state === "up");
		const up = tries;

		// up: nothing to do
		const nothing = await start();
		expect(nothing.status).toBe(202);
		expect(await nothing.json()).toMatchObject({ state: "up" });
		expect(tries).toBe(up);
	} finally {
		await daemon.close();
	}
});
