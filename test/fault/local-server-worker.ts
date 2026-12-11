/**
 * The process the local server fault suite kills: as a daemon starts, it stops what a daemon killed before it left
 * running (`sweepLocalServers`), then the owner adds a server run by its command, one that ignores its stdin closing
 * (so a killed daemon leaves it orphaned), with a secret in its environment. Every step is safe to repeat, as each
 * process does them again from the start; the last closes as a daemon stopping does. Prints a summary as its last line.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createModels, fauxAssistantMessage } from "@earendil-works/pi-ai";
import { createRegistry } from "@earendil-works/pi-durable";
import { Connected } from "../../src/core/connections.ts";
import { homeIdentity } from "../../src/core/home-identity.ts";
import { sweepLocalServers } from "../../src/core/mcp-local.ts";
import { context, openStore } from "../../src/core/store.ts";
import { openConnected } from "../fixtures/connected.ts";
import { type Fault, type FaultPoint, Faults } from "./faults.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const SERVER = join(import.meta.dirname, "../fixtures/stdio-mcp-server.ts");
const TOKEN = "local-secret-0123456789abcdef";

// as the daemon's start: the home's identity read from its store, and before anything could start a server again
const identity = await (async () => {
	const store = await openStore(home, { models: createModels(), registry: createRegistry() });
	try {
		return await store.commit((tx) => homeIdentity(tx, home), context);
	} finally {
		await store.close(context);
	}
})();
sweepLocalServers(home, identity);
const s = await openConnected({
	home,
	respond: (() => fauxAssistantMessage("Done.")) as never,
	wrapStorage: (storage) => faults.storage(storage),
	fault: (point) => faults.hit(point as FaultPoint),
});
const name = await s.capabilities.addMcp({
	mcpServers: {
		tides: {
			command: process.execPath,
			args: [SERVER, "--ignore-eof"],
			env: { TOKEN, PIDS: join(home, "pids.txt") },
		},
	},
});
const connected = await s.harness.snapshot(Connected, context);
const summary = {
	name,
	records: Object.keys(connected?.servers ?? {}),
	listed: connected?.connections[name] !== undefined,
	env: existsSync(join(home, "auth", "servers", name, "env.json")),
	running: Object.keys(s.capabilities.localPids()),
	commits: faults.hits("commit:after"),
	points: faults.counts(),
};
await s.close();
console.log(JSON.stringify(summary));
