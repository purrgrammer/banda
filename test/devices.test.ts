/** Devices: invites are single use and expire; the owner's answer spends them; a revoked device is refused. */

import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, type Harness } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	answerRequest,
	Devices,
	deviceName,
	hashOf,
	INVITE_MS,
	isPaired,
	makeInvite,
	pairingState,
	Refused,
	renameDevice,
	requestPairing,
	revokeDevice,
} from "../src/core/devices.ts";
import { context, openStore } from "../src/core/store.ts";
import { API } from "../src/server/api.ts";
import { openDevices } from "../src/server/devices.ts";
import { checkDeviceInvariants } from "./fault/invariants.ts";
import { tempHome } from "./helpers.ts";

const PHONE = "a".repeat(64);
const OTHER = "b".repeat(64);

const stores: Harness[] = [];
afterEach(async () => {
	for (const store of stores.splice(0)) await store.close(context);
});

async function store(): Promise<Harness> {
	const harness = await openStore(await tempHome(), { models: createModels(), registry: createRegistry() });
	stores.push(harness);
	return harness;
}

const doc = (harness: Harness) => harness.snapshot(Devices, context);

describe("pairing a device", () => {
	it("takes a live invite once: the endpoint that presents it waits for the owner, any other is refused", async () => {
		const harness = await store();
		await harness.commit((tx) => makeInvite(tx, hashOf("s1"), 1000), context);
		expect(await harness.commit((tx) => requestPairing(tx, PHONE, "s1", "Pixel", 2000), context)).toBe("pending");
		// the same endpoint again is the same request
		expect(await harness.commit((tx) => requestPairing(tx, PHONE, "s1", "Pixel", 3000), context)).toBe("pending");
		await expect(harness.commit((tx) => requestPairing(tx, OTHER, "s1", "Mine", 3000), context)).rejects.toThrow(
			Refused,
		);
		await expect(harness.commit((tx) => requestPairing(tx, OTHER, "nope", "Mine", 3000), context)).rejects.toThrow(
			Refused,
		);
		expect(pairingState(await doc(harness), PHONE, 3000)).toBe("pending");
		expect(pairingState(await doc(harness), OTHER, 3000)).toBe("unpaired");
		expect(isPaired(await doc(harness), PHONE)).toBe(false);

		await harness.commit((tx) => answerRequest(tx, PHONE, true, 4000, "Alex's phone"), context);
		const after = await doc(harness);
		expect(after?.devices[PHONE]).toEqual({ name: "Alex's phone", paired: 4000 });
		expect(after?.requests).toEqual({});
		expect(isPaired(after, PHONE)).toBe(true);
		// spent: approving again is done, and the secret opens nothing more, for anyone
		await harness.commit((tx) => answerRequest(tx, PHONE, true, 5000), context);
		await expect(harness.commit((tx) => requestPairing(tx, OTHER, "s1", "Mine", 5000), context)).rejects.toThrow(
			Refused,
		);
	});

	it("expires an invite after ten minutes, and the request made with it", async () => {
		const harness = await store();
		await harness.commit((tx) => makeInvite(tx, hashOf("late"), 0), context);
		await expect(
			harness.commit((tx) => requestPairing(tx, PHONE, "late", "Pixel", INVITE_MS), context),
		).rejects.toThrow(/no longer valid/);
		await harness.commit((tx) => makeInvite(tx, hashOf("s2"), 0), context);
		await harness.commit((tx) => requestPairing(tx, PHONE, "s2", "Pixel", INVITE_MS - 1), context);
		expect(pairingState(await doc(harness), PHONE, INVITE_MS - 1)).toBe("pending");
		expect(pairingState(await doc(harness), PHONE, INVITE_MS)).toBe("unpaired");
		await expect(harness.commit((tx) => answerRequest(tx, PHONE, true, INVITE_MS), context)).rejects.toThrow(
			/no device is asking/,
		);
		// the next change prunes what expired: the store does not keep them
		await harness.commit((tx) => makeInvite(tx, hashOf("s9"), INVITE_MS), context);
		expect(Object.keys((await doc(harness))?.invites ?? {})).toEqual([hashOf("s9")]);
		expect((await doc(harness))?.requests).toEqual({});
		expect((await doc(harness))?.devices).toEqual({});
	});

	it("spends the invite when the owner denies, and tells the endpoint it was denied", async () => {
		const harness = await store();
		await harness.commit((tx) => makeInvite(tx, hashOf("s3"), 0), context);
		await harness.commit((tx) => requestPairing(tx, PHONE, "s3", "Pixel", 1), context);
		await harness.commit((tx) => answerRequest(tx, PHONE, false, 2), context);
		expect(pairingState(await doc(harness), PHONE, 3)).toBe("denied");
		await expect(harness.commit((tx) => requestPairing(tx, PHONE, "s3", "Pixel", 3), context)).rejects.toThrow(Refused);
		expect((await doc(harness))?.devices).toEqual({});
		// denying again is done; approving what was denied has nothing to approve
		await harness.commit((tx) => answerRequest(tx, PHONE, false, 4), context);
		await expect(harness.commit((tx) => answerRequest(tx, PHONE, true, 4), context)).rejects.toThrow(Refused);
	});

	it("renames and revokes a device: revoked, it stays listed, refused, and pairs no more", async () => {
		const harness = await store();
		await harness.commit((tx) => makeInvite(tx, hashOf("s4"), 0), context);
		await harness.commit((tx) => requestPairing(tx, PHONE, "s4", "Pixel", 1), context);
		await harness.commit((tx) => answerRequest(tx, PHONE, true, 2), context);
		await harness.commit((tx) => renameDevice(tx, PHONE, "Pixel 9"), context);
		await harness.commit((tx) => revokeDevice(tx, PHONE, 3), context);
		await harness.commit((tx) => revokeDevice(tx, PHONE, 9), context);
		const after = await doc(harness);
		expect(after?.devices[PHONE]).toEqual({ name: "Pixel 9", paired: 2, revoked: 3 });
		expect(isPaired(after, PHONE)).toBe(false);
		expect(pairingState(after, PHONE, 4)).toBe("revoked");
		await harness.commit((tx) => makeInvite(tx, hashOf("s5"), 4), context);
		await expect(harness.commit((tx) => requestPairing(tx, PHONE, "s5", "Pixel", 5), context)).rejects.toThrow(
			/removed/,
		);
		await expect(harness.commit((tx) => renameDevice(tx, OTHER, "x"), context)).rejects.toThrow(Refused);
	});

	// fast-check seed 552357726 found it: the approved invite is pruned once it expires, and the device stays paired
	it("keeps a device paired, and revocable, after the invite that paired it expired and was pruned", async () => {
		const harness = await store();
		let now = 1_000_000;
		await harness.commit((tx) => makeInvite(tx, hashOf("s7"), now), context);
		await harness.commit((tx) => requestPairing(tx, PHONE, "s7", "Pixel", now), context);
		await harness.commit((tx) => answerRequest(tx, PHONE, true, now), context);
		now += 245_232;
		now += 354_768;
		expect(now).toBe(1_000_000 + INVITE_MS);
		await harness.commit((tx) => makeInvite(tx, hashOf("s8"), now), context);
		const pruned = await doc(harness);
		expect(Object.keys(pruned?.invites ?? {})).toEqual([hashOf("s8")]);
		expect(pruned?.devices[PHONE]).toEqual({ name: "Pixel", paired: 1_000_000 });
		expect(isPaired(pruned, PHONE)).toBe(true);
		expect(pairingState(pruned, PHONE, now)).toBe("paired");
		checkDeviceInvariants(pruned, now);
		// the revoke reads the device, not the invite
		await harness.commit((tx) => revokeDevice(tx, PHONE, now), context);
		const revoked = await doc(harness);
		expect(isPaired(revoked, PHONE)).toBe(false);
		expect(pairingState(revoked, PHONE, now)).toBe("revoked");
		checkDeviceInvariants(revoked, now);
		await expect(harness.commit((tx) => requestPairing(tx, PHONE, "s8", "Pixel", now), context)).rejects.toThrow(
			/removed/,
		);
	});

	it("logs which device made a request, by its name and short id, with the method and path", async () => {
		const harness = await store();
		await harness.commit((tx) => makeInvite(tx, hashOf("s6"), 0), context);
		await harness.commit((tx) => requestPairing(tx, PHONE, "s6", "Pixel", 1), context);
		await harness.commit((tx) => answerRequest(tx, PHONE, true, 2), context);
		const lines: string[] = [];
		const desk = openDevices({ harness, remote: () => undefined, changed: () => {}, log: (line) => lines.push(line) });
		desk.gate.heard?.(PHONE, "POST", "/api/messages");
		await vi.waitFor(() => expect(lines).toEqual(["remote: Pixel (aaaaaaaa) POST /api/messages"]));
	});

	it("keeps the invite's hash, never its secret", async () => {
		const harness = await store();
		await harness.commit((tx) => makeInvite(tx, hashOf("a-secret"), 0), context);
		expect(JSON.stringify(await doc(harness))).not.toContain("a-secret");
	});

	it("binds the endpoint for the first invite, and makes none where remote reach is off or unavailable", async () => {
		const harness = await store();
		const route = (desk: ReturnType<typeof openDevices>) =>
			desk.area.route?.({ method: "POST", path: "/devices/invites", json: async () => ({}) } as never);
		const bound = {
			id: "c".repeat(64),
			reach: "n0",
			ticket: async () => "endpointticket",
			connected: () => false,
			drop: () => {},
			close: async () => {},
		} as const;
		let binds = 0;
		let remote: typeof bound | undefined;
		const idle = openDevices({
			harness,
			remote: () => remote,
			state: () => (remote === undefined ? "idle" : "on"),
			bind: async () => {
				binds++;
				remote = bound;
				return bound;
			},
			changed: () => {},
		});
		expect(await idle.anyPaired()).toBe(false);
		expect((await idle.area.shell?.(API))?.[0]).toMatchObject({ devices: { remote: "idle", endpoint: null } });
		expect(await route(idle)).toMatchObject({ body: { ticket: "endpointticket" } });
		expect(binds).toBe(1);
		for (const state of ["off", "unavailable"] as const) {
			const desk = openDevices({
				harness,
				remote: () => undefined,
				state: () => state,
				bind: async () => {
					binds++;
					return bound;
				},
				changed: () => {},
			});
			await expect(route(desk)).rejects.toMatchObject({ status: 409 });
		}
		expect(binds).toBe(1);
		await harness.commit((tx) => makeInvite(tx, hashOf("s"), Date.now()), context);
		await harness.commit((tx) => requestPairing(tx, PHONE, "s", "Pixel", Date.now()), context);
		await harness.commit((tx) => answerRequest(tx, PHONE, true, Date.now()), context);
		expect(await idle.anyPaired()).toBe(true);
		await harness.commit((tx) => revokeDevice(tx, PHONE, Date.now()), context);
		expect(await idle.anyPaired()).toBe(false);
	});

	it("lets strangers in only while an invite is live, and commits nothing for a secret no invite has", async () => {
		const harness = await store();
		let clock = 1000;
		const desk = openDevices({ harness, remote: () => undefined, changed: () => {}, now: () => clock });
		const pair = (id: string, invite: string) =>
			desk.gate.pair(id, { method: "POST", path: "/devices/pair", json: async () => ({ invite }) } as never);
		expect(await desk.admits(OTHER)).toBe(false);
		expect(await pair(OTHER, "guess")).toMatchObject({ status: 403 });
		expect(await doc(harness)).toBeUndefined();
		await harness.commit((tx) => makeInvite(tx, hashOf("live"), clock), context);
		expect(await desk.admits(OTHER)).toBe(true);
		expect(await pair(PHONE, "live")).toMatchObject({ status: 202 });
		clock += INVITE_MS;
		// the invite expired: a stranger is not let in, the phone that asked with it still is, to learn where it stands
		expect(await desk.admits(OTHER)).toBe(false);
		expect(await desk.admits(PHONE)).toBe(true);
	});

	it("keeps no control characters or bidi overrides in a device's name, and keeps an emoji's joiners", () => {
		expect(deviceName("Pixel\u0007 9\u001b[31m")).toBe("Pixel 9[31m");
		expect(deviceName("\u202eenohp s'anA")).toBe("enohp s'anA");
		expect(deviceName("👨\u200d👩\u200d👧 phone")).toBe("👨\u200d👩\u200d👧 phone");
		expect(deviceName("\u0000\u0001")).toBeUndefined();
	});
});
