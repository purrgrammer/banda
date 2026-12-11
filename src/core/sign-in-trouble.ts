/**
 * A provider whose sign-in stopped renewing (DESIGN.md "The app": "Mara can't answer: your Anthropic sign-in expired ·
 * Sign in again"). It is the provider's health, what the daemon sees, never anyone's pause.
 *
 * Told structurally, by where it failed: the credential store says a refresh of a stored OAuth credential threw
 * (`FileCredentialStore`'s `signIn`), and that is the only way a provider gets here; a model request that failed says
 * nothing. A rejected API key fails at the request and is not this. A network blip and a revoked grant fail at the same
 * boundary and are told apart by time alone: the provider is checked again (`SignInCheck`: a renewal through pi-ai,
 * which asks no model), and the sign-in is only called expired once it has kept failing for `CONFIRMED_MS`.
 *
 * The store holds the fact: since when its renewal fails and when it last did. A credential stored or kept for it (a
 * renewal that worked, here or in another process, or the owner signing in again), its check passing, or signing out
 * clears it, and ends its check.
 */
import type { Context } from "@earendil-works/chord/context";
import {
	type ConversationId,
	defineDoc,
	defineTask,
	type Harness,
	type TaskId,
	type Tx,
} from "@earendil-works/pi-durable";
import { context } from "./store.ts";

/** How long a renewal keeps failing before the owner is told its sign-in expired: a blip heals well within it. */
export const CONFIRMED_MS = 15 * 60_000;
/** When its check tries again, from when its renewal first failed; past the last, hourly. */
const CHECKS_MS = [1, 5, 15, 30, 60].map((minutes) => minutes * 60_000);
const HOUR = 60 * 60_000;

/** A provider whose renewal fails: since when, and when it last did; `check` is the task that tries again. */
export type SignInFailing = { since: number; last: number; check: number };

/** Where a kill falls in a check: its renewal tried, before the commit that keeps what it found. */
export type SignInPoint = "signin:check";

export const SignInTrouble = defineDoc<{
	providers: { [provider: string]: SignInFailing };
	/** The conversation the checks live in, routed nowhere. */
	chat?: number;
}>({
	kind: "banda.sign-in-trouble",
	version: 1,
	scope: "session",
	initial: () => ({ providers: {} }),
	checkpointWhen: () => true,
});

/** When to check a renewal failing `since` again, after a check at `now`. */
export function nextCheck(since: number, now: number): number {
	for (const step of CHECKS_MS) if (since + step > now) return since + step;
	return now + HOUR;
}

/** Since when `provider`'s sign-in expired, once its renewal has failed for `CONFIRMED_MS`; else undefined. */
export const expiredSince = (failing: Pick<SignInFailing, "since" | "last"> | undefined): number | undefined =>
	failing !== undefined && failing.last - failing.since >= CONFIRMED_MS ? failing.since : undefined;

export type SignInTroubleOptions = {
	/**
	 * Renew `provider`'s sign-in if it needs it, as a model request would, asking no model: whether that worked. One with
	 * no credential left has nothing to renew, which works.
	 */
	readonly renew: (provider: string) => Promise<boolean>;
	readonly fault?: (point: SignInPoint) => void;
};

type CheckState = { phase: "wait" } | { phase: "check" };

