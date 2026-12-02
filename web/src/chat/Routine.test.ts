/** What an answer the daemon refused says on a routine's card: what did not happen, then the daemon's words for why. */
import { describe, expect, it, vi } from "vitest";

// the card's words for a refusal come from the app's request module, which reads the page's address as it loads
vi.hoisted(() => {
	Object.assign(globalThis, { location: { hash: "", pathname: "/", search: "" } });
});

import { problemWords } from "./Routine.tsx";

describe("an answer the daemon refused", () => {
	it("names what did not happen, then why: a routine gone reads apart from one changed since", async () => {
		const { Refused } = await import("../lib/api.ts");
		expect(problemWords("set it up", new Refused("there is no routine curro/probe: it is gone", 404))).toBe(
			"Couldn't set it up. There is no routine curro/probe: it is gone",
		);
		expect(
			problemWords("decline it", new Refused("agents/curro/routines/probe.md changed since you saw it", 409)),
		).toBe("Couldn't decline it. Agents/curro/routines/probe.md changed since you saw it");
		expect(problemWords("stop it", new TypeError("Failed to fetch"))).toBe(
			"Couldn't stop it. banda on this computer didn't answer. Check it's still running.",
		);
	});
});
