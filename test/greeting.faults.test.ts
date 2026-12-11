/**
 * The lead's greeting under faults (DESIGN.md "The app"): thrown faults and SIGKILLs at every commit of a greeting
 * asked for by two tabs at once and answered, the store reopened after each, as a supervisor restarting the daemon
 * would, and the request sent again when it was not acknowledged. Invariants: one greeting entry per try, one try
 * started (a cut never makes a second turn), the state answered once the turn ended, and the lead's one chat.
 */
import { describe, expect, it } from "vitest";
import type { Fault } from "./fault/faults.ts";
import { pool, runWorker } from "./fault/kill.ts";
import { tempHome } from "./helpers.ts";

const worker = "test/fault/greeting-worker.ts";
type State = {
	state: string;
	tries: number;
	turn: number | undefined;
	greetings: { tries: number }[];
	chats: number;
	sent: number;
	commits: number;
};
const run = async (faults: readonly Fault[]) => {
	const { last, kills } = await runWorker(worker, [await tempHome()], [faults]);
	return { state: last as State, kills };
};
const expectGreetedOnce = ({ state }: Awaited<ReturnType<typeof run>>) => {
	expect(state.state).toBe("answered");
	expect(state.chats).toBe(1);
	expect(state.tries).toBe(1);
	expect(state.turn).toBeDefined();
	// one entry per try: the one try's
	expect(state.greetings).toEqual([{ tries: 1 }]);
};

describe("the lead's greeting under faults", () => {
	it("control: one try, one greeting entry, answered", async () => {
		const clean = await run([]);
		expectGreetedOnce(clean);
		expect(clean.state.commits).toBeGreaterThan(0);
	});

	for (const kind of ["error", "kill"] as const) {
		it(`${kind}: a cut at any commit, or inside the one that greets, never makes a second greeting`, async () => {
			const clean = await run([]);
			const faults: Fault[] = [{ point: "greeting", hit: 1, kind }];
			for (let hit = 1; hit <= clean.state.commits; hit++)
				for (const point of ["commit:before", "commit:after"] as const) faults.push({ point, hit, kind });
			await pool(
				2,
				faults.map((fault) => async () => {
					const result = await run([fault]);
					expect(result.kills).toBe(kind === "kill" ? 1 : 0);
					expectGreetedOnce(result);
				}),
			);
		}, 300_000);
	}
});
