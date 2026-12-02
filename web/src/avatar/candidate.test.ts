/**
 * A face candidate in a chat applies only to the agent the chat names, only while that agent's file is in effect and
 * not archived, with the preview's colour and the save's revision from the same accepted file; it writes only on an
 * explicit use, once however fast the clicks, and never for the face the agent has already.
 */
import fc from "fast-check";
import { getExample } from "open-bot-avatar";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LEAD_TEXT, shaOf } from "../../../src/core/agents.ts";
import { defaultAvatarFace } from "../../../src/core/avatar-face.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { edited } from "../app/edit-file.ts";
import { saveEdit } from "../app/edits.ts";
import { changeCompanion, saveAgent } from "../lib/api.ts";
import { candidateTarget, sameFace, singleFlight } from "./candidate.ts";

vi.mock("../lib/api.ts", () => ({ changeCompanion: vi.fn(async () => {}), saveAgent: vi.fn(async () => []) }));

beforeEach(() => {
	vi.clearAllMocks();
});

const face = { ...defaultAvatarFace(), color: "#123456" };

describe("a face candidate's target", () => {
	it("is the agent the chat names, from its accepted file; none while loading or once archived", () => {
		const agents = fc.uniqueArray(
			fc.record({
				name: fc.constantFrom("sancho", "mira", "otto"),
				state: fc.constantFrom("active", "archived", undefined),
				loaded: fc.boolean(),
			}),
			{ selector: (one) => one.name, maxLength: 3 },
		);
		fc.assert(
			fc.property(agents, fc.constantFrom("sancho", "mira", "otto"), (files, agent) => {
				const shell = {
					agents: files.map((one) => ({
						name: one.name,
						...(one.loaded ? { accepted: { agent: { face, name: one.name, state: one.state } } } : {}),
					})),
					companion: { id: "sancho", name: "Sancho", face: defaultAvatarFace() },
				};
				const file = files.find((one) => one.name === agent);
				const target = candidateTarget(shell, agent);
				if (file === undefined || !file.loaded || file.state === "archived") expect(target).toBeUndefined();
				else {
					// the colour shown is the accepted file's, never the companion projection's
					expect(target?.current).toBe(face);
					expect(target?.name).toBe(agent === "sancho" ? "Sancho" : agent);
				}
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("saves the first agent's face against the revision of the file its preview colour came from", async () => {
		const text = edited(LEAD_TEXT, { face });
		const sha = shaOf(text);
		const agents = [{ name: "sancho", accepted: { text, sha, agent: { face, state: "active" } } }] as never;
		// a separately refreshed companion projection can still carry the old colour
		const companion = { id: "sancho", name: "Sancho", face: defaultAvatarFace() } as never;
		const target = candidateTarget({ agents, companion }, "sancho");
		expect(target?.current).toEqual(face);
		const definition = { ...face.definition, name: "Candidate" };
		const chosen = { definition, color: target?.current.color ?? "" };
		await saveEdit("sancho", { face: chosen }, agents, companion);
		expect(changeCompanion).toHaveBeenCalledExactlyOnceWith({ face: chosen, base: sha });
		expect(saveAgent).not.toHaveBeenCalled();
	});
});

describe("a face candidate's use", () => {
	it("offers nothing to use for the face the agent has already", () => {
		const mug = getExample("mug");
		if (!mug) throw new Error("missing mug fixture");
		expect(sameFace(face, face.definition)).toBe(true);
		expect(sameFace(face, mug)).toBe(false);
	});

	it("runs one save at a time: calls while one is under way are dropped", async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 1, max: 8 }), async (clicks) => {
				const once = singleFlight();
				let release = () => {};
				const run = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
				const calls = Array.from({ length: clicks }, () => once(run));
				release();
				expect(await Promise.all(calls)).toEqual([true, ...Array(clicks - 1).fill(false)]);
				expect(run).toHaveBeenCalledTimes(1);
				// once it settled, the next use runs again
				const again = once(async () => {});
				expect(await again).toBe(true);
			}),
			{ numRuns: pbtRuns(50) },
		);
	});
});
