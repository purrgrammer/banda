/**
 * The Turn invariants (DESIGN.md "Flows", "Messages"), checked after every faulted run, whatever the faults were: each
 * input reaches its origin's chat exactly once, in order; every Turn ends; the agent's messages to an origin
 * arrive in the order of the inputs they answer (at least once, so a repeat is allowed, a reorder or a loss is not), and
 * every input whose run answered was answered (the owner's, answered in notes alone, once nudged; nobody else's notes
 * are answered, and no notes are ever sent); a run is nudged at most once, and only the owner's; a run that failed told its sender; a message is given up only for a
 * reason `undeliverable` admits, or because the gateway refused it; and a message given up is told to the owner on
 * their own origin, unless that notice was given up too, for a reason `undeliverable` admits. Every run that ended wrote
 * its stats once, saying it failed exactly when its Turn did, and a chat's runs count each of its requests once.
 */
import { expect } from "vitest";
import { type DevicesValue, ENDPOINT_ID, pairingState } from "../../src/core/devices.ts";
import { type Inbound, OWNER, routeKey } from "../../src/core/gateway.ts";
import { REACT, REACTION, SAY } from "../fixtures/models.ts";
import { OWNER_ORIGIN, REFUSING, type Sent, type Summary } from "./sut.ts";

export function checkTurnInvariants(
	inputs: readonly Inbound[],
	sent: readonly Sent[],
	summary: Summary,
	undeliverable: (reason: string) => boolean = () => false,
): void {
	for (const m of inputs) {
		const outcome = summary.outcomes[m.id];
		expect(outcome?.status, `the Turn of ${m.id}`).toBe("completed");
		if (outcome?.status !== "completed") continue;
		// the run's stats, written in the commit that ended its Turn: there whenever its input reached the chat
		const stats = summary.stats[m.id];
		if ("failed" in outcome.result) {
			if (!outcome.result.failed.startsWith("the input could not be admitted"))
				expect(stats?.outcome, `the stats of ${m.id}'s run, which failed`).toBe("failed");
		} else if (outcome.result.ended === "answered") {
			expect(stats, `the stats of ${m.id}'s run`).toBeDefined();
			expect(stats?.outcome, `the outcome of ${m.id}'s run, which answered`).not.toBe("failed");
		}
	}
	for (const [key, { entries, stats }] of Object.entries(summary.requests))
		expect(stats, `the requests ${key}'s runs' stats count, of ${entries} its entries record`).toBe(entries);
	for (const message of summary.messages) {
		const label = `the message ${JSON.stringify(message.text)} to ${routeKey(message.origin)}`;
		expect(message.outcome?.status, label).toBe("completed");
		if (message.outcome?.status !== "completed" || !("undelivered" in message.outcome.result)) {
			expect(message.origin.peer, `${label} went through`).not.toBe(REFUSING);
			continue;
		}
		const { undelivered: why } = message.outcome.result;
		const refused = message.origin.peer === REFUSING && why === "refused";
		expect(refused || undeliverable(why), `why ${label} was given up: ${why}`).toBe(true);
		// a notice about a notice is never sent: the owner's own origin has nowhere else to be told
		if (routeKey(message.origin) === routeKey(OWNER_ORIGIN)) continue;
		const notice = message.notice;
		expect(notice?.status, `the notice about ${label}`).toBe("completed");
		if (notice?.status !== "completed") continue;
		if ("undelivered" in notice.result) {
			expect(undeliverable(notice.result.undelivered), `why the notice about ${label} was given up`).toBe(true);
			continue;
		}
		const told = sent.filter((s) => routeKey(s.to) === routeKey(OWNER_ORIGIN)).map((s) => s.out.text);
		expect(told, `the owner told about ${label}`).toContainEqual(
			expect.stringMatching(
				new RegExp(`^Message not delivered to fake/${message.origin.peer}: ${why} \\(\\d+ attempts?\\)\\.$`),
			),
		);
	}
	const origins = new Map(inputs.map((m) => [routeKey(m.origin), m.origin]));
	for (const [key, origin] of origins) {
		const mine = inputs.filter((m) => routeKey(m.origin) === key);
		expect(summary.inbound[key], `inbound entries of ${key}`).toEqual(mine.map((m) => m.id));
		if (origin.peer === REFUSING) continue;
		const texts = sent.filter((s) => routeKey(s.to) === key).map((s) => s.out.text);
		const answers = texts.filter((text) => text.startsWith("re: ")).filter((text, i, all) => all.indexOf(text) === i);
		// a run's notes are never sent, whoever it answered
		expect(
			texts.filter((text) => text.includes("said: ")),
			`notes sent to ${key}`,
		).toEqual([]);
		// a run answering the owner that left them unanswered is nudged, once: never anyone else's, never twice
		const owners = origin.peer === OWNER;
		const steps = summary.inputs[key] ?? [];
		if (!owners) expect(steps, `nudges in ${key}`).not.toContain("nudge");
		expect(
			steps.some((step, i) => step === "nudge" && steps[i - 1] === "nudge"),
			`two nudges in a row in ${key}: ${steps.join(" ")}`,
		).toBe(false);
		// a reaction alone answers in its emoji, which says nothing of the order; a final text alone answers no one but
		// the owner, nudged
		const worded = mine.filter((m) => !m.text.startsWith(REACT));
		const expected = worded.map((m) => `re: ${m.text}`);
		// in input order: each answer is to an input of this origin, after the answers to earlier ones
		expect(
			answers.map((text) => expected.indexOf(text)),
			`answers to ${key}: ${JSON.stringify(answers)}`,
		).toEqual([...answers.map((text) => expected.indexOf(text))].sort((a, b) => a - b));
		expect(
			answers.every((text) => expected.includes(text)),
			`answers to ${key} answer its inputs`,
		).toBe(true);
		for (const m of mine) {
			const outcome = summary.outcomes[m.id];
			if (outcome?.status !== "completed") continue;
			const nudges = summary.nudges[m.id] ?? [];
			for (const nudge of nudges) {
				expect(nudge.status, `the nudge for ${m.id} ended`).toBe("completed");
				if (nudge.status === "completed" && "failed" in nudge.result)
					expect(texts, `the nudge failure for ${m.id} told`).toContain(`The run failed: ${nudge.result.failed}`);
			}
			const failedNudge = nudges.some((n) => n.status === "completed" && "failed" in n.result);
			if (owners && m.text.startsWith(SAY) && failedNudge) continue;
			if ("failed" in outcome.result)
				expect(texts, `the failure of ${m.id} told`).toContainEqual(expect.stringMatching(/^The run failed: /));
			else if (outcome.result.ended === "answered" && m.text.startsWith(REACT))
				expect(texts, `the reaction to ${m.id}`).toContain(REACTION);
			// answered in notes alone: nobody else's is answered; the owner's is nudged, unless they wrote again first,
			// which the next run answers
			else if (
				outcome.result.ended === "answered" &&
				m.text.startsWith(SAY) &&
				(!owners || mine.indexOf(m) < mine.length - 1)
			)
				continue;
			else if (outcome.result.ended === "answered") expect(answers, `the answer to ${m.id}`).toContain(`re: ${m.text}`);
		}
	}
}

