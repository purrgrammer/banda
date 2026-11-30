/**
 * The process the routine move fault suite kills: the owner allows a routine's file moved in the box as that routine
 * moved. The lead's shared routine `tea`, allowed and run once, has its file moved from `routines/tea.md` to
 * `routines/tea-time.md` and edited with it, as an agent's `mv` and a write would; the owner, seeing the new file as
 * `tea` moved, allows the move. Each process first checks what the one before left: nothing yet, the routine where it
 * was, or the move done, never anything between. Then it does what is not done yet, as the owner would look and click
 * again, starting over after a thrown fault (a storage fault closes the store). The move's commit passes
 * `commit:before` and `commit:after`; `move` is just before the owner's click reaches the daemon. Prints what the
 * store ends with.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { rename, stat } from "node:fs/promises";
import { createRegistry, type Harness, type SetTimer, type TaskId } from "@earendil-works/pi-durable";
import { openBox } from "../../src/box/box.ts";
import { boxEnv } from "../../src/box/tools.ts";
import { Accepted, shaOf } from "../../src/core/agents.ts";
import { BlobStore } from "../../src/core/blobs.ts";
import { type Gateway, OWNER } from "../../src/core/gateway.ts";
import { Routines } from "../../src/core/routines.ts";
import { context, openStore } from "../../src/core/store.ts";
import { defineCore } from "../../src/core/turn.ts";
import type { Workspace } from "../../src/server/agents.ts";
import { move, routines } from "../../src/server/routines.ts";
import { hostBox } from "../fixtures/host-box.ts";
import { echoModels, FAUX_MODEL } from "../fixtures/models.ts";
import { type Fault, Faults, InjectedFault } from "./faults.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);

/** Monday 2 November 2026, 09:00. */
const NOW = new Date(2026, 10, 2, 9, 0).getTime();
const TEA = "---\ndescription: Tea time\ncron: 0 16 * * *\n---\nRemind the owner to drink tea.\n";
const MOVED = TEA.replace("drink tea", "drink green tea");
const OLD = "routines/tea.md";
const NEW = "routines/tea-time.md";
const RUN = { at: NOW - 60_000, due: NOW - 60_000 };

const setTimer: SetTimer = (callback, delay, { background }) => {
	const timer = setTimeout(callback, Math.max(0, Math.min(delay, 5)));
	if (background) timer.unref();
	return () => clearTimeout(timer);
};
const gateway: Gateway = {
	name: "fake",
	strength: "bearer",
	can: { buttons: false, files: false, threads: true },
	start() {},
	async send() {
		return "out";
	},
};

const box = openBox(hostBox(home), () => {});
const workspace: Workspace = { env: () => box.env(), root: box.workspace, tools: () => [], known: () => true };
const core = defineCore({
	blobs: new BlobStore(`${home}/blobs`),
	gateway: () => gateway,
	model: () => FAUX_MODEL,
	retryDelay: () => 5,
	now: () => NOW,
	agentOrigin: (agent) => ({ gateway: "fake", peer: OWNER, thread: `agent:${agent}` }),
});
const exists = (path: string) =>
	stat(`${box.workspace}/${path}`).then(
		() => true,
		() => false,
	);
const injected = (error: unknown): boolean =>
	error instanceof InjectedFault || (error instanceof Error && error.cause !== undefined && injected(error.cause));

/** What the store holds of the routine: nothing yet, as it was, or moved; anything else throws. */
async function stage(harness: Harness): Promise<"none" | "before" | "moved"> {
	const accepted = await harness.snapshot(Accepted, context);
	const records = (await harness.snapshot(Routines, context))?.routines ?? {};
	const tea = records.tea;
	if (tea === undefined && accepted?.files[OLD] === undefined) return "none";
	const kept = tea?.runs?.length === 1 && tea.allowed?.[0] === shaOf(TEA);
	const others = Object.entries(records).filter(([id]) => id !== "tea");
	if (kept && tea?.path === OLD && accepted?.files[OLD]?.text === TEA && accepted.files[NEW] === undefined)
		if (others.every(([, record]) => record.path === NEW && Object.keys(record).length === 1))
			// the new file's record, once a reader met it, holds nothing but its place
			return "before";
	if (
		kept &&
		tea?.path === NEW &&
		tea.allowed?.at(-1) === shaOf(MOVED) &&
		accepted?.files[NEW]?.text === MOVED &&
		accepted.files[OLD] === undefined &&
		accepted.removed?.[OLD] !== undefined &&
		others.length === 0
	)
		return "moved";
	throw new Error(`between the routine as it was and moved: ${JSON.stringify({ records, accepted })}`);
}

async function session(): Promise<Harness> {
	const registry = createRegistry();
	registry.install(core.extension);
	const harness = await openStore(home, {
		models: echoModels(faults).models,
		registry,
		env: boxEnv(box),
		now: () => NOW,
		setTimer,
		wrapStorage: (storage) => faults.storage(storage),
	});
	harness.resume();
	try {
		if ((await stage(harness)) === "none") {
			const env = box.env();
			await env.createDir(`${box.workspace}/routines`, { recursive: true }, context);
			await env.writeFile(`${box.workspace}/${OLD}`, TEA, context);
			await harness.commit(async (tx) => {
				(await tx.doc(Accepted)).files[OLD] = { sha: shaOf(TEA), text: TEA, at: NOW };
				(await tx.doc(Routines)).routines.tea = { path: OLD, since: NOW, allowed: [shaOf(TEA)], runs: [RUN] };
			}, context);
		}
		await core.reconcile(harness);
		if ((await stage(harness)) === "before") {
			// the agent's `mv`, and its edit of the moved file
			if (await exists(OLD)) await rename(`${box.workspace}/${OLD}`, `${box.workspace}/${NEW}`);
			await box.env().writeFile(`${box.workspace}/${NEW}`, MOVED, context);
			const moved = (await routines(harness, workspace, NOW)).find((view) => view.moves === "tea");
			if (moved === undefined) throw new Error("the moved file shows as no move");
			faults.hit("move");
			await move(harness, workspace, core.reconcile, "tea", moved.id, shaOf(MOVED), NOW);
		}
		return harness;
	} catch (error) {
		await harness.close(context).catch(() => {});
		throw error;
	}
}

for (;;) {
	try {
		const harness = await session();
		if ((await stage(harness)) !== "moved") throw new Error("the move is not done");
		const record = (await harness.snapshot(Routines, context))?.routines.tea;
		const task = record?.task === undefined ? undefined : await harness.getTask(record.task as TaskId, context);
		console.log(
			JSON.stringify({
				record,
				task: task?.state.status,
				box: { old: await exists(OLD), new: await exists(NEW) },
				commits: faults.hits("commit:after"),
			}),
		);
		await box.close();
		await harness.close(context);
		break;
	} catch (error) {
		if (!injected(error)) throw error;
	}
}
