/**
 * A routine renamed or moved in the box is a new routine unless the owner allows it as a move (DESIGN.md "Routines"):
 * then it keeps its id, and with it its runs, its allowed versions and its pause.
 */
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRegistry, type Harness } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vitest";
import { openBox } from "../src/box/box.ts";
import { Accepted, shaOf } from "../src/core/agents.ts";
import { Routines } from "../src/core/routines.ts";
import { context, openStore } from "../src/core/store.ts";
import type { Workspace } from "../src/server/agents.ts";
import { BadRequest } from "../src/server/http.ts";
import { accept, control, move, routines } from "../src/server/routines.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome } from "./helpers.ts";

const CURRO_FILE = "---\nname: Curro\ndescription: Drafts summaries\n---\nCurro.\n";
const TEA = "---\ndescription: Tea time\nevery: 1d\n---\nTea.\n";
const OLD = "agents/curro/routines/tea.md";
const NEW = "agents/curro/routines/tea-time.md";

let harness: Harness | undefined;
afterEach(async () => {
	await harness?.close(context);
	harness = undefined;
});

const reconcile = async () => {};
const records = async (store: Harness) => (await store.snapshot(Routines, context))?.routines ?? {};
/** What a refusal says. */
const refusal = async (run: () => Promise<unknown>) => {
	try {
		await run();
	} catch (error) {
		if (error instanceof BadRequest) return `${error.status} ${error.message}`;
		throw error;
	}
	throw new Error("not refused");
};

/** A store and a box on a throwaway home, Curro in effect, and Curro's routine `tea` allowed, run once and paused. */
async function opened() {
	const home = await tempHome();
	const box = openBox(hostBox(home), () => {});
	const store = await openStore(home, { models: echoModels().models, registry: createRegistry() });
	harness = store;
	const workspace: Workspace = { env: () => box.env(), root: box.workspace, tools: () => [], known: () => true };
	await store.commit(async (tx) => {
		(await tx.doc(Accepted)).files["agents/curro.md"] = { sha: shaOf(CURRO_FILE), text: CURRO_FILE, at: 0 };
	}, context);
	await mkdir(join(box.workspace, "agents/curro/routines"), { recursive: true });
	await writeFile(join(box.workspace, OLD), TEA);
	const id = (await routines(store, workspace, 0))[0]?.id ?? "";
	await accept(store, workspace, reconcile, id, shaOf(TEA), 1);
	await store.commit(async (tx) => {
		const record = (await tx.doc(Routines)).routines[id];
		if (record === undefined) throw new Error("no record");
		record.runs = [{ at: 2, due: 2 }];
		record.paused = "owner";
	}, context);
	return { home, box, workspace, store, id };
}

/** The box's file of the routine moved from `from` to `to`, as an agent's `mv` does. */
const mv = (s: { box: { workspace: string } }, from = OLD, to = NEW) =>
	rename(join(s.box.workspace, from), join(s.box.workspace, to));

describe("a routine moved in the box", () => {
	it("keeps its id, its runs, its allowed versions and its pause once the owner allows the move", async () => {
		const s = await opened();
		await mv(s);
		const views = await routines(s.store, s.workspace, 3);
		const moved = views.find((view) => view.id !== s.id);
		expect(moved?.change?.kind).toBe("added");
		await move(s.store, s.workspace, reconcile, s.id, moved?.id ?? "", shaOf(TEA), 4);
		const after = await routines(s.store, s.workspace, 5);
		expect(after.map((view) => [view.id, view.name, view.change])).toEqual([[s.id, "tea-time", undefined]]);
		const record = (await records(s.store))[s.id];
		expect(record).toMatchObject({ path: NEW, runs: [{ at: 2, due: 2 }], paused: "owner", allowed: [shaOf(TEA)] });
	});

	it("shows as the old routine moved, while an older app's two cards stay as they were", async () => {
		const s = await opened();
		await mv(s);
		const views = await routines(s.store, s.workspace, 3);
		const moved = views.find((view) => view.id !== s.id);
		expect(views.map((view) => [view.id === s.id ? "old" : "new", view.change?.kind, view.moves])).toEqual([
			["old", "removed", undefined],
			["new", "added", s.id],
		]);
		expect(moved?.state).toBe("allow");
	});

	it("allows an edit made with the move as any change: what runs is the box's file at its new place", async () => {
		const s = await opened();
		await mv(s);
		const green = TEA.replace("Tea.", "Green tea.");
		await writeFile(join(s.box.workspace, NEW), green);
		const moved = (await routines(s.store, s.workspace, 3)).find((view) => view.id !== s.id);
		expect(moved?.moves).toBe(s.id);
		await move(s.store, s.workspace, reconcile, s.id, moved?.id ?? "", shaOf(green), 4);
		const accepted = await s.store.snapshot(Accepted, context);
		expect(accepted?.files[NEW]?.text).toBe(green);
		expect(accepted?.files[OLD]).toBeUndefined();
		expect(accepted?.removed?.[OLD]).toBe(4);
		expect(Object.keys(await records(s.store))).toEqual([s.id]);
		expect((await records(s.store))[s.id]?.allowed).toEqual([shaOf(TEA), shaOf(green)]);
		const activity = (await control(s.store, s.workspace, 5)).activity;
		expect(activity[0]).toMatchObject({ routine: s.id, what: "You moved it" });
	});

	it("is refused, 409, for a hash other than the box's file, and for a box changed since: nothing changes", async () => {
		const s = await opened();
		await mv(s);
		const moved = (await routines(s.store, s.workspace, 3)).find((view) => view.id !== s.id)?.id ?? "";
		const before = [await records(s.store), await s.store.snapshot(Accepted, context)];
		expect(await refusal(() => move(s.store, s.workspace, reconcile, s.id, moved, "0".repeat(64), 4))).toBe(
			`409 ${NEW} changed since you saw it: look again`,
		);
		// the old file is back: the new one is no move of it now
		await writeFile(join(s.box.workspace, OLD), TEA);
		expect(await refusal(() => move(s.store, s.workspace, reconcile, s.id, moved, shaOf(TEA), 4))).toBe(
			"409 it is no longer a move of this routine: look again",
		);
		expect([await records(s.store), await s.store.snapshot(Accepted, context)]).toEqual(before);
	});
});

