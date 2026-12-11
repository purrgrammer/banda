/**
 * What waits for a provider's sign-in, in the agent's Work lists (DESIGN.md "The app"): a routine whose due run waits
 * says "Waits for your Anthropic sign-in" where its next run was; a watch goes on looking, and says waking its agent
 * waits. From the daemon's views to the rows, and the rows' words.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RoutineView, WatchView } from "../../../src/server/api.ts";
import { routineRows } from "../app/routines.tsx";
import { watchRows } from "../lib/watches.ts";
import { Routines, Watching } from "./Panel.tsx";

// the request module reads the page's address for its token as it loads
vi.hoisted(() => {
	Object.assign(globalThis, { location: { hash: "#token=t", pathname: "/", search: "" } });
	Object.assign(globalThis, { history: { replaceState: () => {} }, addEventListener: () => {} });
});

const NOW = new Date(2026, 10, 2, 9, 0).getTime();
const ROUTINE: RoutineView = {
	id: "r1",
	name: "prices",
	state: "active",
	agent: "mara",
	accepted: {
		sha: "s",
		routine: { description: "Prices", when: "Every 10 minutes", runsADay: 24, ask: "Look." },
	},
	next: NOW - 60 * 60_000,
	waits: "Anthropic",
} as unknown as RoutineView;
const WATCH: WatchView = {
	id: "w1",
	name: "banda-142",
	path: "watches/banda-142.md",
	state: "active",
	agent: "mara",
	accepted: { sha: "s", watch: { object: "https://github.com/acme/banda/pull/142", until: "merged", ask: "Tell me." } },
	waits: "Anthropic",
};

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");

describe("what waits for a provider's sign-in, in the lists", () => {
	it("a routine says it waits for the sign-in, not a next run that has passed", () => {
		const rows = routineRows([ROUTINE], "mara", NOW);
		expect(rows[0]?.waits).toBe("Anthropic");
		const shown = text(renderToStaticMarkup(createElement(Routines, { routines: rows, agent: "Mara" })));
		expect(shown).toContain("Every 10 minutesWaits for your Anthropic sign-in");
		expect(shown).not.toContain("Next");
		// with nothing to do about it yet (not called expired), no act; once it is, the fix beside it
		expect(shown).not.toContain("Sign in again");
		const fix = text(
			renderToStaticMarkup(createElement(Routines, { routines: rows, agent: "Mara", onSignIn: () => {} })),
		);
		expect(fix).toContain("Waits for your Anthropic sign-in · Sign in again");
		// once it works the daemon says nothing of it, and the row is as before
		const after = routineRows([{ ...ROUTINE, waits: undefined } as unknown as RoutineView], "mara", NOW);
		expect(text(renderToStaticMarkup(createElement(Routines, { routines: after, agent: "Mara" })))).not.toContain(
			"sign-in",
		);
	});

	it("a watch goes on looking, and waking its agent waits; paused or done, it says only that", () => {
		const rows = watchRows([WATCH], "mara", NOW);
		expect(rows[0]?.waits).toBe("Anthropic");
		const shown = text(renderToStaticMarkup(createElement(Watching, { watches: rows, agent: "Mara" })));
		expect(shown).toContain("Still looking · waking Mara waits for your Anthropic sign-in");
		expect(shown).not.toContain("Sign in again");
		const fix = text(
			renderToStaticMarkup(createElement(Watching, { watches: rows, agent: "Mara", onSignIn: () => {} })),
		);
		expect(fix).toContain("Still looking · waking Mara waits for your Anthropic sign-in · Sign in again");
		const paused = watchRows([{ ...WATCH, paused: "owner" }], "mara", NOW);
		expect(text(renderToStaticMarkup(createElement(Watching, { watches: paused, agent: "Mara" })))).not.toContain(
			"sign-in",
		);
	});
});
