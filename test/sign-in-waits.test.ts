/**
 * Unattended work waits while a provider's sign-in fails to renew (src/core/sign-in-waits.ts): a routine's due run and
 * a watch's wake wait for the provider their agent thinks with, burn nothing and tell no chat, and go on once it works,
 * a routine with one run for every due time that came meanwhile and a watch with one wake. The owner's Run now and Check
 * now are tried anyway. The trouble is #235's, told and checked as the daemon does (`defineSignInTrouble`).
 */
import { createModels, fauxAssistantMessage, fauxProvider, type Context as ModelContext } from "@earendil-works/pi-ai";
import {
	AgentDoc,
	type ConversationId,
	createRegistry,
	defineExtension,
	type Harness,
	type SetTimer,
	type TaskId,
} from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { Accepted, shaOf } from "../src/core/agents.ts";
import { setModels } from "../src/core/companion.ts";
import { OWNER } from "../src/core/gateway.ts";
import { RoutineRuns, Routines, routinePath, TROUBLE, WAKE } from "../src/core/routines.ts";
import { defineSignInTrouble, SignInTrouble } from "../src/core/sign-in-trouble.ts";
import { context, openStore } from "../src/core/store.ts";
import { TIERS } from "../src/core/tiers.ts";
import { defineCore, Routes } from "../src/core/turn.ts";
import { Watches } from "../src/core/watches.ts";
import type { Workspace } from "../src/server/agents.ts";
import { routines as routineViews } from "../src/server/routines.ts";
import { watches as watchViews } from "../src/server/watches.ts";
import { Faults } from "./fault/faults.ts";
import { NOW, watchScenario, world } from "./fault/watch-scenario.ts";
import { blobStore, FAUX_MODEL, FakeGateway, tempHome, until } from "./helpers.ts";

const MINUTE = 60_000;
const START = new Date(2026, 10, 2, 8, 0).getTime();
/** The lead thinks with the configured model's provider; `WORK` is a second account, which a choice of models moves it to. */
const FAUX = FAUX_MODEL.provider;
const WORK = `${FAUX}@work`;
const EVERY_10M = "---\ndescription: Prices\nevery: 10m\n---\nLook at the prices.";

/** What a test holds back until it lets go: a run's answer, a check's renewal. */
type Gate = { wait?: Promise<void>; release?: () => void };
const hold = (gate: Gate) => {
	gate.wait = new Promise<void>((resolve) => {
		gate.release = resolve;
	});
	return () => letGo(gate);
};
const letGo = (gate: Gate) => {
	gate.release?.();
	delete gate.wait;
	delete gate.release;
};

/** Both providers' faux models, answering every request in words, once `answers` lets them. */
function models(answers: Gate) {
	const all = createModels();
	for (const provider of [FAUX, WORK]) {
		const faux = fauxProvider({ provider, models: [{ id: FAUX_MODEL.modelId }] });
		all.setProvider(faux.provider);
		const answer = async (_: ModelContext) => {
			await answers.wait;
			return fauxAssistantMessage("ok");
		};
		faux.setResponses(Array.from({ length: 200 }, () => answer as never));
	}
	return all;
}