describe("a new file in the box is no move", () => {
	/** Which routine each view says it moves, by whether it is the old one. */
	const shown = async (s: Awaited<ReturnType<typeof opened>>) =>
		(await routines(s.store, s.workspace, 3)).map((view) => [view.id === s.id, view.change?.kind, view.moves]);

	it("while the old routine's file is still in the box", async () => {
		const s = await opened();
		await writeFile(join(s.box.workspace, NEW), TEA);
		expect(await shown(s)).toEqual([
			[true, undefined, undefined],
			[false, "added", undefined],
		]);
	});

	it("when its place holds a routine in effect", async () => {
		const s = await opened();
		const other = TEA.replace("Tea.", "Other tea.");
		await writeFile(join(s.box.workspace, NEW), other);
		const id = (await routines(s.store, s.workspace, 2)).find((view) => view.id !== s.id)?.id ?? "";
		await accept(s.store, s.workspace, reconcile, id, shaOf(other), 2);
		await rm(join(s.box.workspace, OLD));
		await writeFile(join(s.box.workspace, NEW), TEA);
		expect(await shown(s)).toEqual([
			[true, "removed", undefined],
			[false, "changed", undefined],
		]);
	});

	it("when it does not parse", async () => {
		const s = await opened();
		await mv(s);
		await writeFile(join(s.box.workspace, NEW), "---\ndescription: Tea time\n---\nTea.\n");
		expect((await shown(s)).map(([old, , moves]) => [old, moves])).toEqual([
			[true, undefined],
			[false, undefined],
		]);
	});

	it("when the store knows its routine beyond its place", async () => {
		const s = await opened();
		await mv(s);
		const id = (await routines(s.store, s.workspace, 3)).find((view) => view.id !== s.id)?.id ?? "";
		await s.store.commit(async (tx) => {
			const record = (await tx.doc(Routines)).routines[id];
			if (record !== undefined) record.runs = [{ at: 1 }];
		}, context);
		expect(await shown(s)).toEqual([
			[true, "removed", undefined],
			[false, "added", undefined],
		]);
	});

	it("when it would run as another agent", async () => {
		const s = await opened();
		await mkdir(join(s.box.workspace, "agents/sancho/routines"), { recursive: true });
		await mv(s, OLD, "agents/sancho/routines/tea.md");
		const views = await routines(s.store, s.workspace, 3);
		expect(views.map((view) => [view.agent, view.change?.kind, view.moves])).toEqual([
			["curro", "removed", undefined],
			["sancho", "added", undefined],
		]);
	});

	it("when it could be either of two moves", async () => {
		const s = await opened();
		await mv(s);
		await writeFile(join(s.box.workspace, "agents/curro/routines/tea-too.md"), TEA);
		expect((await shown(s)).map(([, kind, moves]) => [kind, moves])).toEqual([
			["removed", undefined],
			["added", undefined],
			["added", undefined],
		]);
	});

	it("when it could be the move of either of two routines", async () => {
		const s = await opened();
		const coffee = TEA.replace("Tea", "Coffee");
		await writeFile(join(s.box.workspace, "agents/curro/routines/coffee.md"), coffee);
		const id = (await routines(s.store, s.workspace, 2)).find((view) => view.id !== s.id)?.id ?? "";
		await accept(s.store, s.workspace, reconcile, id, shaOf(coffee), 2);
		await rm(join(s.box.workspace, "agents/curro/routines/coffee.md"));
		await mv(s);
		const views = await routines(s.store, s.workspace, 3);
		expect(views.map((view) => [view.change?.kind, view.moves])).toEqual([
			["removed", undefined],
			["removed", undefined],
			["added", undefined],
		]);
	});
});
