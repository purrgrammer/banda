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
import { Faults } from "./fault/faults.ts";
import { NOW, watchScenario, world } from "./fault/watch-scenario.ts";
import { blobStore, FAUX_MODEL, FakeGateway, tempHome, until } from "./helpers.ts";

const MINUTE = 60_000;
const START = new Date(2026, 10, 2, 8, 0).getTime();
/** The lead thinks with the configured model's provider; `WORK` is a second account, which a choice of models moves it to. */
const FAUX = FAUX_MODEL.provider;
const WORK = `${FAUX}@work`;
const EVERY_10M = "---\ndescription: Prices\nevery: 10m\n---\nLook at the prices.";

/** Both providers' faux models, answering every request in words. */
function models() {
	const all = createModels();
	for (const provider of [FAUX, WORK]) {
		const faux = fauxProvider({ provider, models: [{ id: FAUX_MODEL.modelId }] });
		all.setProvider(faux.provider);
		faux.setResponses(Array.from({ length: 200 }, () => ((_: ModelContext) => fauxAssistantMessage("ok")) as never));
	}
	return all;
}

function setup(home: string) {
	const gateway = new FakeGateway();
	const clock = { now: START };
	const refused = new Set<string>();
	const setTimer: SetTimer = (callback, delay, { background }) => {
		const timer = setTimeout(callback, Math.max(0, Math.min(delay, 5)));
		if (background) timer.unref();
		return () => clearTimeout(timer);
	};
	// the check renews as the daemon's does: refused while the test says so
	const signIns = defineSignInTrouble({ renew: async (provider) => !refused.has(provider) });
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
			models: models(),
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
	return { core, signIns, open, allow, clock, refused, breaks, signsIn };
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

/** Whether routine `name`'s task holds a due time for a sign-in: waiting on the check of the provider it names. */
const holding = async (harness: Harness, name: string, provider: string = FAUX) => {
	const task = (await record(harness, name))?.task;
	const state = task === undefined ? undefined : (await harness.getTask(task as TaskId, context))?.state;
	const check = (await harness.snapshot(SignInTrouble, context))?.providers[provider]?.check;
	return (
		state?.status === "waiting" &&
		(state.checkpoint as { phase: string; provider?: string }).phase === "held" &&
		(state.checkpoint as { provider?: string }).provider === provider &&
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
			expect(view?.waits).toBe("Faux");
			// the renewal works at its next check: one run, for the first due time it waited for, covering them all
			s.refused.delete(FAUX);
			s.clock.now += 60 * MINUTE;
			await until(async () => (await wakes(harness, "prices")).length > 0);
			await idle(harness);
			expect((await wakes(harness, "prices")).map((wake) => wake.due)).toEqual([START + 10 * MINUTE]);
			// its wake says it runs late, why, and for how many due times: every ten minutes from 08:10 to 10:00
			const [late] = await wakes(harness, "prices");
			expect(late?.text).toContain("08:10");
			expect(late?.text).toContain("waited for the owner's sign-in with its model's provider to work again");
			expect(late?.text).toMatch(/runs late, at 2026-11-02 10:00 \S+, once for all 12 due times since then: Prices\./);
			expect((await harness.snapshot(SignInTrouble, context))?.providers[FAUX]).toBeUndefined();
			const ran = await record(harness, "prices");
			expect(ran?.runs).toHaveLength(1);
			expect(ran?.fired).toBe(s.clock.now);
			expect(await chatEntries(harness)).not.toContain(TROUBLE);
			const [after] = await routineViews(harness, noBox, s.clock.now, context, { name: () => "Faux" });
			expect(after?.waits).toBeUndefined();
			// and then on its schedule again
			s.clock.now += 10 * MINUTE;
			await until(async () => (await wakes(harness, "prices")).length === 2);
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
			expect(await waits()).toBe("Faux");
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
			// late, for the due times from 08:10 to 09:00, and saying why
			expect(ran[0]?.text).toMatch(/waited for the owner's sign-in .* once for all 6 due times since then/);
			expect((await harness.snapshot(SignInTrouble, context))?.providers[FAUX]).toBeUndefined();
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
			// and the provider it moved to failing holds it again, on that one
			await s.breaks(harness, WORK);
			s.clock.now += 10 * MINUTE;
			await until(() => holding(harness, "prices", WORK));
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