function setup(home: string) {
	const gateway = new FakeGateway();
	const clock = { now: START };
	const refused = new Set<string>();
	const answers: Gate = {};
	const renewal: Gate = {};
	const setTimer: SetTimer = (callback, delay, { background }) => {
		const timer = setTimeout(callback, Math.max(0, Math.min(delay, 5)));
		if (background) timer.unref();
		return () => clearTimeout(timer);
	};
	// the check renews as the daemon's does: refused while the test says so, and taking as long as it holds it
	const signIns = defineSignInTrouble({
		renew: async (provider) => {
			await renewal.wait;
			return !refused.has(provider);
		},
	});
	const core = defineCore({
		signInHeld: (tx, provider) => signIns.held(tx, provider),
		blobs: blobStore(),
		gateway: () => gateway,
		model: () => FAUX_MODEL,
		retryDelay: () => 5,
		now: () => clock.now,
		agentOrigin: (agent) => ({ gateway: "fake", peer: OWNER, thread: `agent:${agent}` }),
	});
	const open = async () => {
		const registry = createRegistry();
		registry.install(core.extension);
		registry.install(defineExtension({ name: "banda.sign-in", tasks: [signIns.SignInCheck] }));
		const harness = await openStore(home, {
			models: models(answers),
			registry,
			now: () => clock.now,
			setTimer,
			settings: { retry: { maxRetries: 0 } },
		});
		// as the daemon starts: every failing provider checked at once, then the tasks resumed and the routines reconciled
		await signIns.reconcile(harness);
		harness.resume();
		await core.reconcile(harness);
		return harness;
	};
	const allow = async (harness: Harness, name: string, file: string) => {
		await harness.commit(async (tx) => {
			(await tx.doc(Accepted)).files[routinePath({ name })] = { sha: shaOf(file), text: file, at: clock.now };
			(await tx.doc(Routines)).routines[name] ??= { path: routinePath({ name }) };
		}, context);
		await core.reconcile(harness);
	};
	/** `provider`'s renewal fails, as the credential store tells it, and goes on failing at its checks. */
	const breaks = (harness: Harness, provider: string) => {
		refused.add(provider);
		return signIns.told(harness, provider, { broken: true, expires: 0 }, clock.now);
	};
	/** The owner signs `provider` in again. */
	const signsIn = (harness: Harness, provider: string) => {
		refused.delete(provider);
		return signIns.told(harness, provider, { broken: false }, clock.now);
	};
	return { core, signIns, open, allow, clock, refused, breaks, signsIn, answers, renewal };
}

const record = async (harness: Harness, name: string) => (await harness.snapshot(Routines, context))?.routines[name];

/** The wakes of `routine` its runs took, the owner's Run now apart. */
const wakes = async (harness: Harness, routine: string) => {
	const found: { due: number; owner?: true; run: number; text: string }[] = [];
	const runs = (await harness.snapshot(RoutineRuns, context))?.runs ?? {};
	for (const run of Object.keys(runs)) {
		const page = await (await harness.conversation(Number(run) as ConversationId, context))?.entries(
			{ order: "ascending" },
			1000,
			undefined,
			context,
		);
		for (const entry of page?.items ?? []) {
			const data = entry.data as { routine?: string; due: number; owner?: true };
			if (entry.kind === WAKE && data.routine === routine)
				found.push({
					due: data.due,
					...(data.owner ? { owner: true as const } : {}),
					run: Number(run),
					// what the run's conversation holds, the model's input among it
					text: JSON.stringify(page?.items),
				});
		}
	}
	return found;
};

/** Every entry the routes' chats hold: what the owner would read. */
const chatEntries = async (harness: Harness) => {
	const kinds: string[] = [];
	for (const { chat } of Object.values((await harness.snapshot(Routes, context))?.routes ?? {})) {
		const page = await (await harness.conversation(chat as ConversationId, context))?.entries(
			{ order: "ascending" },
			1000,
			undefined,
			context,
		);
		for (const entry of page?.items ?? []) kinds.push(entry.kind);
	}
	return kinds;
};

/** Whether routine `name`'s task holds a due time for `provider`'s sign-in: at that due time, waiting on its check. */
const holding = async (harness: Harness, name: string, provider: string = FAUX) => {
	const task = (await record(harness, name))?.task;
	const state = task === undefined ? undefined : (await harness.getTask(task as TaskId, context))?.state;
	const check = (await harness.snapshot(SignInTrouble, context))?.providers[provider]?.check;
	return (
		state?.status === "waiting" &&
		(state.checkpoint as { phase: string }).phase === "fire" &&
		check !== undefined &&
		state.on.includes(check as TaskId)
	);
};

const idle = (harness: Harness) =>
	until(async () => {
		const graph = await harness.watchTaskGraph(context);
		const busy = Object.values(graph.value.tasks).some(
			(task) => task.kind !== "banda.routine" && task.kind !== "banda.sign-in-check",
		);
		await graph.stop();
		return !busy;
	});

/** A workspace with no box: the views show what is in effect. */
const noBox = { root: "/nowhere", env: () => ({}) } as unknown as Workspace;

