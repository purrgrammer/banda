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
 * The store holds the fact: since when its renewal fails, when it last did, and when the credential that failed
 * expires. Expired is derived from an unbroken run of failures: one that comes after its next check was due (the lid
 * was shut, the daemon stopped, nobody checked in between) is no evidence the failure went on, and starts the run again
 * from itself, until an expiry is confirmed: from then on only evidence undoes it. A credential stored or kept for it (a renewal that worked, the owner signing in again), one read that
 * is newer than the one that failed (renewed in another process), its check passing, or signing out clears it, and
 * ends its check.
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

/**
 * What the store saw of a provider's sign-in: `broken`, its OAuth refresh threw (`refreshFailed` in ./provider-credentials.ts), on the credential
 * that expires at `expires`; else a credential was stored, kept or removed in a change (no `expires`), or a read holds a
 * sign-in that expires at `expires`, which is news only when it is newer than the one whose renewal failed (renewed
 * in another process, a fork, the CLI). Never a token.
 */
export type SignInSaid =
	| { readonly broken: true; readonly expires: number }
	| { readonly broken: false; readonly expires?: number };

/** How long a renewal keeps failing before the owner is told its sign-in expired: a blip heals well within it. */
export const CONFIRMED_MS = 15 * 60_000;
/** When its check tries again, from when its renewal first failed; past the last, hourly. */
const CHECKS_MS = [1, 5, 15, 30, 60].map((minutes) => minutes * 60_000);
const HOUR = 60 * 60_000;
/**
 * How late a check's failure may come and still go on from the one before: its renewal's own time (pi-ai bounds a
 * refresh at 15 s, the credential store waits a minute at most for another process's).
 */
const LATE_MS = 2 * 60_000;

/**
 * A provider whose renewal fails: since when it has failed without a break, when it last did, and when the credential
 * that failed expires (never a token); `check` is the task that tries again.
 */
export type SignInFailing = { since: number; last: number; expires: number; check: number };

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

/**
 * Whether a failure at `now` goes on from `failing`: it came before its next check was due (and the time a renewal
 * takes). A later one follows a time nobody checked, which says nothing about whether it failed meanwhile.
 */
export const goesOn = (failing: Pick<SignInFailing, "since" | "last">, now: number): boolean =>
	now <= nextCheck(failing.since, failing.last) + LATE_MS;

/** Since when `provider`'s sign-in expired, once its renewal has failed for `CONFIRMED_MS` without a break; else undefined. */
export const expiredSince = (failing: Pick<SignInFailing, "since" | "last"> | undefined): number | undefined =>
	failing !== undefined && failing.last - failing.since >= CONFIRMED_MS ? failing.since : undefined;

/**
 * Whether unattended work that thinks with `provider` waits (a routine's due run, a watch's wake): its renewal fails, so
 * the run would only fail too. What waits is derived from this alone, never a state of its own: the owner's Run now and
 * Check now are tried anyway, and their renewal working clears it. Reads only.
 */
export async function failingFor(tx: Tx, provider: string | undefined): Promise<SignInFailing | undefined> {
	return provider === undefined ? undefined : (await tx.doc(SignInTrouble)).providers[provider];
}

export type SignInTroubleOptions = {
	/**
	 * Renew `provider`'s sign-in if it needs it, as a model request would, asking no model: whether that worked. One with
	 * no credential left has nothing to renew, which works.
	 */
	readonly renew: (provider: string) => Promise<boolean>;
	readonly fault?: (point: SignInPoint) => void;
};

type CheckState = { phase: "wait" } | { phase: "check" };

const CHECK_TASK = "banda.sign-in-check";
/** The states of a task not yet ended. */
const ALIVE = ["pending", "running", "waiting", "sleeping", "completing"] as const;

