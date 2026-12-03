/**
 * The connect dialog's step, from the card's state and the dialog's own: an account its server did not name is named
 * before the dialog moves on, wherever the sign-in started; a sign-in for the band asks which agents may use it; and
 * until the daemon finishes a sign-in, what the agent had before is never shown as its outcome.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { defaultAvatarFace } from "../../../src/core/avatar-face.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import type { ConnectState } from "../chat/Connect.tsx";
import { asksName, connectStep, type Phase } from "./connect.ts";

const login = fc.constantFrom("@ana", "github.example");
const state: fc.Arbitrary<ConnectState> = fc.oneof(
	fc.record({ kind: fc.constant("connect" as const), why: fc.constant("to read your PRs") }),
	fc.record({ kind: fc.constant("code" as const), url: fc.constant("https://example.test/device") }),
	fc.record({ kind: fc.constant("done" as const), login }),
	fc.record({ kind: fc.constant("already" as const), login }),
	fc.record({ kind: fc.constant("failed" as const), why: fc.constant("refused") }),
	fc.record({ kind: fc.constant("known" as const), logins: fc.array(login, { maxLength: 2 }) }),
	fc.record({ kind: fc.constant("share" as const), login }),
);
const phase: fc.Arbitrary<Phase> = fc.oneof(
	fc.constant({ kind: "idle" as const }),
	fc.constant({ kind: "started" as const }),
	fc.constant({ kind: "failed" as const, why: "refused" }),
);
const band = [
	{ id: "sancho", name: "Sancho", face: defaultAvatarFace() },
	{ id: "curro", name: "Curro", face: defaultAvatarFace() },
];
const input = fc.record({
	naming: fc.boolean(),
	account: fc.option(fc.record({ label: login, agents: fc.subarray(["sancho", "curro"]) }), { nil: undefined }),
	nameProblem: fc.option(fc.constant("Too long"), { nil: undefined }),
	agent: fc.option(fc.constant({ id: "sancho" }), { nil: undefined }),
	login: fc.option(login, { nil: undefined }),
	band: fc.constant(band),
	choosing: fc.boolean(),
	busy: fc.boolean(),
	state,
	phase,
	finishedNow: fc.boolean(),
});

describe("the connect dialog's step", () => {
	it("asks for a name only for an account its server did not name, signed in to now, neither named nor used", () => {
		fc.assert(
			fc.property(
				state,
				fc.boolean(),
				fc.boolean(),
				fc.boolean(),
				fc.option(fc.boolean(), { nil: undefined }),
				(at, now, used, named, numbered) => {
					const signedIn = at.kind === "done" || at.kind === "already" || at.kind === "share";
					expect(asksName(at, now, used, named, numbered === undefined ? undefined : { numbered })).toBe(
						signedIn && now && !used && !named && numbered === true,
					);
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("names the account before anything else, then picks the band's agents, and never shows a stale outcome", () => {
		fc.assert(
			fc.property(input, (given) => {
				const step = connectStep(given);
				if (given.naming && given.account !== undefined) {
					expect(step).toEqual({ kind: "name", login: given.account.label, why: given.nameProblem });
					return;
				}
				if (given.agent === undefined && given.login !== undefined && given.account !== undefined) {
					expect(step.kind).toBe("agents");
					if (step.kind === "agents")
						for (const each of step.agents) expect(each.on).toBe(given.account.agents.includes(each.id));
					return;
				}
				if (given.choosing) {
					expect(step).toEqual({ kind: "permissions" });
					return;
				}
				const waiting =
					(given.busy && given.state.kind !== "known" && given.state.kind !== "share") ||
					(given.phase.kind === "started" &&
						!given.finishedNow &&
						given.state.kind !== "code" &&
						given.state.kind !== "failed");
				expect(step).toEqual(waiting ? { kind: "starting" } : given.state);
			}),
			{ numRuns: pbtRuns(300) },
		);
	});
});
