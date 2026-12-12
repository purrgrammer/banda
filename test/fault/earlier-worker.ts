/**
 * The process the earlier-servers fault suite kills: a home 0.1.0-alpha.8 made, brought to this build's format, whose
 * server Charts was not carried over. With "forget" the owner forgets it; with "again" the owner adds it again by its
 * address, which replaces the account the earlier version kept; with "both" the owner adds it again and, while its
 * server is checked, forgets it (from another device), so whichever the store takes first, the other is refused;
 * with "shipped" this banda ships a connection named Charts, and the owner adds that one, which ends the earlier; with
 * "own" the same, over a server the owner added by its command under that name (the test seeds its record), which
 * ends its record and then its environment's values; with "own-again" and "own-forget", over a server the owner added
 * by its address under that name, signed in (the test seeds it), which the owner adds again under a name of its own
 * (its record ending in that commit) or forgets.
 * Faults are armed only around the act: a thrown one is told to the owner, who does it again on a daemon opened anew
 * ("reopen") or on the daemon as it is ("stay": a throw past the commit, the daemon kept running), and each process
 * does it again while its row is there, as the owner would after a kill. Then it prints what the home holds: whether
 * Charts' credentials or its environment's values are on disk, its row, its record or switch and accounts, how a second
 * Forget is answered, how many commits the act made, and how many faults were thrown.
 *
 * argv: home, "forget", "again", "both", "shipped", "own", "own-again" or "own-forget", the fake server's origin, "reopen" or "stay", fault schedule JSON (Fault[])
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { Storage } from "@earendil-works/pi-durable";
import { Connected } from "../../src/core/connections.ts";
import { context } from "../../src/core/store.ts";
import { openConnected } from "../fixtures/connected.ts";
import { type Fault, type FaultPoint, Faults, InjectedFault } from "./faults.ts";

const [home, mode, origin, after, scheduleJson] = process.argv.slice(2) as [
	string,
	"forget" | "again" | "both" | "shipped" | "own" | "own-again" | "own-forget",
	string,
	"reopen" | "stay",
	string,
];
const faults = new Faults(JSON.parse(scheduleJson) as Fault[]);
const CHARTS = "https://charts.example";
// what the daemon sends to Charts' address goes to the fake; anything else is refused, never sent to the network
// `meanwhile`, what the owner does once, while the server is checked: before the first request to it goes on
let meanwhile: (() => Promise<void>) | undefined;
const routed: typeof fetch = async (input, init) => {
	const url = input instanceof Request ? input.url : String(input);
	if (!url.startsWith(`${CHARTS}/`)) throw new TypeError("no network in a test");
	const first = meanwhile;
	meanwhile = undefined;
	await first?.();
	return fetch(url.replace(CHARTS, origin), init);
};
// what this banda ships, in a folder of its own: with "shipped", a connection under the earlier server's name
const shipped = join(home, "shipped");
const ships = mode !== "forget" && mode !== "again" && mode !== "both";
if (ships) {
	mkdirSync(shipped, { recursive: true });
	writeFileSync(
		join(shipped, "charts.json"),
		JSON.stringify({ service: "Charts", about: "Your charts", url: `${CHARTS}/mcp`, auth: "key", reads: [] }),
	);
}
let armed = false;
const wrapStorage = (storage: Storage): Storage => {
	const faulted = faults.storage(storage);
	return new Proxy(storage, {
		get(target, key) {
			if (key === "commit")
				return (...args: Parameters<Storage["commit"]>) => (armed ? faulted : target).commit(...args);
			const value = Reflect.get(target, key, target) as unknown;
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
};
const injected = (error: unknown): boolean => {
	for (let current = error; current instanceof Error; current = current.cause)
		if (current instanceof InjectedFault) return true;
	return false;
};
const open = () =>
	openConnected({
		home,
		respond: () => fauxAssistantMessage("ok"),
		wrapStorage,
		fault: (point) => {
			if (armed) faults.hit(point as FaultPoint);
		},
		fetch: routed,
		...(ships ? { shipped } : {}),
	});
type Opened = Awaited<ReturnType<typeof open>>;
const row = async (s: Opened) => (await s.capabilities.view()).earlier?.some((each) => each.name === "charts") === true;

/** What the owner does while the row is there. */
async function act(s: Opened): Promise<void> {
	if (!(await row(s))) return;
	const again = () => s.capabilities.addAgain("charts", { url: `${CHARTS}/mcp`, service: "Charts", auth: "key" });
	if (mode === "forget" || mode === "own-forget") return s.capabilities.forgetEarlier("charts");
	if (mode === "again" || mode === "own-again") return void (await again());
	if (ships) return s.capabilities.addShipped("charts");
	// both: Forget lands while Add again checks the server. A thrown fault in either is the owner's to see; without
	// one, the act the store took second is refused as no longer there (404), and nothing else is
	const failed: unknown[] = [];
	meanwhile = () => s.capabilities.forgetEarlier("charts").catch((error: unknown) => void failed.push(error));
	await again().catch((error: unknown) => void failed.push(error));
	meanwhile = undefined;
	const told = failed.find(injected) ?? failed.find((error) => (error as { status?: number }).status !== 404);
	if (told !== undefined) throw told;
}

let s = await open();
for (;;) {
	armed = true;
	try {
		await act(s);
		armed = false;
		break;
	} catch (error) {
		// a thrown fault: the owner is told, and does it again, on a daemon opened anew unless it stays; each fires once
		armed = false;
		if (!injected(error)) throw error;
		if (after === "stay") continue;
		await s.close().catch(() => {});
		s = await open();
	}
}
const connected = await s.harness.snapshot(Connected, context);
const dir = join(home, "auth", "connections", "charts");
const summary = {
	row: await row(s),
	// a credential file of any account of it: the next start deletes those no account names, and may leave the folder
	credentials:
		existsSync(dir) && readdirSync(dir, { recursive: true }).some((path) => String(path).endsWith("credentials.json")),
	env: existsSync(join(home, "auth", "servers", "charts", "env.json")),
	record: connected?.servers.charts !== undefined,
	added: connected?.added.charts !== undefined,
	accounts: Object.keys(connected?.accounts.charts ?? {}),
	servers: Object.keys(connected?.servers ?? {}),
	again: await s.capabilities.forgetEarlier("charts").then(
		() => 200,
		(error: { status?: number }) => error.status,
	),
	commits: faults.hits("commit:after"),
	thrown: faults.thrown(),
	reached: faults.counts(),
};
await s.close();
console.log(JSON.stringify(summary));
process.exit(0);
