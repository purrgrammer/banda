/**
 * Following from a watch's card and its panel row: the daemon's refusal (the first look failed, a 502 in its words)
 * reaches the card that asked, which says it beside its buttons; what it answered shows at once; nothing is told of an
 * answer it never gave.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WatchView } from "../../../src/server/api.ts";

// the request module reads the page's address for its token as it loads
vi.hoisted(() => {
	Object.assign(globalThis, { location: { hash: "#token=t", pathname: "/", search: "" } });
	Object.assign(globalThis, { history: { replaceState: () => {} }, addEventListener: () => {} });
});

const shown = vi.hoisted(() => vi.fn());
vi.mock("../lib/shell.ts", () => ({ showWatching: shown }));
const UNREADABLE = 'it could not be read: GitHub here has no "actions get" tool, so a workflow run cannot be followed';
vi.mock("../lib/transport.ts", () => ({
	pickTransport: () => ({
		identified: false,
		request: async (path: string) => {
			const json = (status: number, body: unknown) =>
				new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
			// the daemon: a first look that failed refuses in its words; one fault of its own is a 500
			if (path === "/api/watches/mara%2Frun/accept") return json(502, { error: UNREADABLE });
			if (path === "/api/watches/mara%2Ffault/accept")
				return json(500, { error: "Cannot read properties of undefined" });
			// something between the page and the daemon (a relay) that answered without the daemon's words
			if (path === "/api/watches/mara%2Frelay/accept") return new Response("Bad Gateway", { status: 502 });
			return json(200, { control: {}, watches: [] });
		},
		stream: async () => new Response(null, { status: 200 }),
	}),
}));

import { answer } from "../chat/Act.tsx";
import { watchActions, watchRows } from "./watches.tsx";

afterEach(() => shown.mockClear());

/** A watch the agent asked for, waiting for the owner. */
const asked = (id: string): WatchView =>
	({
		id,
		agent: "mara",
		change: { kind: "added", sha: "s1", asked: true, watch: { object: "https://github.com/a/b/actions/runs/1" } },
	}) as unknown as WatchView;

/** What the card that asked says, as the owner presses its button. */
const said = async (run: () => unknown) => {
	let last: { busy?: string; problem?: string } = {};
	answer("follow it", run, (acted) => {
		last = acted;
	});
	await vi.waitFor(() => expect(last.busy).toBeUndefined());
	return last.problem;
};

describe("allowing a watch whose first look fails", () => {
	it("is said on the card in the daemon's words, and nothing is shown as done", async () => {
		expect(await said(() => watchActions.allow("mara%2Frun", "s1"))).toBe(
			`Couldn't follow it. I${UNREADABLE.slice(1)}`,
		);
		expect(shown).not.toHaveBeenCalled();
	});

	it("reaches the panel's row the same way: its answer is the daemon's, refusal and all", async () => {
		const [row] = watchRows([asked("mara%2Frun")], "mara", 0);
		expect(row?.waiting).toBe("set up");
		expect(row?.sha).toBe("s1");
		expect(await said(() => row?.onAllow?.())).toBe(`Couldn't follow it. I${UNREADABLE.slice(1)}`);
	});

	it("never says the daemon's own fault in its words, nor names an answer without words by its status", async () => {
		const fault = "Couldn't follow it. banda on this computer hit a problem. Try again in a moment.";
		expect(await said(() => watchActions.allow("mara%2Ffault", "s1"))).toBe(fault);
		expect(await said(() => watchActions.allow("mara%2Frelay", "s1"))).toBe(fault);
	});

	it("shows what the daemon answered when it holds, and says nothing", async () => {
		expect(await said(() => watchActions.allow("mara%2Fok", "s1"))).toBeUndefined();
		expect(shown).toHaveBeenCalledWith({ control: {}, watches: [] });
	});
});
