/**
 * A routine's id is the store's: minted once, on its record, which alone says where its file
 * is. Nothing reads a folder, a name or an agent out of an id, so where routine files live can change and no id does.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRegistry, type Harness } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vitest";
import { openBox } from "../src/box/box.ts";
import { Accepted, shaOf } from "../src/core/agents.ts";
import { acceptedRoutine, MINTED, Routines } from "../src/core/routines.ts";
import { context, openStore } from "../src/core/store.ts";
import type { Workspace } from "../src/server/agents.ts";
import { BadRequest } from "../src/server/http.ts";
import { accept, changeRoutine, control, createRoutine, decline, remove, routines } from "../src/server/routines.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome } from "./helpers.ts";

const CURRO_FILE = "---\nname: Curro\ndescription: Drafts summaries\n---\nCurro.\n";
const TEA = "---\ndescription: Tea time\nevery: 1d\n---\nTea.\n";

let harness: Harness | undefined;
afterEach(async () => {
	await harness?.close(context);
	harness = undefined;
});

/** A store and a box on a throwaway home (or `home`, as it is), Curro in effect; the box's files written as given. */
async function opened(files: { [path: string]: string } = {}, home?: string) {
	home ??= await tempHome();
	const box = openBox(hostBox(home), () => {});
	const store = await openStore(home, { models: echoModels().models, registry: createRegistry() });
	harness = store;
	const workspace: Workspace = { env: () => box.env(), root: box.workspace, tools: () => [], known: () => true };
	await store.commit(async (tx) => {
		(await tx.doc(Accepted)).files["agents/curro.md"] = { sha: shaOf(CURRO_FILE), text: CURRO_FILE, at: 0 };
	}, context);
	for (const [path, text] of Object.entries(files)) {
		await mkdir(join(box.workspace, path, ".."), { recursive: true });
		await writeFile(join(box.workspace, path), text);
	}
	return { home, box, workspace, store };
}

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

