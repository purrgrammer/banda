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
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { Connected } from "../../src/core/connections.ts";
import { sweepLocalServers } from "../../src/core/mcp-local.ts";
import { context } from "../../src/core/store.ts";
import { openConnected } from "../fixtures/connected.ts";
import { type Fault, type FaultPoint, Faults } from "./faults.ts";

const [home, scheduleJson] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const SERVER = join(import.meta.dirname, "../fixtures/stdio-mcp-server.ts");
const TOKEN = "local-secret-0123456789abcdef";

const s = await openConnected({
	home,
	// as the daemon's start: the home's identity read in a commit on its store (the one under the faults), and what a
	// killed daemon left swept before anything could start a server again
	identified: (identity) => sweepLocalServers(home, identity),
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
