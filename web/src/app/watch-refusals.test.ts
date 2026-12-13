/**
 * A refused answer on a watch is said where the owner gave it: a row's menu in the agent's panel (check, pause, stop),
 * the watch's detail, and Follow on an object's card. Each site's answer is the daemon's promise, so its refusal (a
 * 502 with the daemon's words) reaches the line beneath it, never a toast; the line is read out, describes the button
 * the owner pressed, which stays focusable (aria-disabled, never disabled), and the next try clears it.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// the request module reads the page's address for its token as it loads
vi.hoisted(() => {
	Object.assign(globalThis, { location: { hash: "#token=t", pathname: "/", search: "" } });
	Object.assign(globalThis, { history: { replaceState: () => {} }, addEventListener: () => {} });
});

const toasted = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
	toast: Object.assign(toasted, { error: toasted, message: toasted, success: toasted, info: toasted }),
}));
vi.mock("../lib/shell.ts", () => ({ showWatching: () => {}, useShellPick: () => "" }));

const UNREADABLE = "it could not be read: GitHub refused to read it.";
/** Paths the daemon refuses once, in its words, then answers. */
const refusing = vi.hoisted(() => new Set<string>());
/** Checks whose look comes to this once: the daemon takes the check (200), and its look could not read. */
const looks = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../lib/transport.ts", () => ({
	pickTransport: () => ({
		identified: false,
		request: async (path: string, init?: RequestInit) => {
			const json = (status: number, body: unknown) =>
				new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
			const key = path === "/api/watches" ? `follow ${JSON.parse(String(init?.body)).object}` : path;
			if (refusing.delete(key)) return json(502, { error: UNREADABLE });
			const looked = looks.get(key);
			if (looked !== undefined) {
				looks.delete(key);
				return json(200, { looked, control: {}, watches: [] });
			}
			if (key.endsWith("/check"))
				return json(200, { looked: { outcome: "looked", changes: [] }, control: {}, watches: [] });
			return json(200, { control: {}, watches: [], id: "mara/pr", name: "PR" });
		},
		stream: async () => new Response(null, { status: 200 }),
	}),
}));

import { type Acted, oneAtATime } from "../chat/Act.tsx";
import { FOLLOW, ObjectMenu } from "../chat/Object.tsx";
import { Watching } from "../chat/Panel.tsx";
import type { WatchView } from "../lib/api.ts";
import { standing, watchRows } from "../lib/watches.ts";
import { followFrom } from "./Objects.tsx";
import { WatchControls, watchDetailAnswers, watchRowAnswers } from "./watches.tsx";

afterEach(() => {
	toasted.mockClear();
	refusing.clear();
	looks.clear();
});

const said = `I${UNREADABLE.slice(1)}`;

/** The owner presses a site's button twice: what the line said after each press, as `useAct` holds it. */
const pressTwice = async (what: string, run: () => Promise<unknown>) => {
	const seen: Acted[] = [];
	const press = oneAtATime((acted) => seen.push(acted));
	const settled = () => vi.waitFor(() => expect(seen.at(-1)?.busy).toBeUndefined());
	press(what, run);
	await settled();
	const first = seen.at(-1);
	const before = seen.length;
	press(what, run);
	await settled();
	return { first, retry: seen.slice(before) };
};

/** A site refused once, then answered: its line says the daemon's words, no toast, and the retry clears it. */
const refusedThenCleared = async (path: string, what: string, run: () => Promise<unknown>) => {
	refusing.add(path);
	const { first, retry } = await pressTwice(what, run);
	expect(first).toEqual({ problem: `Couldn't ${what}. ${said}` });
	// the next try clears the line as it goes, and an answer that holds leaves none
	expect(retry[0]).toEqual({});
	expect(retry).toContainEqual({ busy: what });
	expect(retry.at(-1)).toEqual({});
	expect(toasted).not.toHaveBeenCalled();
};

/** The problem line's id, and the ids each button is described by, in markup. */
const described = (markup: string) => {
	const line = /<p id="([^"]+)" role="alert"[^>]*>([^<]*)<\/p>/.exec(markup);
	const by = [...markup.matchAll(/<button[^>]*aria-describedby="([^"]+)"[^>]*>/g)].map((each) => each[1]);
	return { id: line?.[1], words: line?.[2]?.replaceAll("&#x27;", "'"), by };
};

const PR = "https://github.com/purrgrammer/banda/pull/142";

/** A watch the agent follows, as its panel row. */
const row = {
	id: "mara%2Fpr",
	name: "purrgrammer/banda #142",
	until: "until merged",
} as Parameters<typeof Watching>[0]["watches"][number];

