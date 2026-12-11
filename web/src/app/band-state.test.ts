/** A chat's face from its row: working, then waiting, then failed, then said, else idle. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { stateOf } from "./band.ts";

describe("a chat's face", () => {
	it("says the most pressing of what holds", () => {
		fc.assert(
			fc.property(
				fc.constantFrom("running", "waiting", "idle" as const),
				fc.boolean(),
				fc.boolean(),
				(state, failed, said) => {
					const face = stateOf({
						state,
						...(failed ? { look: "failed" as const } : said ? { look: "said" as const } : {}),
					});
					const expected =
						state === "running"
							? "working"
							: state === "waiting"
								? "waiting"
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
