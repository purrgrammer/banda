/** A chat's face from its row: working, then waiting (a question asks with a "?"), then failed, then said, else idle. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { facesOf } from "../chat/face-words.ts";
import type { FaceState, Seen } from "../chat/types.ts";
import { membersOf, stateOf } from "./band.ts";

describe("a chat's face", () => {
	it("says the most pressing of what holds", () => {
		fc.assert(
			fc.property(
				fc.constantFrom("running", "waiting", "idle" as const),
				fc.boolean(),
				fc.boolean(),
				fc.boolean(),
				(state, failed, said, question) => {
					const face = stateOf({
						state,
						...(failed ? { look: "failed" as const } : said ? { look: "said" as const } : {}),
						...(question ? { question: true as const } : {}),
					});
					const expected =
						state === "running"
							? "working"
							: state === "waiting"
								? question
									? "question"
									: "waiting"
								: failed
									? "failed"
									: said
										? "said"
										: "idle";
					expect(face).toBe(expected);
				},
			),
			{ numRuns: pbtRuns(30) },
		);
		expect(stateOf(undefined)).toBeUndefined();
	});
});

describe("a chat's faces, wherever it shows", () => {
	const face = { definition: {}, color: "#8a9cc7" } as never;

	it("say of one agent what its row says, its change waiting and its pause included", () => {
		fc.assert(
			fc.property(
				fc.constantFrom<FaceState>("idle", "working", "failed", "said", "waiting", "question"),
				fc.option(fc.constant("a change to its routines"), { nil: undefined }),
				fc.boolean(),
				(state, ask, paused) => {
					const [seen] = facesOf<Seen>({
						id: "a:mara",
						faces: [{ id: "mara", name: "Mara", face }],
						state,
						ask,
						paused,
					});
					expect(seen?.paused).toBe(paused);
					expect(seen?.state).toBe(
						state === "working" || state === "question"
							? state
							: ask !== undefined || state === "waiting"
								? "waiting"
								: state,
					);
				},
			),
			{ numRuns: pbtRuns(50) },
		);
	});

	it("show a group of one at work, and a member whose ask is open waiting though its turn goes on", () => {
		const group = {
			room: 7,
			members: ["mara", "otto", "rosa"],
			working: ["mara", "otto"],
			waiting: { otto: "question" as const },
		};
		const members = membersOf(group, [], (id) => id === "rosa");
		expect(members.map(({ id, state, paused }) => [id, state, paused])).toEqual([
			["mara", "working", false],
			["otto", "question", false],
			["rosa", undefined, true],
		]);
		expect(facesOf({ id: "a:mara", faces: members })).toEqual(members);
		const [coding] = membersOf({ room: 7, members: ["mara"], working: [], asks: 1 }, [], () => false);
		expect(coding?.state).toBe("waiting");
		// a group's own view, read before the band's rows, lists its open asks: its face says what its row will
		const view = { room: 7, members: ["mara"], working: [], asks: [{ agent: "mara" }] };
		expect(membersOf(view, [], () => false)[0]?.state).toBe("waiting");
		expect(membersOf({ ...view, waiting: { mara: "question" } }, [], () => false)).toEqual(
			membersOf({ ...view, waiting: { mara: "question" }, asks: 1 }, [], () => false),
		);
		const [alone] = facesOf({ id: "a:mara", faces: members.slice(0, 1) });
		expect(alone?.state).toBe("working");
	});
});
