/**
 * What waits for a provider whose sign-in fails to renew, in the agent's Work lists (DESIGN.md "The app"): a routine
 * whose due run waits says so where its next run was; a watch goes on looking, and says waking its agent waits. The
 * daemon's view says which of two states it is, and the row only draws it: still checking, with nothing to press, or
 * called expired, with Sign in again. From the daemon's views to the rows, and the rows' words.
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
	waits: { provider: "Anthropic", expired: true },
} as unknown as RoutineView;
const WATCH: WatchView = {
	id: "w1",
	name: "banda-142",
	path: "watches/banda-142.md",
	state: "active",
	agent: "mara",
	accepted: { sha: "s", watch: { object: "https://github.com/acme/banda/pull/142", until: "merged", ask: "Tell me." } },
	waits: { provider: "Anthropic", expired: true },
};

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");

/** The same row before the daemon calls the sign-in expired. */
const checking = <View extends RoutineView | WatchView>(view: View): View => ({
	...view,
	waits: { provider: "Anthropic" },
});
const sign = () => {};

describe("what waits for a provider's sign-in, in the lists", () => {
	it("a routine says it waits for the sign-in, not a next run that has passed", () => {
		const rows = routineRows([ROUTINE], "mara", NOW);
		expect(rows[0]?.waits).toEqual({ provider: "Anthropic", expired: true });
		const shown = text(
			renderToStaticMarkup(createElement(Routines, { routines: rows, agent: "Mara", onSignIn: sign })),
		);
		expect(shown).toContain("Every 10 minutesWaits for your Anthropic sign-in · Sign in again");
		expect(shown).not.toContain("Next");
		// once it works the daemon says nothing of it, and the row is as before
		const after = routineRows([{ ...ROUTINE, waits: undefined } as unknown as RoutineView], "mara", NOW);
		const plain = text(
			renderToStaticMarkup(createElement(Routines, { routines: after, agent: "Mara", onSignIn: sign })),
		);
		expect(plain).not.toContain("sign-in");
		expect(plain).not.toContain("Sign in again");
	});

	it("until the daemon calls it expired, a routine says banda checks again, with nothing to press", () => {
		const rows = routineRows([checking(ROUTINE)], "mara", NOW);
		// the way to sign in again is there all along: the row offers it only for a sign-in its own view calls expired
		const shown = text(
			renderToStaticMarkup(createElement(Routines, { routines: rows, agent: "Mara", onSignIn: sign })),
		);
		expect(shown).toContain("Every 10 minutesWaits for Anthropic · checking again soon");
		expect(shown).not.toContain("Next");
		expect(shown).not.toContain("your");
		expect(shown).not.toContain("Sign in again");
	});

	it("each row offers Sign in again for its own provider's sign-in, not for another's that expired", () => {
		// two routines, one on a provider called expired and one on another that is still checked
		const other = { ...checking(ROUTINE), id: "r2", name: "news", waits: { provider: "OpenAI" } } as RoutineView;
		const shown = text(
			renderToStaticMarkup(
				createElement(Routines, {
					routines: routineRows([ROUTINE, other], "mara", NOW),
					agent: "Mara",
					onSignIn: sign,
				}),
			),
		);
		expect(shown).toContain("Waits for your Anthropic sign-in · Sign in again");
		expect(shown).toContain("Waits for OpenAI · checking again soon");
		expect(shown.match(/Sign in again/g)).toHaveLength(1);
	});

	it("a watch goes on looking, and waking its agent waits; paused or done, it says only that", () => {
		const rows = watchRows([WATCH], "mara", NOW);
		expect(rows[0]?.waits).toEqual({ provider: "Anthropic", expired: true });
		const shown = text(renderToStaticMarkup(createElement(Watching, { watches: rows, agent: "Mara", onSignIn: sign })));
		expect(shown).toContain("Still looking · waking Mara waits for your Anthropic sign-in · Sign in again");
		const early = watchRows([checking(WATCH)], "mara", NOW);
		const soon = text(renderToStaticMarkup(createElement(Watching, { watches: early, agent: "Mara", onSignIn: sign })));
		expect(soon).toContain("Still looking · waking Mara waits for Anthropic · checking again soon");
		expect(soon).not.toContain("Sign in again");
		const paused = watchRows([{ ...WATCH, paused: "owner" }], "mara", NOW);
		expect(
			text(renderToStaticMarkup(createElement(Watching, { watches: paused, agent: "Mara", onSignIn: sign }))),
		).not.toContain("sign-in");
	});

	it("a watch that cannot look says that, not what waits, even while a refusal stands beneath it", () => {
		const refused = "Couldn't stop following it. Its watches folder cannot be read: fix it in the workspace";
		const draw = (watch: WatchView, acted?: string) =>
			text(
				renderToStaticMarkup(
					createElement(Watching, {
						watches: watchRows([watch], "mara", NOW),
						agent: "Mara",
						onSignIn: sign,
						...(acted === undefined ? {} : { acted: { [watch.id]: { problem: acted } } }),
					}),
				),
			);
		// waiting alone: the wait is its line beneath the name, in place of what ends it
		const waiting = draw(WATCH);
		expect(waiting).toContain("waking Mara waits");
		expect(waiting).not.toContain("until merged");
		// failing too, with a refusal on its row: the refusal is said, the wait is not
		const failing = { ...WATCH, failed: { at: NOW, why: "GitHub refused to read it.", since: NOW } } as WatchView;
		const shown = draw(failing, refused);
		expect(shown).toContain(refused);
		expect(shown).not.toContain("waits");
		expect(draw(failing)).not.toContain("waits");
	});
});