export function defineSignInTrouble(options: SignInTroubleOptions) {
	/**
	 * One provider's check, while its renewal fails: it sleeps until its next try, renews, and ends once that worked or
	 * the provider is no longer failing (cleared elsewhere, or another check took its place). A kill between its renewal
	 * and its commit renews again, which pi-ai does once per need.
	 */
	const SignInCheck = defineTask<{ provider: string }, CheckState, { readonly ended: string }>({
		name: "banda.sign-in-check",
		version: 1,
		initial: () => ({ phase: "wait" }),
		phases: {
			wait: (task, runtime, ctx) =>
				runtime.commit(async (tx) => {
					const failing = (await tx.doc(SignInTrouble)).providers[task.input.provider];
					if (failing?.check !== Number(task.id)) return ended("cleared");
					// its first try, from when the failure began: one already due (a start after a restart) runs at once
					return {
						status: "sleeping",
						until: nextCheck(failing.since, failing.since),
						checkpoint: { phase: "check" },
					};
				}, ctx),
			check: async (task, runtime, ctx) => {
				const { provider } = task.input;
				const works = await options.renew(provider).catch(() => false);
				options.fault?.("signin:check");
				await runtime.commit(async (tx) => {
					const doc = await tx.doc(SignInTrouble);
					const failing = doc.providers[provider];
					if (failing?.check !== Number(task.id)) return ended("cleared");
					if (works) {
						delete doc.providers[provider];
						return ended("works");
					}
					return {
						status: "sleeping",
						until: nextCheck(failing.since, runtime.now()),
						checkpoint: { phase: "check" },
					};
				}, ctx);
			},
		},
		abort: (_task, runtime, ctx) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted", reason: "aborted" } }), ctx),
	});

	/** Whether `check` still runs. Reads only. */
	const live = async (tx: Tx, check: number | undefined) => {
		const task = check === undefined ? undefined : await tx.task(check as TaskId);
		return task !== undefined && task.state.status !== "terminal";
	};

	/** In `tx`, after its reads: a check for `provider`, which the caller keeps on its failure. */
	async function startCheck(tx: Tx, doc: { chat?: number }, provider: string): Promise<number> {
		doc.chat ??= Number((await tx.createConversation({ ownership: { kind: "ownerless" } })).id);
		return Number(
			await tx.createTask(
				SignInCheck,
				{ provider },
				{ ownership: { kind: "conversation" }, background: true, conversationId: doc.chat as ConversationId },
			),
		);
	}

	/**
	 * What the credential store says of `provider`'s sign-in, kept: `broken`, its renewal failed (the first failure
	 * starts its check, and so does one whose check is gone); else a credential was stored, kept or removed for it, and
	 * it is no longer failing. A check asleep is ended; one renewing ends itself, finding nothing to check.
	 */
	async function told(
		harness: Harness,
		provider: string,
		broken: boolean,
		now: number,
		ctx: Context = context,
	): Promise<void> {
		// most renewals work and nothing was failing: no commit for them
		if (!broken && (await harness.snapshot(SignInTrouble, ctx))?.providers[provider] === undefined) return;
		const asleep = await harness.commit(async (tx) => {
			// reads first: a transaction reads tables only until its first write
			const doc = await tx.doc(SignInTrouble);
			const failing = doc.providers[provider];
			const check = failing === undefined ? undefined : await tx.task(failing.check as TaskId);
			if (!broken) {
				if (failing === undefined) return undefined;
				delete doc.providers[provider];
				return check?.state.status === "sleeping" ? failing.check : undefined;
			}
			if (failing === undefined) {
				doc.providers[provider] = { since: now, last: now, check: await startCheck(tx, doc, provider) };
				return undefined;
			}
			failing.last = Math.max(failing.last, now);
			if (check === undefined || check.state.status === "terminal") failing.check = await startCheck(tx, doc, provider);
			return undefined;
		}, ctx);
		if (asleep !== undefined) await harness.abortTask(asleep as TaskId, ctx);
	}

	/** At a start: a check for each provider still failing whose check is gone (a crash loop ends a task for good). */
	async function reconcile(harness: Harness, ctx: Context = context): Promise<void> {
		await harness.commit(async (tx) => {
			const doc = await tx.doc(SignInTrouble);
			const gone: string[] = [];
			for (const [provider, failing] of Object.entries(doc.providers))
				if (!(await live(tx, failing.check))) gone.push(provider);
			for (const provider of gone) {
				const failing = doc.providers[provider];
				if (failing !== undefined) failing.check = await startCheck(tx, doc, provider);
			}
		}, ctx);
	}

	return { SignInCheck, told, reconcile };
}

const ended = (why: string) => ({
	status: "terminal" as const,
	outcome: { status: "completed" as const, result: { ended: why } },
});