export function defineSignInTrouble(options: SignInTroubleOptions) {
	/**
	 * One provider's check, while its renewal fails: it sleeps until its next try, renews, and ends once that worked or
	 * the provider is no longer failing (cleared elsewhere, or another check took its place). A kill between its renewal
	 * and its commit renews again, which pi-ai does once per need.
	 */
	const SignInCheck = defineTask<{ provider: string }, CheckState, { readonly ended: string }>({
		name: CHECK_TASK,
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

	/** Whether `said` puts `failing` right: a credential stored or removed, or one held that is newer than the one that failed. */
	const clears = (failing: SignInFailing | undefined, said: SignInSaid): failing is SignInFailing =>
		failing !== undefined && !said.broken && (said.expires === undefined || said.expires > failing.expires);

	/**
	 * What the credential store says of `provider`'s sign-in (`SignInSaid`), kept: broken, its renewal failed (the first
	 * failure starts its check, and so does one whose check is gone; one after a time nobody checked starts the run of
	 * failures again); else, when it puts it right, it is no longer failing. A check asleep is ended; one renewing ends
	 * itself, finding nothing to check.
	 */
	async function told(
		harness: Harness,
		provider: string,
		said: SignInSaid,
		now: number,
		ctx: Context = context,
	): Promise<void> {
		// most renewals and reads say nothing new: no commit for them
		if (!said.broken && !clears((await harness.snapshot(SignInTrouble, ctx))?.providers[provider], said)) return;
		const asleep = await harness.commit(async (tx) => {
			// reads first: a transaction reads tables only until its first write
			const doc = await tx.doc(SignInTrouble);
			const failing = doc.providers[provider];
			const check = failing === undefined ? undefined : await tx.task(failing.check as TaskId);
			if (!said.broken) {
				if (!clears(failing, said)) return undefined;
				delete doc.providers[provider];
				return check?.state.status === "sleeping" ? failing.check : undefined;
			}
			if (failing === undefined) {
				doc.providers[provider] = {
					since: now,
					last: now,
					expires: said.expires,
					check: await startCheck(tx, doc, provider),
				};
				return undefined;
			}
			// a run broken by a time nobody checked starts again; an expiry already confirmed is undone only by evidence
			if (!goesOn(failing, now) && expiredSince(failing) === undefined) failing.since = now;
			failing.last = Math.max(failing.last, now);
			failing.expires = said.expires;
			if (check === undefined || check.state.status === "terminal") await recheck(tx, doc, provider);
			return undefined;
		}, ctx);
		if (asleep !== undefined) await harness.abortTask(asleep as TaskId, ctx);
	}

	/**
	 * The rule every wait for a sign-in rests on: while anything is held for a failing provider, a check for it is alive
	 * and due by a schedule this daemon set. Held work never wakes itself, so only a check ending can free it, and this is
	 * where that is kept: every hold goes through `held`, which starts a check when none is alive (a crash loop ended
	 * it), and a start goes through `reconcile`, which starts a check due at once in place of every one a stopped daemon
	 * left asleep (the owner may have signed in meanwhile). Both are `recheck`.
	 */
	async function recheck(
		tx: Tx,
		doc: { providers: { [provider: string]: SignInFailing }; chat?: number },
		provider: string,
	) {
		const failing = doc.providers[provider];
		if (failing !== undefined) failing.check = await startCheck(tx, doc, provider);
	}

	/**
	 * In `tx`, after its reads, as work is held for `provider`: the check it waits on, alive, started if none was (the rule
	 * above); undefined while `provider` does not fail.
	 */
	async function held(tx: Tx, provider: string): Promise<number | undefined> {
		const doc = await tx.doc(SignInTrouble);
		const failing = doc.providers[provider];
		if (failing === undefined) return undefined;
		if (!(await live(tx, failing.check))) await recheck(tx, doc, provider);
		return failing.check;
	}

	/**
	 * At a start, before anything resumes: every provider still failing is checked at once, on a check started now (the
	 * rule above), and every check alive before it is ended, so what waited on one wakes and waits on the new one. A
	 * kill before the ends leaves them to the next start.
	 */
	async function reconcile(harness: Harness, ctx: Context = context): Promise<void> {
		const before = await harness.commit(async (tx) => {
			// reads first: a transaction reads tables only until its first write
			const doc = await tx.doc(SignInTrouble);
			const before: number[] = [];
			if (doc.chat !== undefined)
				for (const status of ALIVE) {
					let cursor: Parameters<Tx["scanTasks"]>[2];
					do {
						const query = { kind: CHECK_TASK, status, conversationId: doc.chat as ConversationId };
						const page = await tx.scanTasks(query, 100, cursor);
						before.push(...page.items.map((task) => Number(task.id)));
						cursor = page.next;
					} while (cursor !== undefined);
				}
			for (const provider of Object.keys(doc.providers)) await recheck(tx, doc, provider);
			return before;
		}, ctx);
		for (const check of before) await harness.abortTask(check as TaskId, ctx);
	}

	return { SignInCheck, told, held, reconcile };
}

const ended = (why: string) => ({
	status: "terminal" as const,
	outcome: { status: "completed" as const, result: { ended: why } },
});