describe("a routine's id", () => {
	it("is what the store holds for its file, wherever that file is: a file in another folder keeps the id", async () => {
		// a routine known as curro/tea whose file the store says is the shared routines/tea.md, as after a change of
		// where routine files live: its id is still the one every client and every stored fact names it by
		const s = await opened({ "routines/tea.md": TEA });
		await s.store.commit(async (tx) => {
			(await tx.doc(Accepted)).files["routines/tea.md"] = { sha: shaOf(TEA), text: TEA, at: 0 };
			(await tx.doc(Routines)).routines["curro/tea"] = { path: "routines/tea.md", agent: "curro" };
		}, context);
		const views = await routines(s.store, s.workspace, 0);
		expect(views.map((view) => view.id)).toEqual(["curro/tea"]);
		expect(views[0]).toMatchObject({ name: "tea", agent: "curro", shared: true, state: "active" });
	});

	it("names no workspace path built from it: a view, a refusal and a write go by the record's file alone", async () => {
		const s = await opened({ "routines/tea.md": TEA });
		const changed = TEA.replace("Tea.", "Green tea.");
		await s.store.commit(async (tx) => {
			(await tx.doc(Accepted)).files["routines/tea.md"] = { sha: shaOf(TEA), text: TEA, at: 0 };
			(await tx.doc(Routines)).routines["curro/tea"] = { path: "routines/tea.md", agent: "curro" };
		}, context);
		const said: string[] = [];
		// the owner's edit is written where the record says the file is
		await changeRoutine(s.store, s.workspace, reconcile, "curro/tea", { ask: "Green tea." }, shaOf(TEA), 1);
		expect(await readFile(join(s.box.workspace, "routines/tea.md"), "utf8")).toBe(changed);
		// the box changes it and the card is stale; then the change is declined, and what is in effect written back
		await writeFile(join(s.box.workspace, "routines/tea.md"), TEA);
		said.push(await refusal(() => accept(s.store, s.workspace, reconcile, "curro/tea", "0".repeat(64), 2)));
		expect(said[0]).toBe("409 routines/tea.md changed since you saw it: look again");
		await decline(s.store, s.workspace, "curro/tea");
		expect(await readFile(join(s.box.workspace, "routines/tea.md"), "utf8")).toBe(changed);
		// its file gone from the box, a removal waits; allowed while the file is back, it is refused
		await rm(join(s.box.workspace, "routines/tea.md"));
		said.push(JSON.stringify(await routines(s.store, s.workspace, 3)));
		await writeFile(join(s.box.workspace, "routines/tea.md"), changed);
		said.push(await refusal(() => accept(s.store, s.workspace, reconcile, "curro/tea", null, 3)));
		// a file that cannot be read says so in its view
		await writeFile(join(s.box.workspace, "routines/tea.md"), Buffer.from([0xff, 0xfe, 0xfd]));
		said.push(JSON.stringify(await control(s.store, s.workspace, 4)));
		expect(said.join("\n")).toContain("routines/tea.md");
		// the place its id would have named is never said, and never made
		expect(said.join("\n")).not.toContain("agents/curro/routines");
		expect(existsSync(join(s.box.workspace, "agents", "curro", "routines"))).toBe(false);
	});

	it("is minted for a file that appears in the box: no folder, agent or name is part of it, and it is kept", async () => {
		const s = await opened({ "agents/curro/routines/oolong.md": TEA, "routines/oolong.md": TEA });
		expect(await records(s.store)).toEqual({});
		const views = await routines(s.store, s.workspace, 0);
		expect(views.map((view) => [view.name, view.agent, view.shared === true])).toEqual([
			["oolong", "curro", false],
			["oolong", "sancho", true],
		]);
		const [own = "", shared = ""] = views.map((view) => view.id);
		expect(own).not.toBe(shared);
		// the pattern's alphabet has no "o" and no "/", so an id it accepts holds neither name, nor an agent, nor a path;
		// that one is not worked out from them either is below: the same file written again gets another
		for (const id of [own, shared]) expect(id).toMatch(MINTED);
		// the record is the one place that joins the id to the file
		expect(await records(s.store)).toEqual({
			[own]: { path: "agents/curro/routines/oolong.md" },
			[shared]: { path: "routines/oolong.md" },
		});
		// read again, and after a restart, each is the routine it was
		expect((await routines(s.store, s.workspace, 0)).map((view) => view.id)).toEqual([own, shared]);
		await s.store.close(context);
		const again = await openStore(s.home, { models: echoModels().models, registry: createRegistry() });
		harness = again;
		expect((await routines(again, s.workspace, 0)).map((view) => view.id)).toEqual([own, shared]);
		// removed from the box before the owner allowed it, its record goes with it; written again at its path, it is a
		// new file, with an id of its own
		await rm(join(s.box.workspace, "routines/oolong.md"));
		expect((await routines(again, s.workspace, 0)).map((view) => view.id)).toEqual([own]);
		expect(Object.keys(await records(again))).toEqual([own]);
		await writeFile(join(s.box.workspace, "routines/oolong.md"), TEA);
		const back = (await routines(again, s.workspace, 0)).map((view) => view.id);
		expect(back).toHaveLength(2);
		expect(back).not.toContain(shared);
		// moved by hand, it is a new one
		await mkdir(join(s.box.workspace, "agents/sancho/routines"), { recursive: true });
		await writeFile(join(s.box.workspace, "agents/sancho/routines/oolong.md"), TEA);
		const ids = (await routines(again, s.workspace, 0)).map((view) => view.id);
		expect(ids).toHaveLength(3);
		expect(new Set([...ids, ...back]).size).toBe(3);
	});

	it("is one, whoever finds a new file first: readers at once mint it once", async () => {
		const s = await opened({ "agents/curro/routines/tea.md": TEA, "routines/brief.md": TEA });
		const found = await Promise.all(Array.from({ length: 8 }, () => routines(s.store, s.workspace, 0)));
		const ids = found.map((views) => views.map((view) => view.id));
		for (const each of ids) expect(each).toEqual(ids[0]);
		expect(Object.keys(await records(s.store)).sort()).toEqual([...(ids[0] ?? [])].sort());
		expect(ids[0]).toHaveLength(2);
	});

	it("is minted for a routine the owner makes, in the commit that makes it, and answered with its name", async () => {
		const s = await opened();
		const made = await createRoutine(
			s.store,
			s.workspace,
			reconcile,
			{ agent: "curro", description: "Tea time", when: "every 1d", ask: "Tea." },
			1,
		);
		expect(made.name).toBe("tea-time");
		// no "-", "o" or "/" is in the pattern's alphabet, so neither the name nor the agent nor the path is in the id
		expect(made.id).toMatch(MINTED);
		expect(await records(s.store)).toEqual({
			[made.id]: { path: "agents/curro/routines/tea-time.md", agent: "curro" },
		});
		expect(await routines(s.store, s.workspace, 1)).toEqual([
			expect.objectContaining({ id: made.id, name: "tea-time", agent: "curro", state: "active" }),
		]);
	});

	it("says a routine the owner took out of effect by its id, beside the files by path", async () => {
		const s = await opened({ "routines/tea.md": TEA });
		const [view] = await routines(s.store, s.workspace, 0);
		const id = view?.id ?? "";
		await accept(s.store, s.workspace, reconcile, id, shaOf(TEA), 1);
		expect((await control(s.store, s.workspace, 2)).routinesRemoved).toEqual({});
		// the box removes it, and the owner allows the removal
		await rm(join(s.box.workspace, "routines/tea.md"));
		await accept(s.store, s.workspace, reconcile, id, null, 3);
		const after = await control(s.store, s.workspace, 4);
		expect(after.routines).toEqual([]);
		expect(after.removed).toEqual({ "routines/tea.md": 3 });
		expect(after.routinesRemoved).toEqual({ [id]: 3 });
	});

	it("is held only while its file is: files the box writes and removes leave no record behind", async () => {
		const s = await opened();
		await mkdir(join(s.box.workspace, "routines"), { recursive: true });
		for (let i = 0; i < 12; i++) {
			const path = `routines/x${i}.md`;
			// one that does not parse is shown too, with what is wrong with it, so the owner can decline it
			await writeFile(join(s.box.workspace, path), i % 2 === 0 ? TEA : "no routine at all");
			const [view] = await routines(s.store, s.workspace, 0);
			expect(view?.change).toMatchObject(
				i % 2 === 0 ? { kind: "added" } : { kind: "added", errors: expect.any(Array) },
			);
			await rm(join(s.box.workspace, path));
		}
		expect(await routines(s.store, s.workspace, 0)).toEqual([]);
		expect(await records(s.store)).toEqual({});
		// a record holding more than its file's place stays: an agent's write says whose it is, whatever the box does
		await s.store.commit(async (tx) => {
			(await tx.doc(Routines)).routines.written = { path: "routines/brief.md", agent: "curro" };
		}, context);
		await routines(s.store, s.workspace, 0);
		expect(Object.keys(await records(s.store))).toEqual(["written"]);
	});

	for (const how of ["removed by the owner", "its removal allowed"] as const)
		it(`is never a later file's once ${how}: the file written again at its place starts with nothing of it`, async () => {
			const s = await opened({ "routines/tea.md": TEA });
			const [first] = await routines(s.store, s.workspace, 0);
			const old = first?.id ?? "";
			await accept(s.store, s.workspace, reconcile, old, shaOf(TEA), 1);
			// what the removed one held: whose it was, a pause, its runs
			await s.store.commit(async (tx) => {
				Object.assign((await tx.doc(Routines)).routines[old] ?? {}, {
					agent: "curro",
					paused: "owner",
					runs: [{ at: 1 }],
				});
			}, context);
			expect((await routines(s.store, s.workspace, 1))[0]).toMatchObject({ id: old, agent: "curro", paused: "owner" });
			if (how === "removed by the owner") await remove(s.store, s.workspace, reconcile, old, 2);
			else {
				await rm(join(s.box.workspace, "routines/tea.md"));
				await accept(s.store, s.workspace, reconcile, old, null, 2);
			}
			// its record stays, for what is under its id, marked removed
			expect((await records(s.store))[old]).toMatchObject({ path: "routines/tea.md", gone: 2, runs: [{ at: 1 }] });
			expect(await routines(s.store, s.workspace, 3)).toEqual([]);
			await writeFile(join(s.box.workspace, "routines/tea.md"), TEA);
			const [again] = await routines(s.store, s.workspace, 3);
			expect(again?.id).toMatch(MINTED);
			expect(again?.id).not.toBe(old);
			expect(again).toMatchObject({ state: "allow", change: { kind: "added" } });
			expect(again?.agent).not.toBe("curro");
			expect(again?.paused).toBeUndefined();
			expect((await records(s.store))[again?.id ?? ""]).toEqual({ path: "routines/tea.md" });
			// the removed id is no routine to act on: nothing done under it reaches the new file
			expect(await refusal(() => accept(s.store, s.workspace, reconcile, old, shaOf(TEA), 4))).toMatch(/^404 /);
			expect(await refusal(() => decline(s.store, s.workspace, old))).toMatch(/^404 /);
			expect(await readFile(join(s.box.workspace, "routines/tea.md"), "utf8")).toBe(TEA);
			// the new one allowed, its file in effect at the removed one's place: the removed id runs nothing of it, and
			// only it is said to be removed, when it was
			await accept(s.store, s.workspace, reconcile, again?.id ?? "", shaOf(TEA), 5);
			const ran = await s.store.commit(
				async (tx) => [await acceptedRoutine(tx, old), await acceptedRoutine(tx, again?.id ?? "")],
				context,
			);
			expect(ran[0]).toBeUndefined();
			expect(ran[1]).toMatchObject({ sha: shaOf(TEA) });
			expect((await control(s.store, s.workspace, 6)).routinesRemoved).toEqual({ [old]: 2 });
		});

	for (const how of ["removed by the owner", "its removal allowed"] as const)
		it(`is never a later file's once ${how} by a build before \`gone\`: the upgrade marks it removed`, async () => {
			// a home of format 7 as such a build left it: the record of a routine once in effect (its `sha`), with no
			// `gone` and nothing in effect at its path; allowing the box's removal also kept when
			const home = await tempHome();
			const old = "rbcdefghjkm";
			const before = await openStore(home, { models: echoModels().models, registry: createRegistry() });
			await before.commit(async (tx) => {
				(await tx.doc(Routines)).routines[old] = {
					path: "routines/tea.md",
					agent: "curro",
					since: 1,
					sha: shaOf(TEA),
					paused: "owner",
					runs: [{ at: 1 }],
				};
				if (how === "its removal allowed") (await tx.doc(Accepted)).removed = { "routines/tea.md": 2 };
			}, context);
			await before.close(context);
			await writeFile(join(home, "format"), "7\n");
			const upgraded = Date.now();
			const s = await opened({ "routines/tea.md": TEA }, home);
			const [again] = await routines(s.store, s.workspace, 3);
			expect(again?.id).toMatch(MINTED);
			expect(again?.id).not.toBe(old);
			expect(again).toMatchObject({ state: "allow", change: { kind: "added" } });
			expect(again?.paused).toBeUndefined();
			const { gone } = (await records(s.store))[old] ?? {};
			if (how === "its removal allowed") expect(gone).toBe(2);
			else expect(gone).toBeGreaterThanOrEqual(upgraded);
			expect(await refusal(() => accept(s.store, s.workspace, reconcile, old, shaOf(TEA), 4))).toMatch(/^404 /);
		});

	it("says a routine a build before `gone` removed by its file's removal, while nothing is in effect there", async () => {
		const s = await opened();
		await s.store.commit(async (tx) => {
			(await tx.doc(Routines)).routines["curro/tea"] = { path: "agents/curro/routines/tea.md", agent: "curro" };
			(await tx.doc(Accepted)).removed = { "agents/curro/routines/tea.md": 7 };
		}, context);
		expect((await control(s.store, s.workspace, 8)).routinesRemoved).toEqual({ "curro/tea": 7 });
	});
});
