/**
 * A watch's id is the store's: minted once, on its record, which alone says where its file is.
 * Nothing reads a folder, a name or an agent out of an id, so where watch files live can change and no id does.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRegistry, defineDoc, type Harness, type JsonObject } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vitest";
import { openBox } from "../src/box/box.ts";
import { Accepted, shaOf } from "../src/core/agents.ts";
import { context, openStore } from "../src/core/store.ts";
import { acceptedWatch, type Looked, MINTED_WATCH, Watches } from "../src/core/watches.ts";
import type { Workspace } from "../src/server/agents.ts";
import { BadRequest } from "../src/server/http.ts";
import { control } from "../src/server/routines.ts";
import { accept, changeWatch, decline, remove, requested, watches } from "../src/server/watches.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome } from "./helpers.ts";

const CURRO_FILE = "---\nname: Curro\ndescription: Drafts summaries\n---\nCurro.\n";
const PR = "---\nobject: https://github.com/o/r/pull/1\n---\nTell me when it changes.\n";

/** Watches as a build at format 7 stored them: version 1. */
const StoredAt7 = defineDoc<{ watches: { [id: string]: JsonObject } }>({
	kind: "banda.watches",
	version: 1,
	scope: "session",
	initial: () => ({ watches: {} }),
	checkpointWhen: () => true,
});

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
const baseline = async (): Promise<Looked> => ({ outcome: "baseline" });
const records = async (store: Harness) => (await store.snapshot(Watches, context))?.watches ?? {};
/** What a refusal says. */
const refusal = async (run: () => unknown) => {
	try {
		await run();
	} catch (error) {
		if (error instanceof BadRequest) return `${error.status} ${error.message}`;
		throw error;
	}
	throw new Error("not refused");
};