describe("a routine whose agent's provider cannot renew its sign-in", () => {
	it("waits through its due times, writing nothing and burning nothing, and runs once when the check works", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await s.breaks(harness, FAUX);
			// six due times pass: its check fails at 1, 5, 15 and 30 minutes, then hourly
			for (let i = 0; i < 6; i++) {
				s.clock.now += 10 * MINUTE;
				await until(() => holding(harness, "prices"));
			}
			await idle(harness);
			expect(await wakes(harness, "prices")).toEqual([]);
			const waiting = await record(harness, "prices");
			// no run, no attempt, no failure, no trouble: and no chat was even made for it
			expect(waiting?.runs).toBeUndefined();
			expect(waiting?.wakes).toBeUndefined();
			expect(waiting?.failed).toBeUndefined();
			expect(waiting?.fired).toBeUndefined();
			expect(await chatEntries(harness)).toEqual([]);
			// its row says what it waits for, by the name the owner knows the provider by
			const [view] = await routineViews(harness, noBox, s.clock.now, context, { name: () => "Faux" });
			expect(view?.waits).toEqual({ provider: "Faux" });
			// the renewal works at its next check: one run, for the first due time it waited for, covering them all
			s.refused.delete(FAUX);
			s.clock.now += 60 * MINUTE;
			await until(async () => (await wakes(harness, "prices")).length > 0);
			await idle(harness);
			expect((await wakes(harness, "prices")).map((wake) => wake.due)).toEqual([START + 10 * MINUTE]);
			// its wake says it runs late, and for how many due times: every ten minutes from 08:10 to 10:00
			const [late] = await wakes(harness, "prices");
			expect(late?.text).toContain("08:10");
			expect(late?.text).toMatch(/runs late, at 2026-11-02 10:00 \S+, once for all 12 due times since then: Prices\./);
			expect((await harness.snapshot(SignInTrouble, context))?.providers[FAUX]).toBeUndefined();
			const ran = await record(harness, "prices");
			expect(ran?.runs).toHaveLength(1);
			expect(ran?.fired).toBe(s.clock.now);
			expect(await chatEntries(harness)).not.toContain(TROUBLE);
			const [after] = await routineViews(harness, noBox, s.clock.now, context, { name: () => "Faux" });
			expect(after?.waits).toBeUndefined();
			// and then on its schedule again, a run at its due time saying nothing of being late
			s.clock.now += 10 * MINUTE;
			await until(async () => (await wakes(harness, "prices")).length === 2);
			const onTime = (await wakes(harness, "prices")).find((wake) => wake.due === s.clock.now);
			expect(onTime?.text).toContain("was due at");
			expect(onTime?.text).not.toContain("runs late");
		} finally {
			await harness.close(context);
		}
	}, 30_000);

	it("runs once as soon as the owner signs in again, with no clock moving", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await s.breaks(harness, FAUX);
			s.clock.now += 30 * MINUTE;
			await until(() => holding(harness, "prices"));
			await s.signsIn(harness, FAUX);
			await until(async () => (await wakes(harness, "prices")).length > 0);
			await idle(harness);
			expect(await wakes(harness, "prices")).toHaveLength(1);
		} finally {
			await harness.close(context);
		}
	}, 30_000);

	it("the owner's Run now is tried anyway, and the due time it holds still waits", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await s.breaks(harness, FAUX);
			s.clock.now += 10 * MINUTE;
			await until(() => holding(harness, "prices"));
			expect(await s.core.runRoutine(harness, "prices", "click-1")).toBe("ran");
			await until(async () => (await wakes(harness, "prices")).length > 0);
			await idle(harness);
			expect(await wakes(harness, "prices")).toEqual([expect.objectContaining({ owner: true })]);
			expect(await holding(harness, "prices")).toBe(true);
		} finally {
			await harness.close(context);
		}
	}, 30_000);

	it("the owner's Run now whose renewal works does the due time it held: nothing skipped, nothing told", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await s.breaks(harness, FAUX);
			// at the very minute it was due, so the run started since that due time started at it
			s.clock.now += 10 * MINUTE;
			await until(() => holding(harness, "prices"));
			// the owner runs it now; its run goes on, and its renewal working clears the trouble as the store tells it
			const answer = hold(s.answers);
			expect(await s.core.runRoutine(harness, "prices", "click-1")).toBe("ran");
			await s.signsIn(harness, FAUX);
			// the due time it held wakes while that run still goes: the run is its run
			await until(async () => (await record(harness, "prices"))?.fired === s.clock.now);
			const during = await record(harness, "prices");
			expect(during?.runs?.map((run) => run.skipped)).toEqual([undefined]);
			expect(during?.runs?.[0]?.owner).toBe(true);
			expect(during?.stalled).toBeUndefined();
			expect(await chatEntries(harness)).not.toContain(TROUBLE);
			answer();
			await idle(harness);
			expect(await wakes(harness, "prices")).toEqual([expect.objectContaining({ owner: true })]);
			expect((await record(harness, "prices"))?.runs).toHaveLength(1);
			expect(await chatEntries(harness)).not.toContain(TROUBLE);
			// and its schedule goes on from there
			s.clock.now += 10 * MINUTE;
			await until(async () => (await wakes(harness, "prices")).length === 2);
			await idle(harness);
			expect(await chatEntries(harness)).not.toContain(TROUBLE);
		} finally {
			letGo(s.answers);
			await harness.close(context);
		}
	}, 30_000);

	it("two routines held for one provider wait on one check, which no hold replaces, and each runs once", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await s.allow(harness, "news", EVERY_10M.replace("Prices", "News"));
			await s.breaks(harness, FAUX);
			const check = async () => (await harness.snapshot(SignInTrouble, context))?.providers[FAUX]?.check;
			const first = await check();
			// through three due times, each of the two holding again as the check's tries wake nobody
			for (let i = 0; i < 3; i++) {
				s.clock.now += 10 * MINUTE;
				await until(async () => (await holding(harness, "prices")) && (await holding(harness, "news")));
				await idle(harness);
				expect(await check()).toBe(first);
			}
			await s.signsIn(harness, FAUX);
			await until(async () => (await wakes(harness, "prices")).length > 0 && (await wakes(harness, "news")).length > 0);
			await idle(harness);
			expect(await wakes(harness, "prices")).toHaveLength(1);
			expect(await wakes(harness, "news")).toHaveLength(1);
		} finally {
			await harness.close(context);
		}
	}, 30_000);

	it("says which state the sign-in is in: checked again at first, called expired after a quarter of an hour", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			const waits = async () =>
				(await routineViews(harness, noBox, s.clock.now, context, { name: () => "Faux" }))[0]?.waits;
			// its renewal fails from 08:07, and again at each check, as the credential store tells it
			s.clock.now = START + 7 * MINUTE;
			await s.breaks(harness, FAUX);
			expect(await waits()).toBeUndefined();
			for (const minute of [8, 10]) {
				s.clock.now = START + minute * MINUTE;
				await s.breaks(harness, FAUX);
			}
			// due at 08:10, three minutes in: it waits, and banda is still checking
			await until(() => holding(harness, "prices"));
			expect(await waits()).toEqual({ provider: "Faux" });
			s.clock.now = START + 12 * MINUTE;
			await s.breaks(harness, FAUX);
			expect(await waits()).toEqual({ provider: "Faux" });
			// failing without a break for a quarter of an hour: the sign-in is called expired, and the row says so
			s.clock.now = START + 22 * MINUTE;
			await s.breaks(harness, FAUX);
			await until(() => holding(harness, "prices"));
			expect(await waits()).toEqual({
				provider: "Faux",
				expired: true,
				outage: { provider: FAUX, since: START + 7 * MINUTE },
			});
		} finally {
			await harness.close(context);
		}
	}, 30_000);

	it("signed in again while its check still renews: the row stops saying it waits, and a reconcile runs it once, late", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await s.breaks(harness, FAUX);
			// another provider fails all along, which is nothing of this routine's
			await s.breaks(harness, WORK);
			s.clock.now += 20 * MINUTE;
			await until(() => holding(harness, "prices"));
			await idle(harness);
			// its check comes due and its renewal takes its time
			const renewed = hold(s.renewal);
			const check = (await harness.snapshot(SignInTrouble, context))?.providers[FAUX]?.check as number;
			s.clock.now += 12 * MINUTE;
			await until(async () => (await harness.getTask(check as TaskId, context))?.state.status === "running");
			// the owner signs in meanwhile: the provider fails no more, and the task still waits on the check that renews
			await s.signsIn(harness, FAUX);
			const task = (await record(harness, "prices"))?.task;
			expect((await harness.getTask(task as TaskId, context))?.state.status).toBe("waiting");
			const [view] = await routineViews(harness, noBox, s.clock.now, context, { name: () => "Faux" });
			expect(view?.waits).toBeUndefined();
			// any reconcile makes it again, since what it waits on holds it no more: it runs at once, saying it is late
			await s.core.reconcile(harness);
			await until(async () => (await wakes(harness, "prices")).length > 0);
			const [wake] = await wakes(harness, "prices");
			expect(wake?.due).toBe(START + 10 * MINUTE);
			expect(wake?.text).toMatch(/runs late, at 2026-11-02 08:32 \S+, once for all 3 due times since then/);
			renewed();
			await idle(harness);
			expect(await wakes(harness, "prices")).toHaveLength(1);
		} finally {
			letGo(s.renewal);
			await harness.close(context);
		}
	}, 30_000);

	it("a start while its check renews ends that check too, and it waits on the one the start made", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await s.breaks(harness, FAUX);
			s.clock.now += 20 * MINUTE;
			await until(() => holding(harness, "prices"));
			await idle(harness);
			const check = async () => (await harness.snapshot(SignInTrouble, context))?.providers[FAUX]?.check as number;
			const old = await check();
			// its check comes due and renews, which takes its time: a start finds it so
			const renewed = hold(s.renewal);
			s.clock.now += 12 * MINUTE;
			await until(async () => (await harness.getTask(old as TaskId, context))?.state.status === "running");
			let started = false;
			const start = s.signIns.reconcile(harness).then(() => {
				started = true;
			});
			// its commit made the new check; it ends the one renewing as it ends one asleep, so it is not over before that is
			await until(async () => (await check()) !== old);
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(started).toBe(false);
			renewed();
			await start;
			await until(async () => (await harness.getTask(old as TaskId, context))?.state.status === "terminal");
			await until(() => holding(harness, "prices"));
			expect(await wakes(harness, "prices")).toEqual([]);
		} finally {
			letGo(s.renewal);
			await harness.close(context);
		}
	}, 30_000);

	it("with its check gone while it waits, starts another and runs once the sign-in works, with no clock moving", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await s.breaks(harness, FAUX);
			s.clock.now += 10 * MINUTE;
			await until(() => holding(harness, "prices"));
			const waits = async () =>
				(await routineViews(harness, noBox, s.clock.now, context, { name: () => "Faux" }))[0]?.waits;
			expect(await waits()).toEqual({ provider: "Faux" });
			// a crash loop ends the check, the trouble standing; the provider works again meanwhile
			const gone = (await harness.snapshot(SignInTrouble, context))?.providers[FAUX]?.check as number;
			s.refused.delete(FAUX);
			await harness.abortTask(gone as TaskId, context);
			// the routine, woken by its end, holds on a check it starts, which renews at once and frees it
			await until(async () => (await wakes(harness, "prices")).length > 0);
			await idle(harness);
			expect((await wakes(harness, "prices")).map((wake) => wake.due)).toEqual([START + 10 * MINUTE]);
			expect((await harness.snapshot(SignInTrouble, context))?.providers[FAUX]).toBeUndefined();
			expect(await waits()).toBeUndefined();
		} finally {
			await harness.close(context);
		}
	}, 30_000);

	it("signed in again while the daemon was stopped, runs once at the start, with no clock moving", async () => {
		const home = await tempHome();
		const s = setup(home);
		let harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await s.breaks(harness, FAUX);
			// past its checks at 1, 5, 15 and 30 minutes: its check sleeps an hour
			s.clock.now += 60 * MINUTE;
			await until(() => holding(harness, "prices"));
			await idle(harness);
		} finally {
			await harness.close(context);
		}
		// the owner signs in with the CLI while it is stopped, which tells no store
		s.refused.delete(FAUX);
		s.clock.now += 5 * MINUTE;
		harness = await s.open();
		try {
			await until(async () => (await wakes(harness, "prices")).length > 0);
			await idle(harness);
			const ran = await wakes(harness, "prices");
			expect(ran).toHaveLength(1);
			// late, for the due times from 08:10 to 09:00
			expect(ran[0]?.text).toMatch(/runs late, .* once for all 6 due times since then/);
			expect((await harness.snapshot(SignInTrouble, context))?.providers[FAUX]).toBeUndefined();
		} finally {
			await harness.close(context);
		}
	}, 30_000);

	it("late for an agent that is not active, skips once for all the due times it missed, not once for each", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await harness.commit(async (tx) => {
				const prices = (await tx.doc(Routines)).routines.prices;
				if (prices !== undefined) prices.agent = "gone";
			}, context);
			// the computer slept through twelve due times
			s.clock.now += 120 * MINUTE;
			await until(async () => (await record(harness, "prices"))?.fired === s.clock.now);
			await idle(harness);
			const skipped = await record(harness, "prices");
			expect(skipped?.runs?.map((run) => [run.due, run.skipped])).toEqual([[START + 10 * MINUTE, "inactive"]]);
			expect(skipped?.fired).toBe(s.clock.now);
		} finally {
			await harness.close(context);
		}
	}, 30_000);

	it("waits only for its own provider's sign-in: each provider's trouble is its own", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			// another provider failing holds nothing of an agent that does not think with it
			await s.breaks(harness, WORK);
			s.clock.now += 10 * MINUTE;
			await until(async () => (await wakes(harness, "prices")).length === 1);
			await idle(harness);
			// its own fails too; the other one working again frees nothing
			await s.breaks(harness, FAUX);
			s.clock.now += 10 * MINUTE;
			await until(() => holding(harness, "prices"));
			await s.signsIn(harness, WORK);
			await idle(harness);
			expect(await holding(harness, "prices")).toBe(true);
			expect(await wakes(harness, "prices")).toHaveLength(1);
			await s.signsIn(harness, FAUX);
			await until(async () => (await wakes(harness, "prices")).length === 2);
			await idle(harness);
			expect(await wakes(harness, "prices")).toHaveLength(2);
		} finally {
			await harness.close(context);
		}
	}, 30_000);

	it("fires with the new provider once the choice of models moves its agent off the one that fails", async () => {
		const s = setup(await tempHome());
		const harness = await s.open();
		try {
			await s.allow(harness, "prices", EVERY_10M);
			await s.breaks(harness, FAUX);
			s.clock.now += 10 * MINUTE;
			await until(() => holding(harness, "prices"));
			s.clock.now += 50 * MINUTE;
			// the owner thinks with the work account now: its tiers on the same model; the daemon reconciles on the change
			await harness.commit(async (tx) => {
				for (const tier of TIERS)
					await setModels(tx, { override: { provider: WORK, tier, modelId: FAUX_MODEL.modelId } });
				await setModels(tx, { provider: WORK });
			}, context);
			await s.core.reconcile(harness);
			await until(async () => (await wakes(harness, "prices")).length === 1);
			await idle(harness);
			const [wake] = await wakes(harness, "prices");
			const model = (await harness.snapshot(AgentDoc, wake?.run as ConversationId, context))?.model;
			expect(model?.provider).toBe(WORK);
			expect(await wakes(harness, "prices")).toHaveLength(1);
			// late by its due time, whatever task fires it: the one made again says so as the one that waited would
			expect(wake?.text).toMatch(/runs late, at 2026-11-02 09:00 \S+, once for all 6 due times since then/);
			// and the provider it moved to failing holds it again, on that one
			await s.breaks(harness, WORK);
			s.clock.now += 10 * MINUTE;
			await until(() => holding(harness, "prices", WORK));
			// moved back to one that fails too, it waits on that one's check, not on the check of the one it left
			await s.breaks(harness, FAUX);
			await harness.commit(async (tx) => {
				for (const tier of TIERS)
					await setModels(tx, { override: { provider: FAUX, tier, modelId: FAUX_MODEL.modelId } });
				await setModels(tx, { provider: FAUX });
			}, context);
			await s.core.reconcile(harness);
			await until(() => holding(harness, "prices", FAUX));
			await s.signsIn(harness, WORK);
			await idle(harness);
			expect(await holding(harness, "prices", FAUX)).toBe(true);
			expect(await wakes(harness, "prices")).toHaveLength(1);
		} finally {
			await harness.close(context);
		}
	}, 30_000);
});

