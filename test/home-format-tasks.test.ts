/**
 * Bringing a home to the build's format is no restart of the work it holds. A daemon that died with tasks running
 * (a crash, a SIGKILL) leaves them `running`, and only the daemon that opens the home next counts that as a restart;
 * the format's steps read and write the store's documents with no scheduler, so a task a crash left running is as it
 * was, its restarts uncounted, however many steps run and however often they are repeated.
 */
import { join } from "node:path";
import { createRegistry, createSession, defineTask, type TaskId } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { describe, expect, it } from "vitest";
import { FORMAT_FLOOR, HOME_FORMAT, MIGRATIONS, migrateHome } from "../src/core/format.ts";
import { context, openStore } from "../src/core/store.ts";
import { seed } from "./fault/routine-paths-scenario.ts";
import { echoModels } from "./fixtures/models.ts";
import { tempHome } from "./helpers.ts";

/** A task no registry here holds: the steps never run it, and a scheduler could not either. */
const Idle = defineTask<null, { phase: "idle" }, null>({
	name: "test.idle",
	version: 1,
	initial: () => ({ phase: "idle" }),
	phases: { idle: async () => {} },
	abort: async () => {},
});

/** Tasks a crash left running, one at a restart below the limit and one a single restart short of it. */
async function crashed(home: string, restarts: readonly number[]): Promise<TaskId[]> {
	const storage = await openNodeSqliteStorage(join(home, "durable.db"));
	const session = createSession(storage);
	try {
		const ids = await session.commit(async (tx) => {
			const { id: conversationId } = await tx.createConversation({ ownership: { kind: "ownerless" } });
			return Promise.all(
				restarts.map(() => tx.createTask(Idle, null, { ownership: { kind: "conversation" }, conversationId })),
			);
		}, context);
		for (const [i, id] of ids.entries()) {
			const record = await storage.task(id, context);
			if (record === undefined || record.state.status !== "pending") throw new Error(`task ${id} was not created`);
			await commitWrites(
				storage,
				[
					{
						type: "task",
						value: {
							...record,
							state: { status: "running", checkpoint: record.state.checkpoint },
							restarts: restarts[i],
						},
					},
				],
				context,
			);
		}
		return ids;
	} finally {
		await session.close(context);
	}
}

async function tasks(home: string, ids: readonly TaskId[]) {
	const storage = await openNodeSqliteStorage(join(home, "durable.db"));
	try {
		return await Promise.all(
			ids.map(async (id) => {
				const record = await storage.task(id, context);
				return { status: record?.state.status, restarts: record?.restarts };
			}),
		);
	} finally {
		await storage.close(context);
	}
}

describe("the format's steps and the tasks a crash left running", () => {
	it("leave every task as it was, its restarts uncounted, through every step and a repeat of each", async () => {
		const home = await tempHome();
		await seed(home);
		const ids = await crashed(home, [3, 4]);
		const before = await tasks(home, ids);
		expect(before).toEqual([
			{ status: "running", restarts: 3 },
			{ status: "running", restarts: 4 },
		]);
		// every step from the floor run once by hand and once more by the runner: a step a kill cut short runs again at
		// the next start
		for (const step of MIGRATIONS) await step.run(home);
		await migrateHome(home);
		expect(HOME_FORMAT).toBeGreaterThan(FORMAT_FLOOR + 1);
		expect(await tasks(home, ids)).toEqual(before);
	});

	it("leave the counting to the daemon's own open: one restart, as a crash is", async () => {
		const home = await tempHome();
		await seed(home);
		const [id] = await crashed(home, [3]);
		await migrateHome(home);
		const store = await openStore(home, { registry: createRegistry(), models: echoModels().models });
		await store.close(context);
		expect(await tasks(home, [id as TaskId])).toEqual([{ status: "pending", restarts: 4 }]);
	});
});