describe("a watch's id", () => {
	it("is what the store holds for its file, wherever that file is: a file in another folder keeps the id", async () => {
		// a watch known as curro/tea whose file the store says is the shared watches/tea.md, as after a change of where
		// watch files live: its id is still the one every client and every stored fact names it by
		const s = await opened({ "watches/tea.md": PR });
		await s.store.commit(async (tx) => {
			(await tx.doc(Accepted)).files["watches/tea.md"] = { sha: shaOf(PR), text: PR, at: 0 };
			(await tx.doc(Watches)).watches["curro/tea"] = { path: "watches/tea.md", agent: "curro" };
		}, context);
		const views = await watches(s.store, s.workspace, context);
		expect(views.map((view) => view.id)).toEqual(["curro/tea"]);
		expect(views[0]).toMatchObject({ name: "tea", agent: "curro", shared: true });
	});

	it("names no workspace path built from it: a view, a refusal and a write go by the record's file alone", async () => {
		const s = await opened({ "watches/tea.md": PR });
		const changed = PR.replace("Tell me", "Tell me at once");
		await s.store.commit(async (tx) => {
			(await tx.doc(Accepted)).files["watches/tea.md"] = { sha: shaOf(PR), text: PR, at: 0 };
			(await tx.doc(Watches)).watches["curro/tea"] = { path: "watches/tea.md", agent: "curro" };
		}, context);
		const said: string[] = [];
		// the owner's edit is written where the record says the file is
		await changeWatch(
			s.store,
			s.workspace,
			reconcile,
			"curro/tea",
			{ ask: "Tell me at once when it changes." },
			shaOf(PR),
			1,
		);
		expect(await readFile(join(s.box.workspace, "watches/tea.md"), "utf8")).toBe(changed);
		// the box changes it and the card is stale; then the change is declined, and what is in effect written back
		await writeFile(join(s.box.workspace, "watches/tea.md"), PR);
		said.push(await refusal(() => accept(s.store, s.workspace, reconcile, baseline, "curro/tea", "0".repeat(64), 2)));
		expect(said[0]).toBe("409 watches/tea.md changed since you saw it: look again");
		await decline(s.store, s.workspace, "curro/tea");
		expect(await readFile(join(s.box.workspace, "watches/tea.md"), "utf8")).toBe(changed);
		// its file gone from the box, a removal waits; allowed while the file is back, it is refused
		await rm(join(s.box.workspace, "watches/tea.md"));
		said.push(JSON.stringify(await watches(s.store, s.workspace, context)));
		await writeFile(join(s.box.workspace, "watches/tea.md"), changed);
		said.push(await refusal(() => accept(s.store, s.workspace, reconcile, baseline, "curro/tea", null, 3)));
		// a file that cannot be read says so in its view
		await writeFile(join(s.box.workspace, "watches/tea.md"), Buffer.from([0xff, 0xfe, 0xfd]));
		said.push(JSON.stringify(await watches(s.store, s.workspace, context)));
		said.push(JSON.stringify(await control(s.store, s.workspace, 4)));
		expect(said.join("\n")).toContain("watches/tea.md");
		// the place its id would have named is never said, and never made
		expect(said.join("\n")).not.toContain("agents/curro/watches");
		expect(existsSync(join(s.box.workspace, "agents", "curro", "watches"))).toBe(false);
	});

	it("is minted for a file that appears in the box: no folder, agent or name is part of it, and it is kept", async () => {
		const s = await opened({ "agents/curro/watches/oolong.md": PR, "watches/oolong.md": PR });
		expect(await records(s.store)).toEqual({});
		const views = await watches(s.store, s.workspace, context);
		expect(views.map((view) => [view.name, view.agent, view.shared === true, view.path])).toEqual([
			["oolong", "curro", false, "agents/curro/watches/oolong.md"],
			["oolong", "sancho", true, "watches/oolong.md"],
		]);
		const [own = "", shared = ""] = views.map((view) => view.id);
		expect(own).not.toBe(shared);
		// the pattern's alphabet has no "o" and no "/", so an id it accepts holds neither name, nor an agent, nor a path;
		// that one is not worked out from them either is below: the same file written again gets another
		for (const id of [own, shared]) expect(id).toMatch(MINTED_WATCH);
		// the record is the one place that joins the id to the file
		expect(await records(s.store)).toEqual({
			[own]: { path: "agents/curro/watches/oolong.md" },
			[shared]: { path: "watches/oolong.md" },
		});
		const ids = async (store: Harness) => (await watches(store, s.workspace, context)).map((view) => view.id);
		// read again, and after a restart, each is the watch it was
		expect(await ids(s.store)).toEqual([own, shared]);
		await s.store.close(context);
		const again = await openStore(s.home, { models: echoModels().models, registry: createRegistry() });
		harness = again;
		expect(await ids(again)).toEqual([own, shared]);
		// removed from the box before the owner allowed it, its record goes with it; written again at its path, it is a
		// new file, with an id of its own
		await rm(join(s.box.workspace, "watches/oolong.md"));
		expect(await ids(again)).toEqual([own]);
		await writeFile(join(s.box.workspace, "watches/oolong.md"), PR);
		const back = await ids(again);
		expect(back).toHaveLength(2);
		expect(back).not.toContain(shared);
		// moved by hand, it is a new one
		await mkdir(join(s.box.workspace, "agents/sancho/watches"), { recursive: true });
		await writeFile(join(s.box.workspace, "agents/sancho/watches/oolong.md"), PR);
		const moved = await ids(again);
		expect(moved).toHaveLength(3);
		expect(new Set([...moved, ...back]).size).toBe(3);
	});

	it("is one, whoever finds a new file first: readers at once mint it once", async () => {
		const s = await opened({ "agents/curro/watches/tea.md": PR, "watches/brief.md": PR });
		const found = await Promise.all(Array.from({ length: 8 }, () => watches(s.store, s.workspace, context)));
		const ids = found.map((views) => views.map((view) => view.id));
		for (const each of ids) expect(each).toEqual(ids[0]);
		expect(Object.keys(await records(s.store)).sort()).toEqual([...(ids[0] ?? [])].sort());
		expect(ids[0]).toHaveLength(2);
	});

	it("says a watch the owner took out of effect by its id, beside the files by path", async () => {
		const s = await opened({ "watches/tea.md": PR });
		const [view] = await watches(s.store, s.workspace, context);
		const id = view?.id ?? "";
		await accept(s.store, s.workspace, reconcile, baseline, id, shaOf(PR), 1);
		expect((await control(s.store, s.workspace, 2)).watchesRemoved).toEqual({});
		// the box removes it, and the owner allows the removal
		await rm(join(s.box.workspace, "watches/tea.md"));
		await accept(s.store, s.workspace, reconcile, baseline, id, null, 3);
		const after = await control(s.store, s.workspace, 4);
		expect(await watches(s.store, s.workspace, context)).toEqual([]);
		expect(after.removed).toEqual({ "watches/tea.md": 3 });
		expect(after.watchesRemoved).toEqual({ [id]: 3 });
	});

	it("is unknown, 404, when the store holds no watch under it: neither a name nor a place reaches one", async () => {
		const s = await opened({ "watches/tea.md": PR });
		await watches(s.store, s.workspace, context);
		for (const id of ["tea", "sancho/tea", "w2k9m4x7pqz"]) {
			expect(await refusal(() => accept(s.store, s.workspace, reconcile, baseline, id, shaOf(PR), 1))).toMatch(/^404/);
			expect(await refusal(() => decline(s.store, s.workspace, id))).toMatch(/^404/);
			expect(await refusal(() => remove(s.store, s.workspace, reconcile, id, 1))).toMatch(/^404/);
		}
		expect(existsSync(join(s.box.workspace, "watches/tea.md"))).toBe(true);
	});
});