describe("a watch's row in the agent's panel", () => {
	it("says the daemon's refusal of Check now beneath the row, and the next try clears it", async () => {
		await refusedThenCleared("/api/watches/mara%2Fpr/check", "check it", () => watchRowAnswers.onCheck("mara%2Fpr"));
	});

	it("says a refused pause, resume and stop the same way", async () => {
		await refusedThenCleared("/api/watches/mara%2Fpr/pause", "pause it", () =>
			watchRowAnswers.onPause("mara%2Fpr", true),
		);
		await refusedThenCleared("/api/watches/mara%2Fpr/resume", "resume it", () =>
			watchRowAnswers.onPause("mara%2Fpr", false),
		);
		await refusedThenCleared("/api/watches/mara%2Fpr/remove", "stop following it", () =>
			watchRowAnswers.onRemove("mara%2Fpr"),
		);
	});

	it("draws the line in place, read out, describing the menu's button, which keeps the focus", () => {
		const markup = renderToStaticMarkup(
			createElement(Watching, {
				agent: "Mara",
				watches: [row],
				...watchRowAnswers,
				acted: { [row.id]: { problem: `Couldn't check it. ${said}` } },
			}),
		);
		const line = described(markup);
		expect(line.words).toBe(`Couldn't check it. ${said}`);
		expect(line.by).toEqual([line.id]);
		expect(markup).not.toMatch(/aria-label="[^"]*: more"[^>]*disabled=""/);
		const going = renderToStaticMarkup(
			createElement(Watching, {
				agent: "Mara",
				watches: [row],
				...watchRowAnswers,
				acted: { [row.id]: { busy: "check it" } },
			}),
		);
		expect(going).toMatch(/aria-disabled="true" aria-busy="true"/);
		expect(going).not.toMatch(/<button[^>]*disabled=""[^>]*aria-label="[^"]*: more"/);
	});
});

describe("a watch's detail", () => {
	const answers = watchDetailAnswers("mara%2Fpr", false, () => {});

	it("says the daemon's refusal of Check now, Pause and Stop beside its buttons, and the next try clears it", async () => {
		await refusedThenCleared("/api/watches/mara%2Fpr/check", "check it", answers.check);
		await refusedThenCleared("/api/watches/mara%2Fpr/pause", "pause it", answers.pause);
		await refusedThenCleared("/api/watches/mara%2Fpr/remove", "stop following it", answers.remove);
	});

	it("goes back only once a removal holds", async () => {
		const done = vi.fn();
		refusing.add("/api/watches/mara%2Fpr/remove");
		await pressTwice("stop following it", watchDetailAnswers("mara%2Fpr", false, done).remove);
		expect(done).toHaveBeenCalledTimes(1);
	});

	it("draws the line above its buttons, read out, describing each, which keep the focus", () => {
		const draw = (acted: Acted) =>
			renderToStaticMarkup(
				createElement(WatchControls, {
					stands: "s1",
					agent: "Mara",
					title: "PR",
					paused: false,
					done: false,
					answers,
					acted,
				}),
			);
		const markup = draw({ problem: `Couldn't pause it. ${said}` });
		const line = described(markup);
		expect(line.words).toBe(`Couldn't pause it. ${said}`);
		// Check now, Pause and Stop
		expect(line.by).toEqual([line.id, line.id, line.id]);
		const going = draw({ busy: "pause it" });
		expect(going).not.toMatch(/disabled=""/);
		expect(going).toMatch(/aria-disabled="true" aria-busy="true"[^>]*>.*Pause/);
	});
});

