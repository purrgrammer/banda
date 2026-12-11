/**
 * The process the earlier-servers fault suite kills: a home 0.1.0-alpha.8 made, brought to this build's format, whose
 * server Charts was not carried over. With "forget" the owner forgets it; with "again" the owner adds it again by its
 * address, which replaces the account the earlier version kept. Each process does the act again while its row is
 * there, as the owner would after a kill, then prints what the home holds: whether Charts' credentials are on disk, its
 * row, its record and accounts, and how a second Forget is answered.
 *
 * argv: home, "forget" or "again", the fake server's origin, fault schedule JSON (Fault[])
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { Connected } from "../../src/core/connections.ts";
import { context } from "../../src/core/store.ts";
import { openConnected } from "../fixtures/connected.ts";
import { type Fault, Faults } from "./faults.ts";

const [home, mode, origin, scheduleJson] = process.argv.slice(2) as [string, "forget" | "again", string, string];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const CHARTS = "https://charts.example";
// what the daemon sends to Charts' address goes to the fake; anything else is refused, never sent to the network
const routed: typeof fetch = (input, init) => {
	const url = input instanceof Request ? input.url : String(input);
	if (!url.startsWith(`${CHARTS}/`)) return Promise.reject(new TypeError("no network in a test"));
	return fetch(url.replace(CHARTS, origin), init);
};
const s = await openConnected({
	home,
	respond: () => fauxAssistantMessage("ok"),
	wrapStorage: (storage) => faults.storage(storage),
	fault: (point) => faults.hit(point as never),
	fetch: routed,
});
const row = async () => (await s.capabilities.view()).earlier?.some((each) => each.name === "charts") === true;
if (await row()) {
	if (mode === "forget") await s.capabilities.forgetEarlier("charts");
	else await s.capabilities.addAgain("charts", { url: `${CHARTS}/mcp`, service: "Charts", auth: "key" });
}
const connected = await s.harness.snapshot(Connected, context);
const summary = {
	row: await row(),
	// a credential file of any account of it: the next start deletes those no account names, and may leave the folder
	credentials:
		existsSync(join(home, "auth", "connections", "charts")) &&
		readdirSync(join(home, "auth", "connections", "charts"), { recursive: true }).some((path) =>
			String(path).endsWith("credentials.json"),
		),
	record: connected?.servers.charts !== undefined,
	accounts: Object.keys(connected?.accounts.charts ?? {}),
	again: await s.capabilities.forgetEarlier("charts").then(
		() => 200,
		(error: { status?: number }) => error.status,
	),
};
await s.close();
console.log(JSON.stringify(summary));
process.exit(0);