describe("which watch a request means", () => {
	it("is its id in the path; a bare name from a client below API 1 is an older app's, refused, never guessed", () => {
		const minted = "w2k9m4x7pqz";
		expect(requested(minted, 1)).toBe(minted);
		expect(requested("curro/tea", 1)).toBe("curro/tea");
		expect(requested("tea", 1)).toBe("tea");
		// a minted id is no name an older app could have sent: it stands on its own
		expect(requested(minted, 0)).toBe(minted);
		// and so does `<agent>/<name>`, a form that app never sent
		expect(requested("curro/tea", 0)).toBe("curro/tea");
		// a bare name from a client that sends no API number, as v0.1.0: it may mean a shared watch or an agent's own
		const bare = (() => {
			try {
				requested("tea", 0);
			} catch (error) {
				return error as BadRequest;
			}
			return undefined;
		})();
		expect(bare).toBeInstanceOf(BadRequest);
		expect(bare?.status).toBe(400);
		expect(bare?.message).toMatch(/names a watch by its name alone, tea.*update the app/);
	});

	it("is held only while its file is: files the box writes and removes leave no record behind", async () => {
		const s = await opened();
		await mkdir(join(s.box.workspace, "watches"), { recursive: true });
		for (let i = 0; i < 12; i++) {
			const path = `watches/x${i}.md`;
			// one that does not parse is shown too, with what is wrong with it, so the owner can decline it
			await writeFile(join(s.box.workspace, path), i % 2 === 0 ? PR : "no watch at all");
			expect(await watches(s.store, s.workspace, context)).toHaveLength(1);
			await rm(join(s.box.workspace, path));
		}
		expect(await watches(s.store, s.workspace, context)).toEqual([]);
		expect(await records(s.store)).toEqual({});
		// a record holding more than its file's place stays: an agent's write says whose it is, whatever the box does
		await s.store.commit(async (tx) => {
			(await tx.doc(Watches)).watches.written = { path: "watches/pr.md", agent: "curro" };
		}, context);
		await watches(s.store, s.workspace, context);
		expect(Object.keys(await records(s.store))).toEqual(["written"]);
	});

	for (const how of ["removed by the owner", "its removal allowed"] as const)
		it(`is never a later file's once ${how}: the file written again at its place starts with nothing of it`, async () => {
			const s = await opened({ "watches/tea.md": PR });
			const [first] = await watches(s.store, s.workspace, context);
			const old = first?.id ?? "";
			await accept(s.store, s.workspace, reconcile, baseline, old, shaOf(PR), 1);
			// what the removed one held: whose it was, a pause
			await s.store.commit(async (tx) => {
				Object.assign((await tx.doc(Watches)).watches[old] ?? {}, { agent: "curro", paused: "owner" });
			}, context);
			expect((await watches(s.store, s.workspace, context))[0]).toMatchObject({ id: old, agent: "curro" });
			if (how === "removed by the owner") await remove(s.store, s.workspace, reconcile, old, 2);
			else {
				await rm(join(s.box.workspace, "watches/tea.md"));
				await accept(s.store, s.workspace, reconcile, baseline, old, null, 2);
			}
			expect((await records(s.store))[old]).toMatchObject({ path: "watches/tea.md", gone: 2, paused: "owner" });
			expect(await watches(s.store, s.workspace, context)).toEqual([]);
			await writeFile(join(s.box.workspace, "watches/tea.md"), PR);
			const [again] = await watches(s.store, s.workspace, context);
			expect(again?.id).toMatch(MINTED_WATCH);
			expect(again?.id).not.toBe(old);
			expect(again?.agent).not.toBe("curro");
			expect((await records(s.store))[again?.id ?? ""]).toEqual({ path: "watches/tea.md" });
			// the removed id is no watch to act on: nothing done under it reaches the new file
			expect(await refusal(() => accept(s.store, s.workspace, reconcile, baseline, old, shaOf(PR), 3))).toMatch(
				/^404 /,
			);
			expect(await refusal(() => decline(s.store, s.workspace, old))).toMatch(/^404 /);
			expect(await readFile(join(s.box.workspace, "watches/tea.md"), "utf8")).toBe(PR);
			// the new one allowed, its file in effect at the removed one's place: the removed id looks with nothing of it,
			// and only it is said to be removed, when it was
			await accept(s.store, s.workspace, reconcile, baseline, again?.id ?? "", shaOf(PR), 4);
			const looked = await s.store.commit(
				async (tx) => [await acceptedWatch(tx, old), await acceptedWatch(tx, again?.id ?? "")],
				context,
			);
			expect(looked[0]).toBeUndefined();
			expect(looked[1]).toMatchObject({ sha: shaOf(PR) });
			expect((await control(s.store, s.workspace, 5)).watchesRemoved).toEqual({ [old]: 2 });
		});

	for (const how of ["removed by the owner", "its removal allowed"] as const)
		it(`is never a later file's once ${how} by a build before \`gone\`: the upgrade marks it removed`, async () => {
			// a home of format 7 as such a build left it: the record of a watch once in effect (its `sha`), with no
			// `gone` and nothing in effect at its path; allowing the box's removal also kept when
			const home = await tempHome();
			const old = "wbcdefghjkm";
			const before = await openStore(home, { models: echoModels().models, registry: createRegistry() });
			await before.commit(async (tx) => {
				(await tx.doc(StoredAt7)).watches[old] = {
					path: "watches/tea.md",
					agent: "curro",
					since: 1,
					sha: shaOf(PR),
					paused: "owner",
				};
				if (how === "its removal allowed") (await tx.doc(Accepted)).removed = { "watches/tea.md": 2 };
			}, context);
			await before.close(context);
			await writeFile(join(home, "format"), "7\n");
			const upgraded = Date.now();
			const s = await opened({ "watches/tea.md": PR }, home);
			const [again] = await watches(s.store, s.workspace, context);
			expect(again?.id).toMatch(MINTED_WATCH);
			expect(again?.id).not.toBe(old);
			expect(again?.agent).not.toBe("curro");
			const { gone } = (await records(s.store))[old] ?? {};
			if (how === "its removal allowed") expect(gone).toBe(2);
			else expect(gone).toBeGreaterThanOrEqual(upgraded);
			expect(await refusal(() => accept(s.store, s.workspace, reconcile, baseline, old, shaOf(PR), 4))).toMatch(
				/^404 /,
			);
		});

	it("says a watch a build before `gone` removed by its file's removal, while nothing is in effect there", async () => {
		const s = await opened();
		await s.store.commit(async (tx) => {
			(await tx.doc(Watches)).watches["curro/pr"] = { path: "agents/curro/watches/pr.md", agent: "curro" };
			(await tx.doc(Accepted)).removed = { "agents/curro/watches/pr.md": 7 };
		}, context);
		expect((await control(s.store, s.workspace, 8)).watchesRemoved).toEqual({ "curro/pr": 7 });
	});
});
