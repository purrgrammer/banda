/**
 * What `harness__result` hands an agent: only its own session's report, from a blob that is the one its record names,
 * and complete only when it is. And no cut in a session's result splits a character.
 */
import { writeFile } from "node:fs/promises";
import { createRegistry } from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import {
	applyUpdate,
	Harnesses,
	type HarnessSession,
	type HarnessStep,
	reportOf,
	reportPage,
	resultOf,
} from "../src/core/harness.ts";
import { context, openStore } from "../src/core/store.ts";
import { echoModels } from "./fixtures/models.ts";
import { blobStore, tempHome } from "./helpers.ts";

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const pageOf = (text: string) =>
	JSON.parse(
		text.split("<harness-result-page")[1]?.split("\n").slice(1).join("\n").split("</harness-result-page>")[0] ?? "{}",
	);
const session = (agent: string, steps: HarnessStep[], ended?: number): HarnessSession => ({
	chat: 1,
	agent,
	harness: "fake",
	folder: "~/code",
	prompt: "fix it",
	state: ended === undefined ? "working" : "done",
	at: 0,
	...(ended === undefined ? {} : { ended }),
	dropped: 0,
	notes: [],
	steps,
});

it("reads only the asking agent's own sessions, running or ended", async () => {
	const store = await openStore(await tempHome(), { models: echoModels().models, registry: createRegistry() });
	try {
		await store.commit(async (tx) => {
			const doc = await tx.doc(Harnesses);
			doc.sessions[1] = session("quijote", [{ kind: "said", text: "mine" }]);
			doc.sessions[2] = session("sancho", [{ kind: "said", text: "yours" }], 5);
		}, context);
		const read = (agent: string, task: number) => store.commit((tx) => reportOf(tx, agent, task), context);
		expect(await read("sancho", 1)).toBeUndefined();
		expect(await read("quijote", 2)).toBeUndefined();
		expect((await read("quijote", 1))?.text).toBe("mine");
		expect((await read("sancho", 2))?.text).toBe("yours");
	} finally {
		await store.close(context);
	}
});

it("pages a blob only when it is the one the record names, and says complete only when it is", async () => {
	const blobs = blobStore();
	const whole = "w".repeat(5000);
	const sha = await blobs.exclusive(() => blobs.put(Buffer.from(whole)));
	const named = { text: "w… (cut) …w", chars: 5000, blob: sha };
	const first = await reportPage(blobs, 7, named, 3000, "Fake");
	expect(first.error).toBe(false);
	expect(pageOf(first.text)).toMatchObject({ text: "w".repeat(2000), last: true, complete: true });
	// a cut whose blob was never stored: what is left, never told as the whole
	const cut = await reportPage(blobs, 7, { text: "w… (cut) …w", chars: 5000 }, 0, "Fake");
	expect(pageOf(cut.text)).toMatchObject({ last: true, complete: false });
	expect(cut.text).toContain("lost");
	// the bytes changed under its name: refused, never read as the report
	await writeFile(blobs.path(sha), "x".repeat(5000));
	const damaged = await reportPage(blobs, 7, named, 0, "Fake");
	expect(damaged).toMatchObject({ error: true });
	expect(damaged.text).toContain("damaged");
});

it("never splits a character where a result cuts a command or the end of its output", () => {
	const result = resultOf(
		7,
		session(
			"sancho",
			[
				{ kind: "run", command: `${"a".repeat(299)}🙂b`, output: `🙂${"a".repeat(299)}` },
				{ kind: "said", text: "done" },
			],
			1,
		),
	) as { commands: { command: string; output: string }[] };
	expect(LONE.test(result.commands[0]?.command ?? "")).toBe(false);
	expect(LONE.test(result.commands[0]?.output ?? "")).toBe(false);
});

it("past the bound a message keeps, it says how long it was and never stores a mark in its text", async () => {
	const steps: HarnessStep[] = [];
	for (let i = 0; i < 150; i++)
		applyUpdate(steps, {
			sessionUpdate: "agent_message_chunk",
			messageId: "m",
			content: { type: "text", text: "x".repeat(10_000) },
		} as never);
	const said = steps[0] as Extract<HarnessStep, { kind: "said" }>;
	expect(said.text).toBe("x".repeat(1_000_000));
	expect(said.full?.chars).toBe(1_500_000);
	// what was kept, in a blob, is never told as the whole report
	const blobs = blobStore();
	const sha = await blobs.exclusive(() => blobs.put(Buffer.from(said.text)));
	const last = await reportPage(blobs, 7, { text: "x", chars: 1_500_000, blob: sha }, 999_000, "Fake");
	expect(pageOf(last.text)).toMatchObject({ last: true, complete: false });
	expect(last.text).toContain("lost");
});
