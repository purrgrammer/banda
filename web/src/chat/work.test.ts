import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { firstTab, workSections } from "./Panel.tsx";

const counts = fc.record({ library: fc.nat(20), routines: fc.nat(20), watches: fc.nat(20) });

describe("the Work tab", () => {
	it("shows a section only when it holds something, and the panel opens on Work when either does", () => {
		fc.assert(
			fc.property(counts, fc.boolean(), ({ library, routines, watches }, connected) => {
				const sections = workSections({ library, routines, watches });
				// the Library section is what the agent made; Activity is its routines and its watches
				expect(sections.library).toBe(library > 0);
				expect(sections.activity).toBe(routines + watches > 0);
				const tab = firstTab({ work: sections, connected });
				if (library + routines + watches > 0) expect(tab).toBe("work");
				// with nothing in Work, today's fallback: Access while it can reach nothing, else About
				else expect(tab).toBe(connected ? "about" : "access");
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
