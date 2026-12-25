/**
 * Harness sessions over ACP v2, against the fake agent in its v2 mode (test/fixtures/fake-acp-agent.ts, FAKE_ACP_V2):
 * the orders claude-agent-acp 0.100.0 and codex-acp 2.5.0 send, read in their source, not a model's real run. Its
 * background work is timers inside the fake, so nothing here starts a process that could outlive it.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRegistry, defineExtension } from "@earendil-works/pi-durable";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { Blobs, blobHash } from "../src/core/blobs.ts";
import { answerAsk, defineHarnesses, Harnesses, harnessHolder, steer, stopSession } from "../src/core/harness.ts";
import { FOLLOW_UPS_MAX } from "../src/core/harness-lifecycle.ts";
import { context, openStore } from "../src/core/store.ts";
import { echoModels } from "./fixtures/models.ts";
import { blobStore, tempHome, until } from "./helpers.ts";

const FAKE = join(import.meta.dirname, "fixtures/fake-acp-agent.ts");

type Logged = { [field: string]: unknown };

async function setup(
	env: { [name: string]: string },
	{ stopMs, settleMs = 3000 }: { stopMs?: number; settleMs?: number } = {},
) {
	const home = await tempHome();
	const folder = await mkdtemp(join(homedir(), ".banda-test-folder-"));
	onTestFinished(() => rm(folder, { recursive: true, force: true }));
	const log = join(folder, "requests.jsonl");
	vi.stubEnv("FAKE_ACP_LOG", log);
	for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});
	const woke: { text: string; state: unknown }[] = [];
	const made = defineHarnesses({
		blobs: blobStore(),
		home,
		definitions: () =>
			new Map([
				["fake", { name: "fake", service: "Fake Code", command: process.execPath, args: [FAKE], mode: "acceptEdits" }],
			]),
		followUp: async (_tx, _chat, input) => {
			woke.push({ text: input.text, state: input.entry.data.state });
			return 0;
		},
		log: () => {},
		openMs: 20_000,
		// longer than the fake's follow-up delay (FAKE_ACP_FOLLOW_MS, 1.5 s), shorter than SETTLE_MS so tests stay quick
		settleMs,
		...(stopMs === undefined ? {} : { stopMs }),
	});
	const registry = createRegistry();
	registry.install(defineExtension({ name: "test.harness-v2", tasks: [made.Session] }));
	const harness = await openStore(home, { models: echoModels().models, registry });
	harness.resume();
	onTestFinished(() => harness.close(context));
	const chat = await harness.commit(
		async (tx) => Number((await tx.createConversation({ ownership: { kind: "ownerless" } })).id),
		context,
	);
	const sessions = async () => (await harness.snapshot(Harnesses, context))?.sessions ?? {};
	const logged = async (): Promise<Logged[]> =>
		(await readFile(log, "utf8").catch(() => ""))
			.split("\n")
			.filter((line) => line !== "")
			.map((line) => JSON.parse(line) as Logged);
	const begin = (ask: string) =>
		harness.commit((tx) => made.begin(tx, { chat, agent: "sancho", harness: "fake", folder, ask }), context);
	const result = (text: string | undefined) =>
		JSON.parse(/<harness-result[^>]*>\n(.*)\n<\/harness-result>/s.exec(text ?? "")?.[1] ?? "{}");
	return { harness, sessions, logged, begin, woke, result };
}

describe("a harness session over ACP v2", () => {
	it("outlives a turn that ended while its background command runs, then ends done once the list is empty", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" });
		const task = await s.begin("bg 1500\nsay started it");
		// its turn ended, its command runs on: still live, recorded as working in the background
		const during = await until(async () => {
			const one = (await s.sessions())[task];
			return one?.background?.foreground === "idle" && one.background.items.length === 1 ? one : undefined;
		});
		expect(during.state).toBe("working");
		expect(during.ended).toBeUndefined();
		expect((await s.logged()).some((entry) => entry.ended === "end_turn")).toBe(true);
		expect(s.woke).toEqual([]);
		await until(() => s.woke.length === 1);
		const ended = (await s.sessions())[task];
		expect(ended?.state).toBe("done");
		// the command was never cancelled: it ran to its own end
		const log = await s.logged();
		expect(log.find((entry) => entry.backgroundEnded !== undefined)).toMatchObject({ status: "completed" });
		expect(log.some((entry) => entry.cancelItem !== undefined)).toBe(false);
		expect(log.find((entry) => entry.mode !== undefined)).toEqual(expect.objectContaining({ mode: "acceptEdits" }));
		expect(s.result(s.woke[0]?.text).background).toEqual({
			reported: true,
			stopped: [],
			ended: [{ type: "terminal", status: "exited" }],
		});
	});

	it("stores its report when its turn ends, while its background work runs on", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" });
		const task = await s.begin("bg 3000\nsays 700 abc🙂d<");
		await until(async () => {
			const one = (await s.sessions())[task];
			return one?.background?.foreground === "idle" && one.background.items.length === 1 ? one : undefined;
		});
		// a flush's while later: its turn over, the message has ended, though the session has not
		await new Promise((resolve) => setTimeout(resolve, 600));
		const during = (await s.sessions())[task];
		expect(during?.ended).toBeUndefined();
		expect(during?.steps.at(-1)).toMatchObject({ kind: "said", full: { chars: 4200, blob: expect.any(String) } });
		await until(() => s.woke.length === 1);
	});

	it("a message of a later turn is stored once it ends, never while it is said", async () => {
		// v1: a note waits for the turn it came in; its own turn begins when that one ends, with no state of its own
		const s = await setup({});
		const task = await s.begin("sleep 1000\nsay one");
		await until(async () => (await s.sessions())[task]?.state === "working");
		await s.harness.commit((tx) => steer(tx, task, "says 700 abc🙂d<\nsleep 2000", Date.now()), context);
		const open = await until(async () => {
			const last = (await s.sessions())[task]?.steps.at(-1);
			// v1 runs one message on into the next: "one" and the note's report are one step
			return last?.kind === "said" && (last.full?.chars ?? 0) >= 4200 ? last : undefined;
		});
		// a flush's while later, the message still being said: its cut, and no blob of what it said so far
		await new Promise((resolve) => setTimeout(resolve, 600));
		const during = (await s.sessions())[task];
		expect(open.full?.blob).toBeUndefined();
		expect(during?.ended).toBeUndefined();
		const last = during?.steps.at(-1);
		expect(last?.kind).toBe("said");
		expect(last?.kind === "said" ? last.full?.blob : "none").toBeUndefined();
		await until(() => s.woke.length === 1);
		expect((await s.sessions())[task]?.steps.at(-1)).toMatchObject({ full: { blob: expect.any(String) } });
	});

	it("a chunk that comes while a session closes with its turn still open keeps the report named", async () => {
		// v1; the cancel is ignored, so Stop ends at its clock with the turn open; the close is never answered, so a chunk
		// sent meanwhile is applied and flushed while it closes (second review of #319)
		const s = await setup({ FAKE_ACP_WEDGE: "1", FAKE_ACP_CLOSE: "1", FAKE_ACP_CLOSE_HANG: "1" }, { stopMs: 1500 });
		const task = await s.begin("says 700 abc🙂d<\nlate 2600 TAIL\nsleep 60000");
		await until(async () => {
			const last = (await s.sessions())[task]?.steps.at(-1);
			return last?.kind === "said" && last.full?.chars === 4200 ? last : undefined;
		});
		await s.harness.commit((tx) => stopSession(tx, task), context);
		await until(() => s.woke.length === 1);
		expect((await s.logged()).some((entry) => entry.lateSent !== undefined)).toBe(true);
		const last = [...((await s.sessions())[task]?.steps ?? [])].reverse().find((step) => step.kind === "said");
		expect(last).toMatchObject({ full: { chars: 4204, blob: expect.any(String) } });
	}, 60_000);

	it("past the bound a message keeps, its record says how long it was, more than its blob holds", async () => {
		const s = await setup({});
		const task = await s.begin(`says 200 ${"q".repeat(6000)}`);
		await until(() => s.woke.length === 1);
		const big = (await s.sessions())[task]?.steps.find((step) => step.kind === "said" && step.full !== undefined);
		expect(big).toMatchObject({ full: { chars: 1_200_000, blob: expect.any(String) } });
	}, 60_000);

	it("an ended session keeps and holds its last message and the newest 20 earlier cut ones, and lets go of the rest", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" });
		// 22 messages past the cut, each its own ("a0" 2,100 times, "a1" 2,100 times, …), and 20 reads before the last, so
		// an ended record (40 steps) has no room left for the oldest
		const texts = Array.from({ length: 22 }, (_, i) => `a${i}`.repeat(2100));
		const says = texts.map((_, i) => `says 2100 a${i}`);
		const reads = Array.from({ length: 20 }, (_, i) => `read src/f${i}.ts`);
		const task = await s.begin([...says.slice(0, 21), ...reads, says[21]].join("\n"));
		await until(() => s.woke.length === 1);
		const sha = (text: string) => blobHash(Buffer.from(text));
		const blobs = (await s.harness.snapshot(Blobs, context))?.blobs ?? {};
		const held = Object.keys(blobs).filter((one) => blobs[one]?.holders[harnessHolder(task)] !== undefined);
		// the oldest goes; the newest 20 earlier ones and the last stay held, and named by the record
		expect(held.sort()).toEqual(texts.slice(1).map(sha).sort());
		const result = s.result(s.woke[0]?.text);
		expect(result.saidFull.blob).toBe(sha(texts[21] ?? ""));
		expect(result.earlierFull.map((one: { blob: string }) => one.blob)).toEqual(texts.slice(1, 21).map(sha));
		expect(result.omitted.earlierFull).toBe(1);
	}, 60_000);

	it("Stop closes the session first, which ends its background work too, without waiting out its clock", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" }, { stopMs: 20_000 });
		const task = await s.begin("bg 600000\nmonitor 600000\nsay watching");
		await until(async () => {
			const one = (await s.sessions())[task];
			return one?.background?.foreground === "idle" && one.background.items.length === 2;
		});
		const asked = Date.now();
		await s.harness.commit((tx) => stopSession(tx, task), context);
		await until(() => s.woke.length === 1);
		expect(Date.now() - asked).toBeLessThan(15_000);
		expect((await s.sessions())[task]?.state).toBe("stopped");
		const log = await s.logged();
		// session/close, the one request that ends what a cancel spares; once, and nothing cancelled one by one after
		expect(log.filter((entry) => entry.closed !== undefined)).toHaveLength(1);
		expect(log.some((entry) => entry.cancelItem !== undefined || entry.cancel !== undefined)).toBe(false);
	});

	it("Stop whose close goes unanswered cancels the turn and each listed item, still before its clock", async () => {
		const s = await setup({ FAKE_ACP_V2: "1", FAKE_ACP_CLOSE_HANG: "1" }, { stopMs: 20_000 });
		const task = await s.begin("bg 600000\nmonitor 600000\nsay watching");
		await until(async () => {
			const one = (await s.sessions())[task];
			return one?.background?.foreground === "idle" && one.background.items.length === 2;
		});
		const asked = Date.now();
		await s.harness.commit((tx) => stopSession(tx, task), context);
		await until(() => s.woke.length === 1);
		expect(Date.now() - asked).toBeLessThan(15_000);
		expect((await s.sessions())[task]?.state).toBe("stopped");
		const log = await s.logged();
		const order = log.flatMap((entry) =>
			entry.closeIgnored !== undefined ? ["close"] : entry.cancelItem !== undefined ? ["item"] : [],
		);
		expect(order).toEqual(["close", "item", "item"]);
	});

	it("a note sent mid-turn is taken in after it, and the session ends only after its turn too", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" });
		const task = await s.begin("sleep 400\nsay first");
		await until(async () => (await s.sessions())[task]?.state === "working");
		await s.harness.commit((tx) => steer(tx, task, "say second", Date.now()), context);
		await until(() => s.woke.length === 1);
		const log = await s.logged();
		expect(log.filter((entry) => entry.ended === "end_turn")).toHaveLength(2);
		expect((await s.sessions())[task]?.state).toBe("done");
		// both turns' words: the note's turn ran before the end
		expect(log.filter((entry) => entry.prompt !== undefined).map((entry) => entry.prompt)).toEqual([
			"sleep 400\nsay first",
			"say second",
		]);
		expect(s.result(s.woke[0]?.text).said).toMatch(/second$/);
	});

	it("an ask from background work while its turn is idle holds the session open until the owner answers", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" });
		const task = await s.begin("bgask 300 npm run deploy\nsay waiting on it");
		const ask = await until(async () => (await s.sessions())[task]?.asks?.[0]);
		expect(ask.command).toBe("npm run deploy");
		expect((await s.logged()).some((entry) => entry.ended === "end_turn")).toBe(true);
		expect(s.woke).toEqual([]);
		await s.harness.commit((tx) => answerAsk(tx, task, ask.id, false), context);
		await until(() => s.woke.length === 1);
		expect((await s.sessions())[task]?.state).toBe("done");
		expect((await s.logged()).find((entry) => entry.background === true)).toMatchObject({
			answer: { outcome: "selected", optionId: "reject" },
		});
	});

	it("an ask the harness withdraws is gone from the owner, and the session ends without an answer", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" });
		const task = await s.begin("withdraw 600 git push\nsay gave up");
		await until(async () => (await s.sessions())[task]?.asks?.[0]);
		await until(() => s.woke.length === 1);
		const ended = (await s.sessions())[task];
		expect(ended?.state).toBe("done");
		expect(ended?.asks ?? []).toEqual([]);
		expect((await s.logged()).some((entry) => entry.withdrew === "git push")).toBe(true);
	});

	it("a turn's end alone, its list as it was, reaches the record", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" }, { stopMs: 20_000 });
		// the list changes early and is written; the turn ends a second later with the same list and nothing else said
		const task = await s.begin("task 600000\nsleep 1000");
		await until(async () => (await s.sessions())[task]?.background?.running === 1);
		await until(async () => (await s.logged()).some((entry) => entry.ended === "end_turn"));
		await until(async () => (await s.sessions())[task]?.background?.foreground === "idle");
		await s.harness.commit((tx) => stopSession(tx, task), context);
		await until(() => s.woke.length === 1);
	});

	it("an ask the harness withdraws before banda has it recorded never reaches the owner", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" }, { stopMs: 20_000 });
		// the withdrawal comes on the ask's heels, while banda still records it; background work keeps the session open
		const task = await s.begin(`task 600000\nwithdraw 0 git push\nsay waiting`);
		await until(async () => (await s.logged()).some((entry) => entry.withdrew === "git push"));
		await until(async () => {
			const one = (await s.sessions())[task];
			return one?.background?.foreground === "idle" && one.background.running === 1;
		});
		// what either commit wrote is in by now: the turn ended after both
		await new Promise((resolve) => setTimeout(resolve, 300));
		const open = (await s.sessions())[task];
		expect(open?.asks ?? []).toEqual([]);
		expect(open?.state).not.toBe("waiting");
		await s.harness.commit((tx) => stopSession(tx, task), context);
		await until(() => s.woke.length === 1);
	});

	it("Stop with work that has no cancel of its own closes the session at once, not at its clock", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" }, { stopMs: 20_000 });
		const task = await s.begin("task 600000\nsay waiting");
		await until(async () => {
			const one = (await s.sessions())[task];
			return one?.background?.foreground === "idle" && one.background.running === 1;
		});
		const asked = Date.now();
		await s.harness.commit((tx) => stopSession(tx, task), context);
		await until(() => s.woke.length === 1);
		expect(Date.now() - asked).toBeLessThan(15_000);
		expect((await s.sessions())[task]?.state).toBe("stopped");
		expect((await s.logged()).some((entry) => entry.closed !== undefined)).toBe(true);
	});

	/**
	 * Claude Code's own follow-up on a finished background command (the run its task notification starts). In
	 * claude-agent-acp 0.100.0's order the list empties under `idle` first and the follow-up's `running` comes only with
	 * the model's first message (1.1 to 2.2 s later in the recorded sessions): the session settles, its process alive,
	 * and the follow-up continues it on the same card; its agent wakes once, after it, with its words.
	 */
	it("settles a done session for Claude Code's follow-up, which continues it, and wakes its agent once after (0.100.0's order)", async () => {
		const s = await setup({ FAKE_ACP_V2: "1", FAKE_ACP_FOLLOW_MS: "1500" });
		const task = await s.begin("bgfollow 300 the tests passed, committing\nsay started the tests");
		// done on evidence, held for the follow-up: settling, nobody woken yet
		await until(async () => (await s.sessions())[task]?.state === "settling");
		expect(s.woke).toEqual([]);
		await until(() => s.woke.length === 1);
		const ended = (await s.sessions())[task];
		expect(ended?.state).toBe("done");
		expect(ended?.followUps).toBe(1);
		expect(s.result(s.woke[0]?.text).said).toContain("the tests passed, committing");
		expect(s.result(s.woke[0]?.text).followUps).toBe(1);
		expect(s.woke[0]?.text).toContain("after going on by itself once");
		expect((await s.logged()).some((entry) => entry.followedUp !== undefined)).toBe(true);
		await new Promise((resolve) => setTimeout(resolve, 500));
		expect(s.woke).toHaveLength(1);
	});

	it("ends done once the window passes with no follow-up, never followed up", async () => {
		const s = await setup({ FAKE_ACP_V2: "1", FAKE_ACP_FOLLOW_MS: "6000" }, { settleMs: 1500 });
		const task = await s.begin("bgfollow 300 too late to be heard\nsay started the tests");
		await until(async () => (await s.sessions())[task]?.state === "settling");
		await until(() => s.woke.length === 1);
		const ended = (await s.sessions())[task];
		expect(ended?.state).toBe("done");
		expect(ended?.followUps).toBeUndefined();
		expect(s.result(s.woke[0]?.text).said).toBe("started the tests");
	});

	it("does not settle a session whose background work never ended past its turn: done at once", async () => {
		const s = await setup({ FAKE_ACP_V2: "1" }, { settleMs: 60_000 });
		const asked = Date.now();
		const task = await s.begin("say all done");
		await until(() => s.woke.length === 1);
		expect(Date.now() - asked).toBeLessThan(30_000);
		expect((await s.sessions())[task]?.state).toBe("done");
	});

	it("a note sent while it settles reopens its ordinary work: never counted as going on by itself", async () => {
		const s = await setup({ FAKE_ACP_V2: "1", FAKE_ACP_FOLLOW_MS: "60000" }, { settleMs: 60_000 });
		const task = await s.begin("bgfollow 300 never heard\nsay started the tests");
		await until(async () => (await s.sessions())[task]?.state === "settling");
		await s.harness.commit((tx) => steer(tx, task, "say noted", Date.now()), context);
		// the note's run, then done at once: it ran after the work ended, so no follow-up is awaited, and no 60 s wait
		await until(() => s.woke.length === 1);
		const ended = (await s.sessions())[task];
		expect(ended?.state).toBe("done");
		expect(ended?.followUps).toBeUndefined();
		expect(s.result(s.woke[0]?.text).said).toMatch(/noted$/);
		expect(s.woke[0]?.text).not.toContain("going on by itself");
	});

	it("follows up at most FOLLOW_UPS_MAX times: past it, the next quiet ends it done", async () => {
		const s = await setup({ FAKE_ACP_V2: "1", FAKE_ACP_FOLLOW_MS: "400", FAKE_ACP_FOLLOW_AGAIN: "5" });
		const task = await s.begin("bgfollow 200 went on\nsay started");
		await until(() => s.woke.length === 1);
		const ended = (await s.sessions())[task];
		expect(ended?.state).toBe("done");
		expect(ended?.followUps).toBe(FOLLOW_UPS_MAX);
		expect(s.woke[0]?.text).toContain(`after going on by itself ${FOLLOW_UPS_MAX} times`);
		// the harness had more to say: the run past the bound was not waited for (the fake may still log it as it closes)
		const followed = (await s.logged()).filter((entry) => entry.followedUp !== undefined).length;
		expect(followed).toBeGreaterThanOrEqual(FOLLOW_UPS_MAX);
	});

	it("Stop while it settles ends it stopped, at once", async () => {
		const s = await setup({ FAKE_ACP_V2: "1", FAKE_ACP_FOLLOW_MS: "60000" }, { settleMs: 60_000, stopMs: 20_000 });
		const task = await s.begin("bgfollow 300 never heard\nsay started the tests");
		await until(async () => (await s.sessions())[task]?.state === "settling");
		const asked = Date.now();
		await s.harness.commit((tx) => stopSession(tx, task), context);
		await until(() => s.woke.length === 1);
		expect(Date.now() - asked).toBeLessThan(15_000);
		expect((await s.sessions())[task]?.state).toBe("stopped");
	});

	it("keeps it open when the adapter opens the follow-up's run before the list drops the command", async () => {
		const s = await setup({ FAKE_ACP_V2: "1", FAKE_ACP_FOLLOWUP: "atomic", FAKE_ACP_FOLLOW_MS: "1500" });
		const task = await s.begin("bgfollow 300 the tests passed, committing\nsay started the tests");
		await until(() => s.woke.length === 1);
		expect((await s.sessions())[task]?.state).toBe("done");
		expect(s.result(s.woke[0]?.text).said).toContain("the tests passed, committing");
		expect((await s.logged()).some((entry) => entry.followedUp !== undefined)).toBe(true);
	});

	it("an agent that never reports background work ends closed with its turn, never done, and says so", async () => {
		const s = await setup({ FAKE_ACP_V2: "unreported" });
		const task = await s.begin("say all done");
		await until(() => s.woke.length === 1);
		const ended = (await s.sessions())[task];
		expect(ended?.state).toBe("closed");
		expect(ended?.background?.reported).toBe(false);
		expect(s.woke[0]?.state).toBe("closed");
		expect(s.woke[0]?.text).toContain("whether everything it started had finished is not known");
	});

	it("a v2 agent that does not offer the mode banda sets is stopped before anything is sent", async () => {
		const s = await setup({ FAKE_ACP_V2: "1", FAKE_ACP_NO_MODE: "1" });
		const task = await s.begin("say hi");
		await until(() => s.woke.length === 1);
		expect((await s.sessions())[task]?.state).toBe("failed");
		expect((await s.logged()).some((entry) => entry.prompt !== undefined)).toBe(false);
	});
});