describe("Check now whose look could not read", () => {
	const REFUSED = "GitHub refused to read it.";

	it("is said where it was pressed, on the row and in the detail, in banda's words; the next look that reads clears it", async () => {
		for (const check of [
			() => watchRowAnswers.onCheck("mara%2Fpr"),
			watchDetailAnswers("mara%2Fpr", false, () => {}).check,
		]) {
			looks.set("/api/watches/mara%2Fpr/check", { outcome: "failed", why: REFUSED });
			const { first, retry } = await pressTwice("check it", check);
			expect(first).toEqual({ problem: `Couldn't check it. ${REFUSED}` });
			expect(retry.at(-1)).toEqual({});
		}
		looks.set("/api/watches/mara%2Fpr/check", { outcome: "gone" });
		const { first } = await pressTwice("check it", () => watchRowAnswers.onCheck("mara%2Fpr"));
		expect(first).toEqual({ problem: "Couldn't check it. It is gone." });
		expect(toasted).not.toHaveBeenCalled();
	});

	it("says why once on the row: its failing subline gives way to the line while it shows", () => {
		const failing = { ...row, failing: true, saw: `Can't reach GitHub since 09:10: ${REFUSED}` };
		const quiet = renderToStaticMarkup(
			createElement(Watching, { agent: "Mara", watches: [failing], ...watchRowAnswers }),
		);
		expect(quiet.split(REFUSED).length - 1).toBe(1);
		const pressed = renderToStaticMarkup(
			createElement(Watching, {
				agent: "Mara",
				watches: [failing],
				...watchRowAnswers,
				acted: { [row.id]: { problem: `Couldn't check it. ${REFUSED}` } },
			}),
		);
		expect(pressed.split(REFUSED).length - 1).toBe(1);
		expect(described(pressed).words).toBe(`Couldn't check it. ${REFUSED}`);
	});
});

describe("how a watch stands, which a refusal is said of", () => {
	const watch = {
		id: "w1",
		name: "pr",
		path: "agents/mara/watches/pr.md",
		state: "active",
		agent: "mara",
		accepted: { sha: "a".repeat(64), watch: { object: PR, wakesADay: 24, ask: "Tell me." } },
		looked: 1,
	} as const satisfies WatchView;

	it("moves with a pause, a look that could not read, a new version, a change waiting and its end, not a quiet look", () => {
		const stood = standing(watch);
		expect(standing({ ...watch, next: 9, saw: ["ana approved"], woke: 3, looked: 2 } as WatchView)).toBe(stood);
		for (const moved of [
			{ paused: "owner" },
			{ failed: { at: 2, why: "GitHub refused to read it.", since: 2 } },
			{ accepted: { ...watch.accepted, sha: "b".repeat(64) } },
			{ change: { kind: "removed" } },
			{ done: { at: 2, why: "merged" } },
		] as Partial<WatchView>[])
			expect(standing({ ...watch, ...moved })).not.toBe(stood);
		// the change waiting, written again: the line was said of the one before
		const waiting = { ...watch, change: { kind: "changed", sha: "c".repeat(64) } } as WatchView;
		expect(standing({ ...waiting, change: { kind: "changed", sha: "d".repeat(64) } } as WatchView)).not.toBe(
			standing(waiting),
		);
	});

	it("holds through looks that fail again in a row, as only their newest try moves", () => {
		const failing = { ...watch, failed: { at: 2, why: "GitHub refused to read it.", since: 2 } } as WatchView;
		expect(standing({ ...failing, failed: { at: 9, why: "GitHub refused to read it.", since: 2 } } as WatchView)).toBe(
			standing(failing),
		);
	});

	it("moves when it, or the change waiting, can no longer be read: that line is its own answer", () => {
		const why = "GitHub, as you connected it, can't read a workflow run.";
		expect(standing({ ...watch, unreadable: why } as WatchView)).not.toBe(standing(watch));
		const waiting = { ...watch, change: { kind: "changed", sha: "c".repeat(64) } } as WatchView;
		expect(
			standing({ ...waiting, change: { kind: "changed", sha: "c".repeat(64), unreadable: why } } as WatchView),
		).not.toBe(standing(waiting));
	});

	it("is on each row, so the row's line goes by the same rule as the detail's", () => {
		expect(watchRows([watch], "mara", 10)[0]?.stands).toBe(standing(watch));
	});
});

describe("following from an object's card", () => {
	it("says the daemon's refusal on the card, and the next try clears it", async () => {
		await refusedThenCleared(`follow ${PR}`, FOLLOW, () => followFrom("mara", PR)("merged"));
	});

	it("ties the card's line to its menu's button, which keeps the focus while it goes", () => {
		const act = { id: "f1", problem: `Couldn't follow it. ${said}`, run: () => {} };
		const markup = renderToStaticMarkup(
			createElement(ObjectMenu, {
				name: "PR",
				details: [],
				follow: { ends: ["merged"], onFollow: followFrom("mara", PR), act },
			}),
		);
		expect(described(markup).by).toEqual(["f1"]);
		const going = renderToStaticMarkup(
			createElement(ObjectMenu, {
				name: "PR",
				details: [],
				follow: { ends: ["merged"], onFollow: followFrom("mara", PR), act: { id: "f1", busy: FOLLOW, run: () => {} } },
			}),
		);
		expect(going).toMatch(/aria-disabled="true" aria-busy="true"/);
		expect(going).not.toMatch(/disabled=""/);
	});
});