describe("a watch whose agent's chat cannot renew its sign-in", () => {
	/** Its chat's provider fails, with no check alive, or works again. */
	const trouble = async (harness: Harness, failing: boolean) =>
		harness.commit(async (tx) => {
			const doc = await tx.doc(SignInTrouble);
			if (failing) doc.providers[FAUX] = { since: NOW, last: NOW, expires: 0, check: 0 };
			else delete doc.providers[FAUX];
		}, context);

	it("goes on looking, wakes nobody while it fails, and wakes once with all it saw once it works", async () => {
		const held: (number | undefined)[] = [];
		const summary = await watchScenario(await tempHome(), new Faults(), {
			tasks: false,
			clicks: [undefined, undefined, undefined, undefined],
			// an hour a step: the settling time is long past at every look
			at: (step) => NOW + step * 60 * MINUTE,
			// steps count from 1: its baseline, then ana's review and lint's failure, which stay
			world: (step) => world(step <= 1 ? 0 : 1),
			act: async (step, { harness, core }) => {
				if (step === 1) await trouble(harness, true);
				if (step === 4) await trouble(harness, false);
				await core.lookWatch(harness, "banda-142");
				held.push((await harness.snapshot(Watches, context))?.watches["banda-142"]?.burst);
			},
		});
		// it looked at every step, held from the first change on, and woke once, with what each look saw
		expect(held).toEqual([undefined, NOW + 2 * 60 * MINUTE, NOW + 2 * 60 * MINUTE, undefined]);
		expect(summary.wakes).toHaveLength(1);
		expect([...(summary.wakes[0]?.changes ?? [])].sort()).toEqual(["ana approved", "checks finished", "lint failed"]);
		expect(summary.wakes[0]?.at).toBe(NOW + 4 * 60 * MINUTE);
	}, 60_000);

	it("its row says it waits only when its own agent's provider fails, not another's", async () => {
		const rows: (object | undefined)[] = [];
		await watchScenario(await tempHome(), new Faults(), {
			tasks: false,
			clicks: [undefined],
			at: (step) => NOW + step * 60 * MINUTE,
			world: () => world(0),
			act: async (_, { harness }) => {
				const row = async () => {
					const views = await watchViews(harness, noBox, context, { chat: async () => FAUX, name: () => "Faux" });
					return views.find((view) => view.id === "banda-142")?.waits;
				};
				await harness.commit(async (tx) => {
					(await tx.doc(SignInTrouble)).providers[WORK] = { since: NOW, last: NOW, expires: 0, check: 0 };
				}, context);
				rows.push(await row());
				await trouble(harness, true);
				rows.push(await row());
			},
		});
		expect(rows).toEqual([undefined, { provider: "Faux" }]);
	}, 60_000);

	it("an object that ends while it waits: it goes on looking, then wakes once with the ending, and ends", async () => {
		const held: (number | undefined)[] = [];
		const done: (string | undefined)[] = [];
		const summary = await watchScenario(await tempHome(), new Faults(), {
			tasks: false,
			clicks: [undefined, undefined, undefined, undefined],
			at: (step) => NOW + step * 60 * MINUTE,
			// its baseline, then ana's review and lint's failure, then the merge, which ends what it follows
			world: (step) => world(step <= 1 ? 0 : step),
			act: async (step, { harness, core }) => {
				if (step === 1) await trouble(harness, true);
				if (step === 4) await trouble(harness, false);
				await core.lookWatch(harness, "banda-142");
				const record = (await harness.snapshot(Watches, context))?.watches["banda-142"];
				held.push(record?.burst);
				done.push(record?.done?.why);
			},
		});
		// held through the merge, the watch still on; then one wake, which says it merged and ends the watch
		expect(held).toEqual([undefined, NOW + 2 * 60 * MINUTE, NOW + 2 * 60 * MINUTE, undefined]);
		expect(done).toEqual([undefined, undefined, undefined, "merged"]);
		expect(summary.wakes).toHaveLength(1);
		expect(summary.wakes[0]?.ended).toBe("merged");
		expect(summary.wakes[0]?.changes).toContain("merged");
	}, 60_000);

	it("with its provider's check gone, the hold starts one, and the look after it works wakes", async () => {
		// the provider works again; only a check can say so
		const signIns = defineSignInTrouble({ renew: async () => true });
		const summary = await watchScenario(await tempHome(), new Faults(), {
			tasks: false,
			signIns,
			clicks: [undefined, undefined, undefined],
			at: (step) => NOW + step * 60 * MINUTE,
			world: (step) => world(step <= 1 ? 0 : 1),
			act: async (step, { harness, core }) => {
				// failing since the baseline, its check gone (a crash loop ended it)
				if (step === 1) await trouble(harness, true);
				// the hold before kept a check alive, which renewed and cleared it
				if (step === 3)
					await until(async () => (await harness.snapshot(SignInTrouble, context))?.providers[FAUX] === undefined);
				await core.lookWatch(harness, "banda-142");
			},
		});
		expect(summary.wakes).toHaveLength(1);
		expect(summary.wakes[0]?.at).toBe(NOW + 3 * 60 * MINUTE);
	}, 60_000);
});
