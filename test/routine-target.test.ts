/**
 * Which routine an action lands on (DESIGN.md "Routines", issue #154): a request names its routine by the id the store
 * holds for it, in its path and, when it does, again in its body; a bare name without that is an older app's, which may
 * mean the shared routine or an agent's own of that name, so it is refused and told to update, never resolved to
 * whichever exists. A shared routine and an
 * agent's own of one name are two: an action on one leaves the other byte for byte as it was. An action on a routine
 * that is in neither the store nor the box is an error, 404, and does nothing: never a decline that removed nothing.
 * A stale card (a hash the box no longer holds) is refused apart, 409, so the owner reads which it was.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRegistry, type Harness } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vitest";
import { openBox } from "../src/box/box.ts";
import { ActivityLog } from "../src/core/activity.ts";
import { Accepted, shaOf } from "../src/core/agents.ts";
import { type RoutineRecord, Routines, routinePath } from "../src/core/routines.ts";
import { context, openStore } from "../src/core/store.ts";
import type { Workspace } from "../src/server/agents.ts";
import { BadRequest } from "../src/server/http.ts";
import { accept, decline, remove, requested, routines } from "../src/server/routines.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels, tempHome } from "./helpers.ts";

const CURRO_FILE = "---\nname: Curro\ndescription: Drafts summaries\n---\nCurro.\n";
const SHARED = "---\ndescription: Shared tea\nevery: 1d\n---\nSHARED ASK.\n";
const OWN = "---\ndescription: Curro's tea\nevery: 2h\n---\nCURRO ASK.\n";
const OWN_V2 = OWN.replace("CURRO ASK.", "CURRO ASK, again.");
const NOTHING = "0".repeat(64);

/** The status a refusal carries, and its words. */
async function refused(run: () => Promise<unknown>): Promise<{ status: number; message: string }> {
	try {
		await run();
	} catch (error) {
		if (error instanceof BadRequest) return { status: error.status, message: error.message };
		throw error;
	}
	throw new Error("not refused");
}

describe("which routine a request means", () => {
	it("is its id, in the path and again in the body; a bare name alone is an older app's, refused, never guessed", () => {
		// the path and the body agree, whatever the id: one the store minted, or one from before it did
		const minted = "r2k9m4x7pqz";
		expect(requested(minted, minted)).toBe(minted);
		expect(requested("curro/tea", "curro/tea")).toBe("curro/tea");
		expect(requested("tea", "tea")).toBe("tea");
		// a minted id is no name an older app could have sent: it stands on its own
		expect(requested(minted, undefined)).toBe(minted);
		// and so does `<agent>/<name>`, a form that app never sent
		expect(requested("curro/tea", undefined)).toBe("curro/tea");
		// a bare name with nothing in the body: it may mean the shared routine or an agent's own, so neither is picked
		const bare = (() => {
			try {
				requested("tea", undefined);
			} catch (error) {
				return error as BadRequest;
			}
			return undefined;
		})();
		expect(bare).toBeInstanceOf(BadRequest);
		expect(bare?.status).toBe(400);
		expect(bare?.message).toMatch(/names a routine by its name alone, tea.*update the app/);
		// a body that names another routine than the path: neither is acted on
		expect(() => requested("tea", "curro/tea")).toThrow(/id names the routine as the path does, tea/);
		expect(() => requested("curro/tea", "tea")).toThrow(/id names the routine as the path does, curro\/tea/);
		expect(() => requested("curro/tea", 7)).toThrow(/id names the routine as the path does/);
		expect(() => requested(minted, "tea")).toThrow(/id names the routine as the path does/);
	});
});

