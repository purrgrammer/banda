/**
 * Unattended work that waits for a provider's sign-in (DESIGN.md "The app"): a routine's due run and a watch's wake
 * wait while the provider their agent thinks with fails to renew (`failingFor` in ./sign-in-trouble.ts), and go on once
 * it works. Nothing here holds a state of its own: what waits is derived from the store. Kept apart from the
 * credential store, so the web, which reads routines and watches, reads none of it.
 */
import type { NextTaskState, TaskId, Tx } from "@earendil-works/pi-durable";
import type { SignInWait } from "../server/api.ts";
import { expiredSince, type SignInFailing as Failing } from "./sign-in-trouble.ts";

const HOUR = 60 * 60_000;

/** A provider whose sign-in fails to renew, and the task that checks it until it works. */
export type SignInFailing = { readonly provider: string; readonly check: number };

/** The live check a hold for `provider` waits on, started if none is (`held` in ./sign-in-trouble.ts). In `tx`, after its reads. */
export type SignInHeld = (tx: Tx, provider: string) => Promise<number | undefined>;

/**
 * A task's wait for `failing` to end, going on at `checkpoint`: on its check, which ends once a renewal works or
 * anything clears it (a sign-in, a renewal elsewhere, a sign-out), so the wait ends with it, with no clock. `held` keeps
 * that check alive; only a core given none (a test's, with no checks) looks again hourly. In `tx`, after its reads.
 */
export async function waitOut<S, R>(
	tx: Tx,
	failing: SignInFailing,
	checkpoint: S,
	now: number,
	held: SignInHeld | undefined,
): Promise<NextTaskState<S, R>> {
	const alive = await held?.(tx, failing.provider);
	if (alive !== undefined) return { status: "waiting", on: [alive as TaskId], policy: "any", checkpoint };
	const check = await tx.task(failing.check as TaskId);
	return check !== undefined && check.state.status !== "terminal"
		? { status: "waiting", on: [check.id], policy: "any", checkpoint }
		: { status: "sleeping", until: now + HOUR, checkpoint };
}

/**
 * What waits for `provider`, whose renewal is `failing`, as the lists say it (`SignInWait` in ../server/api.ts): its
 * name, and whether its sign-in is called expired.
 */
export const signInWait = (
	provider: string,
	failing: Pick<Failing, "since" | "last">,
	name: (provider: string) => string = (id) => id,
): SignInWait => {
	const since = expiredSince(failing);
	return {
		provider: name(provider),
		...(since === undefined ? {} : { expired: true as const, outage: { provider, since } }),
	};
};

/** What the lists read to say what waits for a sign-in, from the store. */
export type SignInWaits = {
	/** The provider agent `agent`'s chat thinks with, the chat its watches wake; undefined before it has one. */
	readonly chat: (agent: string) => Promise<string | undefined>;
	/** The name the owner knows `provider` by: "Anthropic". */
	readonly name: (provider: string) => string;
};
