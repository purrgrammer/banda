/**
 * What `harness__result` hands an agent: only its own session's report, from a blob that is the one its record names,
 * and complete only when it is. And no cut in a session's result splits a character.
 */
import { writeFile } from "node:fs/promises";
import { createRegistry } from "@earendil-works/pi-durable";
import fc from "fast-check";
import { expect, it } from "vitest";
import { Blobs, hold } from "../src/core/blobs.ts";
import {
	applyUpdate,
	compacted,
	Harnesses,
	type HarnessSession,
	type HarnessStep,
	holdNamed,
	reportOf,
	reportPage,
	resultOf,
	wakeText,
} from "../src/core/harness.ts";
import { context, openStore } from "../src/core/store.ts";
import { echoModels } from "./fixtures/models.ts";
import { blobStore, tempHome } from "./helpers.ts";
import { pbtRuns } from "./pbt.ts";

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

it("a long report followed by a short last message is named, announced and read from its blob", async () => {
	// the review's case: a 20,000-character report, then a line after its background work ended
	const blob = "b".repeat(64);
	const steps: HarnessStep[] = [
		{ kind: "said", text: `Report line one\n${"y".repeat(3980)}`, message: "m1", full: { chars: 20_000, blob } },
		{ kind: "said", text: "Background task finished.", message: "m2" },
	];
	const result = resultOf(7, session("sancho", steps, 1)) as { said: string; earlierFull?: unknown };
	expect(result.said).toBe("Background task finished.");
	expect(result.earlierFull).toEqual([{ chars: 20_000, blob }]);
	expect(wakeText(7, session("sancho", steps, 1), "Fake")).toContain("harness__result");
	// a cut one whose blob was never stored is named as lost, never left out
	const lost = resultOf(
		7,
		session("sancho", [{ ...steps[0], full: { chars: 20_000 } } as HarnessStep, steps[1] as HarnessStep], 1),
	);
	expect((lost as { earlierFull?: unknown }).earlierFull).toEqual([{ chars: 20_000 }]);
	// an ended session's record keeps every cut message, however many steps came after
	const many: HarnessStep[] = [
		{ kind: "asked", text: "fix it" },
		steps[0] as HarnessStep,
		...Array.from({ length: 60 }, (_, i): HarnessStep => ({ kind: "read", path: `f${i}` })),
		steps[1] as HarnessStep,
	];
	expect(compacted(many).steps).toContainEqual(expect.objectContaining({ full: { chars: 20_000, blob } }));
	// the tool reads it by its blob, from the agent's own session only
	const store = await openStore(await tempHome(), { models: echoModels().models, registry: createRegistry() });
	try {
		await store.commit(async (tx) => {
			(await tx.doc(Harnesses)).sessions[3] = session("sancho", steps, 1);
		}, context);
		const read = (agent: string, named?: string) => store.commit((tx) => reportOf(tx, agent, 3, named), context);
		expect(await read("sancho", blob)).toMatchObject({ chars: 20_000, blob });
		expect(await read("sancho")).toMatchObject({ text: "Background task finished." });
		expect(await read("quijote", blob)).toBeUndefined();
		// a blob no message of its names is no report of its
		expect(await read("sancho", "c".repeat(64))).toBeUndefined();
	} finally {
		await store.close(context);
	}
});

it("a report still being written on a running session is said to be, never said to be lost", async () => {
	const open = await reportPage(blobStore(), 7, { text: "w… (cut) …w", chars: 5000, running: true }, 0, "Fake");
	expect(pageOf(open.text)).toMatchObject({ last: true, complete: false });
	expect(open.text).toContain("still being written");
	expect(open.text).not.toContain("lost");
	const store = await openStore(await tempHome(), { models: echoModels().models, registry: createRegistry() });
	try {
		await store.commit(async (tx) => {
			(await tx.doc(Harnesses)).sessions[4] = session("sancho", [{ kind: "said", text: "w", full: { chars: 5000 } }]);
		}, context);
		expect(await store.commit((tx) => reportOf(tx, "sancho", 4), context)).toMatchObject({ running: true });
	} finally {
		await store.close(context);
	}
});

it("a result with nothing cut or left out is as before, byte for byte", () => {
	const result = resultOf(7, {
		...session(
			"sancho",
			[
				{ kind: "run", command: "npm test", output: "ok" },
				{ kind: "said", text: "done" },
			],
			60_000,
		),
		state: "closed",
	});
	expect(JSON.stringify(result)).toBe(
		JSON.stringify({
			session: 7,
			ended: (result as { ended: string }).ended,
			minutes: 1,
			said: "done",
			earlier: [],
			files: [],
			commands: [{ command: "npm test", output: "ok" }],
			notes: [],
			decisions: [],
			omitted: { notes: 0, decisions: 0, files: 0 },
		}),
	);
});