describe("an action on a routine", () => {
	let harness: Harness | undefined;
	afterEach(async () => {
		await harness?.close(context);
		harness = undefined;
	});

	/** A store and a box on a throwaway home, Curro in effect; the box's routine files written as given. */
	async function opened(files: { [path: string]: string } = {}) {
		const home = await tempHome();
		const box = openBox(hostBox(home), () => {});
		harness = await openStore(home, { models: echoModels().models, registry: createRegistry() });
		const workspace: Workspace = { env: () => box.env(), root: box.workspace, tools: () => [], known: () => true };
		await harness.commit(async (tx) => {
			(await tx.doc(Accepted)).files["agents/curro.md"] = { sha: shaOf(CURRO_FILE), text: CURRO_FILE, at: 0 };
		}, context);
		for (const [path, text] of Object.entries(files)) {
			await mkdir(join(box.workspace, path, ".."), { recursive: true });
			await writeFile(join(box.workspace, path), text);
		}
		const reconcile = async () => {};
		const store = async () => ({
			accepted: Object.fromEntries(
				Object.entries((await harness!.snapshot(Accepted, context))?.files ?? {}).filter(
					([path]) => path.includes("/routines/") || path.startsWith("routines/"),
				),
			),
			records: (await harness!.snapshot(Routines, context))?.routines ?? {},
			activity: (await harness!.snapshot(ActivityLog, context))?.events ?? [],
		});
		const boxText = async (path: string) =>
			existsSync(join(box.workspace, path)) ? await readFile(join(box.workspace, path), "utf8") : undefined;
		/** The id of the routine named `name`, Curro's own or the shared one, as the app reads it: from its view. */
		const idOf = async (name: string, whose: "curro" | "shared") => {
			const view = (await routines(harness!, workspace, 1)).find(
				(each) => each.name === name && (whose === "shared" ? each.shared === true : !each.shared),
			);
			if (view === undefined) throw new Error(`no ${whose} routine ${name}`);
			return view.id;
		};
		return { home, box, workspace, reconcile, store, boxText, idOf };
	}

	it("that is nowhere is refused, 404, and does nothing: no file made or removed, nothing accepted or logged", async () => {
		const s = await opened({ [routinePath({ agent: "curro", name: "tea" })]: OWN });
		const tea = await s.idOf("tea", "curro");
		// a routine the store knows whose file is gone from both places, and ids the store never held: the place of
		// a file that is there, a name, an id as the store mints them
		await harness!.commit(async (tx) => {
			(await tx.doc(Routines)).routines.gone = { path: routinePath({ agent: "sancho", name: "tea" }) };
		}, context);
		const before = { ...(await s.store()), own: await s.boxText(routinePath({ agent: "curro", name: "tea" })) };
		for (const id of ["gone", "curro/tea", "tea", "r2k9m4x7pqz"]) {
			// allow a change, allow a removal, decline, remove: each names a routine that is in neither place
			const sha = id === "gone" ? NOTHING : shaOf(OWN);
			for (const run of [
				() => accept(harness!, s.workspace, s.reconcile, id, sha, 1),
				() => accept(harness!, s.workspace, s.reconcile, id, null, 1),
				() => decline(harness!, s.workspace, id),
				() => remove(harness!, s.workspace, s.reconcile, id, 1),
			]) {
				const why = await refused(run);
				expect(why.status, id).toBe(404);
				expect(why.message, id).toBe(`there is no routine ${id}: it is gone from the box and the store`);
			}
		}
		// the box as it was: no folder made for a routine there is none of, Curro's file untouched
		expect(existsSync(join(s.box.workspace, "routines"))).toBe(false);
		expect(existsSync(join(s.box.workspace, "agents", "sancho"))).toBe(false);
		expect(await s.boxText(routinePath({ agent: "curro", name: "tea" }))).toBe(OWN);
		expect({ ...(await s.store()), own: await s.boxText(routinePath({ agent: "curro", name: "tea" })) }).toEqual(
			before,
		);
		// the one routine there is still waits, as it did
		expect(await routines(harness!, s.workspace, 1)).toEqual([
			expect.objectContaining({ id: tea, state: "allow", change: expect.objectContaining({ kind: "added" }) }),
		]);
	});

	it("a shared routine and an agent's own of one name: each action lands on the one named, the other as it was", async () => {
		const s = await opened({
			[routinePath({ name: "tea" })]: SHARED,
			[routinePath({ agent: "curro", name: "tea" })]: OWN,
		});
		const ids = async () => (await routines(harness!, s.workspace, 1)).map((each) => [each.id, each.state]);
		const own = await s.idOf("tea", "curro");
		const shared = await s.idOf("tea", "shared");
		expect(own).not.toBe(shared);
		expect(await ids()).toEqual([
			[own, "allow"],
			[shared, "allow"],
		]);
		// the app declines the shared one, named twice: its file goes, Curro's is byte for byte as it was
		await decline(harness!, s.workspace, requested(shared, shared));
		expect(await s.boxText(routinePath({ name: "tea" }))).toBeUndefined();
		expect(await s.boxText(routinePath({ agent: "curro", name: "tea" }))).toBe(OWN);
		expect(await ids()).toEqual([[own, "allow"]]);
		// declined again: there is nothing to decline, and nothing is removed
		expect((await refused(() => decline(harness!, s.workspace, requested(shared, shared)))).status).toBe(404);
		expect(await s.boxText(routinePath({ agent: "curro", name: "tea" }))).toBe(OWN);
		// the shared one is back, the routine it was; allowing Curro's allows Curro's alone
		await writeFile(join(s.box.workspace, routinePath({ name: "tea" })), SHARED);
		await accept(harness!, s.workspace, s.reconcile, own, shaOf(OWN), 2);
		const { accepted } = await s.store();
		expect(Object.keys(accepted)).toEqual([routinePath({ agent: "curro", name: "tea" })]);
		expect(await s.boxText(routinePath({ name: "tea" }))).toBe(SHARED);
		expect(await ids()).toEqual([
			[own, "active"],
			[shared, "allow"],
		]);
		// removing Curro's removes Curro's alone: the shared one still waits, its file untouched
		await remove(harness!, s.workspace, s.reconcile, own, 3);
		expect(await s.boxText(routinePath({ agent: "curro", name: "tea" }))).toBeUndefined();
		expect(Object.keys((await s.store()).accepted)).toEqual([]);
		expect(await s.boxText(routinePath({ name: "tea" }))).toBe(SHARED);
		expect(await ids()).toEqual([[shared, "allow"]]);
	});

	it("stale: a hash the box no longer holds is refused, 409, apart from a routine that is gone, 404", async () => {
		const s = await opened({ [routinePath({ agent: "curro", name: "tea" })]: OWN });
		const tea = await s.idOf("tea", "curro");
		// the card showed the first version; the box holds the second by the time Allow arrives
		await writeFile(join(s.box.workspace, routinePath({ agent: "curro", name: "tea" })), OWN_V2);
		const stale = await refused(() => accept(harness!, s.workspace, s.reconcile, tea, shaOf(OWN), 1));
		expect(stale).toEqual({
			status: 409,
			message: `${routinePath({ agent: "curro", name: "tea" })} changed since you saw it: look again`,
		});
		expect(Object.keys((await s.store()).accepted)).toEqual([]);
		// allowed as it is now
		await accept(harness!, s.workspace, s.reconcile, tea, shaOf(OWN_V2), 2);
		expect((await s.store()).accepted[routinePath({ agent: "curro", name: "tea" })]?.text).toBe(OWN_V2);
		// a later change declined: the version in effect is written back, whatever the box held
		await writeFile(join(s.box.workspace, routinePath({ agent: "curro", name: "tea" })), OWN);
		await decline(harness!, s.workspace, tea);
		expect(await s.boxText(routinePath({ agent: "curro", name: "tea" }))).toBe(OWN_V2);
		// the box's removal, allowed by null: its version in effect goes; then nothing is anywhere, and every action says so
		await s.box
			.env()
			.remove(`${s.box.workspace}/${routinePath({ agent: "curro", name: "tea" })}`, { force: true }, context);
		await accept(harness!, s.workspace, s.reconcile, tea, null, 3);
		expect(Object.keys((await s.store()).accepted)).toEqual([]);
		expect((await refused(() => accept(harness!, s.workspace, s.reconcile, tea, null, 4))).status).toBe(404);
		expect((await refused(() => decline(harness!, s.workspace, tea))).status).toBe(404);
		expect((await refused(() => remove(harness!, s.workspace, s.reconcile, tea, 4))).status).toBe(404);
	});

	it("a one-time routine that ran, with a change waiting: the change is allowed as any other, its record kept", async () => {
		const once = "---\ndescription: Once\nat: 2099-01-02 09:00\n---\nONCE ASK.\n";
		const changed = once.replace("ONCE ASK.", "ONCE ASK, edited by Curro.");
		const s = await opened({ [routinePath({ agent: "curro", name: "once" })]: changed });
		await harness!.commit(async (tx) => {
			(await tx.doc(Accepted)).files[routinePath({ agent: "curro", name: "once" })] = {
				sha: shaOf(once),
				text: once,
				at: 1,
			};
			(await tx.doc(Routines)).routines["curro/once"] = {
				path: "agents/curro/routines/once.md",
				agent: "curro",
				sha: shaOf(once),
				done: 5,
				last: 5,
			};
		}, context);
		const [view] = await routines(harness!, s.workspace, 6);
		expect(view).toMatchObject({ id: "curro/once", state: "allow", done: 5, change: { kind: "changed" } });
		// a stale hash is stale, not gone
		expect((await refused(() => accept(harness!, s.workspace, s.reconcile, "curro/once", NOTHING, 7))).status).toBe(
			409,
		);
		await accept(harness!, s.workspace, s.reconcile, "curro/once", shaOf(changed), 7);
		const { accepted, records } = await s.store();
		expect(accepted[routinePath({ agent: "curro", name: "once" })]?.text).toBe(changed);
		const record = records["curro/once"] as RoutineRecord;
		expect(record.allowed).toEqual([shaOf(changed)]);
		expect(record).toMatchObject({ agent: "curro", done: 5, last: 5 });
		// declining the next change writes the allowed version back, 404 for none
		await writeFile(join(s.box.workspace, routinePath({ agent: "curro", name: "once" })), once);
		await decline(harness!, s.workspace, "curro/once");
		expect(await s.boxText(routinePath({ agent: "curro", name: "once" }))).toBe(changed);
	});
});
