/**
 * Brings a kept home to this build's format under a fault schedule, as a daemon's start does (its backup first), then
 * opens its store and reads its connections through today's definition. Prints the format and the servers stored.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { Connected } from "../../src/core/connections.ts";
import { backupBeforeUpgrade, migrateHome } from "../../src/core/format.ts";
import { context, openStore } from "../../src/core/store.ts";
import { type Fault, Faults } from "./faults.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
await migrateHome(home, {
	before: async (from) => void (await backupBeforeUpgrade(home, from)),
	hit: (point) => faults.hit(point),
});
const store = await openStore(home, { models: createModels(), registry: createRegistry() });
try {
	const connected = await store.snapshot(Connected, context);
	console.log(
		JSON.stringify({ format: await readFile(join(home, "format"), "utf8"), servers: connected?.servers ?? {} }),
	);
} finally {
	await store.close(context);
}