/**
 * The pairing invariants (DESIGN.md "Clients"), whatever was killed: a device was paired by at most one approved invite,
 * spent when it was paired (the invite is pruned once it expires: which invite paired a device is the property's model
 * to check, not the doc); an invite is claimed by one endpoint and spent at most once, by the owner's answer; a waiting
 * request holds the live, unspent invite its endpoint claimed; and no endpoint is a device and waiting at once.
 */
export function checkDeviceInvariants(doc: DevicesValue | undefined, now: number): void {
	const { devices = {}, invites = {}, requests = {} } = doc ?? {};
	for (const [id, device] of Object.entries(devices)) {
		expect(id, "a device's id").toMatch(ENDPOINT_ID);
		expect(requests[id], `${id} paired and waiting`).toBeUndefined();
		expect(device.paired, `${id} paired in the future`).toBeLessThanOrEqual(now);
		const by = Object.values(invites).filter((invite) => invite.claimed?.by === id && invite.spent?.approved === true);
		expect(by.length, `the approved invites that paired ${id}`).toBeLessThanOrEqual(1);
		// the invite it spent was live when it was paired, so only a commit after that pruned it
		if (by.length === 0) expect(device.paired, `${id} paired by no invite`).toBeLessThan(now);
		for (const invite of by) expect(invite.spent?.at, `${id} paired when approved`).toBe(device.paired);
		if (device.revoked !== undefined) expect(device.revoked).toBeGreaterThanOrEqual(device.paired);
	}
	for (const [hash, invite] of Object.entries(invites)) {
		if (invite.spent !== undefined) expect(invite.claimed, `invite ${hash} spent unclaimed`).toBeDefined();
		const waiting = Object.entries(requests).filter(([, request]) => request.invite === hash);
		expect(waiting.length, `requests on invite ${hash}`).toBeLessThanOrEqual(1);
		for (const [id] of waiting) {
			expect(invite.claimed?.by, `invite ${hash} claimed by its request`).toBe(id);
			expect(invite.spent, `invite ${hash} waiting and spent`).toBeUndefined();
			// an expired one stays in the doc until the next commit prunes it, and is never read as waiting
			if (invite.expires <= now)
				expect(pairingState(doc, id, now), `invite ${hash} waiting and expired`).not.toBe("pending");
		}
		if (invite.spent?.approved === true && invite.claimed !== undefined)
			expect(devices[invite.claimed.by], `the device invite ${hash} approved`).toBeDefined();
	}
}