it("an ended record keeps its last message first; earlier cut ones it cannot keep are counted, never named", async () => {
	// the review's case: 39 cut messages, then a short last one
	const steps: HarnessStep[] = [{ kind: "asked", text: "go" }];
	for (let i = 0; i < 39; i++)
		steps.push({
			kind: "said",
			text: `long ${i}`,
			message: `m${i}`,
			full: { chars: 20_000, blob: i.toString(16).padStart(64, "0") },
		});
	steps.push({ kind: "said", text: "FINAL short message", message: "last" });
	const ended = session("sancho", steps, 1);
	const kept = compacted(steps).steps;
	expect(kept.filter((step) => step.kind === "said").at(-1)).toMatchObject({ text: "FINAL short message" });
	// the wake is made from the record before it shrinks: all it names, the shrunk record names too
	const result = resultOf(7, ended) as {
		said: string;
		earlierFull: { blob: string }[];
		omitted: { earlierFull?: number };
	};
	expect(result.said).toBe("FINAL short message");
	const named = new Set(kept.flatMap((step) => (step.kind === "said" && step.full?.blob ? [step.full.blob] : [])));
	expect(result.earlierFull.every((one) => named.has(one.blob))).toBe(true);
	expect(result.earlierFull.length + (result.omitted.earlierFull ?? 0)).toBe(39);
	expect(result.omitted.earlierFull).toBeGreaterThan(0);
	// read with no blob, the shrunk record gives the last message
	const store = await openStore(await tempHome(), { models: echoModels().models, registry: createRegistry() });
	try {
		await store.commit(async (tx) => {
			(await tx.doc(Harnesses)).sessions[5] = { ...ended, steps: kept };
		}, context);
		expect(await store.commit((tx) => reportOf(tx, "sancho", 5), context)).toMatchObject({
			text: "FINAL short message",
		});
	} finally {
		await store.close(context);
	}
});

it("an ended record keeps its last message however many edits came before it", () => {
	const steps: HarnessStep[] = [
		{ kind: "asked", text: "go" },
		...Array.from({ length: 39 }, (_, i): HarnessStep => ({ kind: "edit", path: `f${i}` })),
		{ kind: "said", text: "FINAL" },
	];
	expect(compacted(steps).steps.at(-1)).toEqual({ kind: "said", text: "FINAL" });
});

const sha = (c: string) => c.repeat(64);
const naming = (...blobs: string[]): HarnessStep[] =>
	blobs.map((blob, i) => ({ kind: "said", text: `m${i}`, message: `m${i}`, full: { chars: 5000, blob } }));
const file = (blob: string) => ({ sha: blob, name: "said.txt", mimeType: "text/plain", size: 5000 });
/** Who holds each blob, by holder. */
const holders = async (store: Awaited<ReturnType<typeof openStore>>) =>
	Object.fromEntries(
		Object.entries((await store.snapshot(Blobs, context))?.blobs ?? {}).map(([blob, row]) => [
			blob,
			Object.keys(row.holders).sort(),
		]),
	);

it("a session that stops naming a blob lets go of its own hold only: another session's and a chat's stay", async () => {
	const store = await openStore(await tempHome(), { models: echoModels().models, registry: createRegistry() });
	try {
		await store.commit(async (tx) => {
			for (const holder of ["harness:1", "harness:2", 9]) await hold(tx, holder, file(sha("a")), "agent", 1);
			await holdNamed(tx, 1, naming(sha("a")), naming(), 1);
		}, context);
		expect((await holders(store))[sha("a")]).toEqual(["9", "harness:2"]);
	} finally {
		await store.close(context);
	}
});

it("a session that stops naming one blob keeps its hold on the others it still names", async () => {
	const store = await openStore(await tempHome(), { models: echoModels().models, registry: createRegistry() });
	try {
		await store.commit(async (tx) => {
			for (const blob of [sha("a"), sha("b")]) await hold(tx, "harness:1", file(blob), "agent", 1);
			await holdNamed(tx, 1, naming(sha("a"), sha("b")), naming(sha("b")), 1);
		}, context);
		const held = await holders(store);
		expect(held[sha("a")]).toEqual([]);
		expect(held[sha("b")]).toEqual(["harness:1"]);
	} finally {
		await store.close(context);
	}
});

it("after every save a session holds exactly the stored blobs its record names, whatever it held before", async () => {
	const pool = ["a", "b", "c", "d"].map(sha);
	const record = fc.subarray(pool);
	await fc.assert(
		fc.asyncProperty(fc.array(record, { minLength: 1, maxLength: 6 }), record, async (saves, first) => {
			const store = await openStore(await tempHome(), { models: echoModels().models, registry: createRegistry() });
			try {
				// every blob stored, a chat's: the record that came before may name some this session never held
				await store.commit(async (tx) => {
					for (const blob of pool) await hold(tx, 9, file(blob), "owner", 1);
				}, context);
				let before = first;
				for (const after of saves) {
					await store.commit((tx) => holdNamed(tx, 1, naming(...before), naming(...after), 1), context);
					const held = await holders(store);
					for (const blob of pool) {
						expect(held[blob]?.includes("harness:1"), blob).toBe(after.includes(blob));
						expect(held[blob]?.includes("9")).toBe(true);
					}
					before = after;
				}
			} finally {
				await store.close(context);
			}
		}),
		{ numRuns: pbtRuns(20) },
	);
});
