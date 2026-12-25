/**
 * Makes a home as this build leaves one, to be kept under `test/fixtures/homes/<name>/` for every later build to open
 * (`test/home-upgrade.test.ts` says when one is due): `node test/fixtures/homes/make.ts [name]`, the name by default
 * the version in package.json. A real daemon, on pi-ai's faux provider and the host box, takes two chats from the CLI;
 * then a permission, a device, routines and watches (two of each in effect, two of each removed) are stored through the
 * build's own definitions; the lead's watch was told, once, that its connection cannot read its kind; the main chat
 * published an artifact, which says its agent; a coding session the main chat's agent started ended with a report past
 * its cut, whose blob its session holds. All of it is invented: the repository
 * is public. A fixture is made once and never again: it refuses a name that exists.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createModels } from "@earendil-works/pi-ai";
import { type ConversationId, createRegistry, type JsonObject } from "@earendil-works/pi-durable";
import { Accepted, LEAD, shaOf, unaccept } from "../../../src/core/agents.ts";
import { Artifacts, publish } from "../../../src/core/artifacts.ts";
import { BlobStore, hold } from "../../../src/core/blobs.ts";
import { Connected, type EarlierServer } from "../../../src/core/connections.ts";
import { Devices } from "../../../src/core/devices.ts";
import { routeKey } from "../../../src/core/gateway.ts";
import { Harnesses, harnessHolder, middleCut } from "../../../src/core/harness.ts";
import { Permissions } from "../../../src/core/permissions.ts";
import { identify, Routines, routinePath } from "../../../src/core/routines.ts";
import { context, openStore } from "../../../src/core/store.ts";
import { Routes } from "../../../src/core/turn.ts";
import { identifyWatch, TROUBLE, Watches, type WatchTroubleData, watchPath } from "../../../src/core/watches.ts";
import { startDaemon } from "../../../src/daemon.ts";
import { hostBox } from "../host-box.ts";
import { echoModels } from "../models.ts";

/** What a fixture holds, for the test that opens it: kept beside it as `expected.json`. */
export type Expected = {
	/** What was said in each chat, by the CLI's thread ("" the main one), and what came back. */
	readonly said: { readonly thread: string; readonly text: string; readonly reply: string }[];
	readonly permissions: unknown;
	readonly devices: unknown;
	/** Each routine's file, by the id the build that made the home gave it. */
	readonly routines?: { readonly [id: string]: string };
	/** Each watch's file, by the id the build that made the home gave it. */
	readonly watches?: { readonly [id: string]: string };
	/** The connections, a server run by its command among them: from format 7. */
	readonly connected?: unknown;
	/** When each routine and watch the owner removed was, by id: from format 8. */
	readonly gone?: {
		readonly routines: { readonly [id: string]: number };
		readonly watches: { readonly [id: string]: number };
	};
	/** The agents accepted, by id, sorted: kept by the 0.1.0-alpha.8 fixtures, made by that release's own make. */
	readonly agents?: readonly string[];
	/**
	 * The watch told that its connection cannot read its kind, when, and the line its chat (the main one) drew: from
	 * format 11.
	 */
	readonly unreadable?: { readonly watch: string; readonly at: number; readonly why: string };
	/** The artifacts, as stored: from format 12, where the one the main chat published says its agent. */
	readonly artifacts?: unknown;
	/** The coding sessions, as stored: from format 13, where one's report past its cut names the blob that holds it. */
	readonly harnesses?: unknown;
	/** Each group's name and members: kept by the 0.1.0-alpha.8 fixtures. */
	readonly groups?: readonly { readonly name: string; readonly members: readonly string[] }[];
	/**
	 * The servers the home kept as accepted files that no later build carries over, as Connections shows them: kept by
	 * the 0.1.0-alpha.8 fixture, which alpha.8's own make grew with one by its address and one by its command.
	 */
	readonly earlier?: readonly EarlierServer[];
};

/** The home's files a fixture keeps: the store, its format, the config, and the definitions the store accepted. */
export const KEPT = ["format", "durable.db", "config.json", "workspace/agents", "blobs"] as const;

if (process.argv[1] === fileURLToPath(import.meta.url)) await make();

async function make(): Promise<void> {
	const here = dirname(fileURLToPath(import.meta.url));
	const version = (JSON.parse(await readFile(join(here, "../../../package.json"), "utf8")) as { version: string })
		.version;
	const to = join(here, process.argv[2] ?? version);
	if (existsSync(to)) throw new Error(`${to} exists: a fixture is made once`);
	// one path on every machine: the host box's prompt names its workspace, and the store keeps the prompt
	const home = "/tmp/banda-home-fixture";
	await rm(home, { recursive: true, force: true });
	await mkdir(home, { mode: 0o700 });
	process.env.BANDA_REMOTE = "off";
	try {
		await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
		const daemon = await startDaemon({ home, port: 0, models: echoModels().models, log: () => {}, box: hostBox(home) });
		const said: Expected["said"][number][] = [];
		try {
			for (const [thread, text] of [
				["", "is anyone there"],
				["work", "the tide tables for Thursday"],
				["work", "and for Friday"],
			] as const) {
				const args = thread === "" ? [text] : ["--thread", thread, text];
				const { stdout } = await promisify(execFile)(process.execPath, [
					join(here, "../../../src/cli/index.ts"),
					"say",
					...args,
					"--home",
					home,
				]);
				said.push({ thread, text, reply: stdout.trimEnd() });
			}
		} finally {
			await daemon.close();
		}
		const store = await openStore(home, { models: createModels(), registry: createRegistry() });
		let permissions: unknown;
		let devices: unknown;
		let connected: unknown;
		let routines: { [id: string]: string } = {};
		let watches: { [id: string]: string } = {};
		const gone: { routines: { [id: string]: number }; watches: { [id: string]: number } } = {
			routines: {},
			watches: {},
		};
		let unreadable: Expected["unreadable"];
		let artifacts: unknown;
		let harnesses: unknown;
		try {
			await store.commit(async (tx) => {
				const given = await tx.doc(Permissions);
				given.permissions["1"] = {
					tool: "tides__read",
					match: { port: "Vigo" },
					what: "read the tide tables for Vigo",
					scope: "always",
					agent: LEAD,
					at: 1_700_000_000_000,
					wait: 0,
				};
				given.next = 2;
				const paired = await tx.doc(Devices);
				paired.devices["a".repeat(64)] = { name: "Pixel", paired: 1_700_000_000_000 };
				paired.devices["b".repeat(64)] = { name: "Tablet", paired: 1_700_000_000_000, revoked: 1_700_000_100_000 };
				// the lead's own routine and a shared one, accepted, each under the id the store mints for it
				const text = "---\ndescription: Read the tide tables\nevery: 1d\n---\nRead the tide tables for Vigo.\n";
				const kept = await tx.doc(Routines);
				for (const path of [routinePath({ agent: LEAD, name: "tide-tables" }), routinePath({ name: "tide-tables" })]) {
					(await tx.doc(Accepted)).files[path] = { sha: shaOf(text), text, at: 1_700_000_000_000 };
					identify(kept.routines, path);
				}
				// the lead's own watch and a shared one, accepted, each under the id the store mints for it
				const watched = "---\nobject: https://github.com/acme/tides/pull/7\n---\nTell me when it merges.\n";
				const following = await tx.doc(Watches);
				for (const path of [watchPath({ agent: LEAD, name: "tide-fix" }), watchPath({ name: "tide-fix" })]) {
					(await tx.doc(Accepted)).files[path] = { sha: shaOf(watched), text: watched, at: 1_700_000_000_000 };
					identifyWatch(following.watches, path);
				}
				// a routine and a watch of the lead's the owner removed with Remove, and one each whose removal in the box
				// they allowed (that one's time kept by path too): each record once in effect, now marked removed
				const removed = { since: 1_700_000_000_000, sha: shaOf(text), gone: 1_700_000_200_000 };
				for (const name of ["tide-old", "tide-gone"]) {
					const routine = routinePath({ agent: LEAD, name });
					const watch = watchPath({ agent: LEAD, name });
					Object.assign(kept.routines[identify(kept.routines, routine)] ?? {}, removed);
					Object.assign(following.watches[identifyWatch(following.watches, watch)] ?? {}, removed);
					if (name === "tide-gone") for (const path of [routine, watch]) await unaccept(tx, path, removed.gone);
				}
				// a server run by its command, whose environment's value was never kept: nothing of it runs when it opens
				const connections = await tx.doc(Connected);
				connections.versions = 1;
				connections.servers.tides = {
					service: "Tides",
					auth: "none",
					local: { command: "banda-fixture-tides", args: ["--port", "Vigo"], env: ["TIDES_KEY"] },
					version: 1,
					at: 1_700_000_000_000,
				};
				connections.public.tides = [];
			}, context);
			// the lead's own watch, told once that its connection cannot read its kind: the line in the main chat, and
			// when on its record
			unreadable = await store.commit(async (tx) => {
				const chat = (await tx.doc(Routes)).routes[routeKey({ gateway: "cli", peer: "owner" })]?.chat;
				if (chat === undefined) throw new Error("the main chat is not routed");
				const following = await tx.doc(Watches);
				const watch = identifyWatch(following.watches, watchPath({ agent: LEAD, name: "tide-fix" }));
				const record = following.watches[watch];
				if (record === undefined) throw new Error("the lead's watch has no record");
				const at = 1_700_000_300_000;
				const why =
					"GitHub, as you connected it, can't read a pull request. Stop this watch, or follow an issue instead.";
				const data: WatchTroubleData = {
					watch,
					name: "tide-fix",
					service: "GitHub",
					why,
					since: at,
					at,
					unreadable: true,
				};
				record.unreadable = at;
				await tx.appendEntry(chat as unknown as ConversationId, {
					kind: TROUBLE,
					data: data as unknown as JsonObject,
				});
				return { watch, at, why };
			}, context);
			// an artifact the main chat published, its bytes a blob it holds: it says the agent that chat runs
			const blobs = new BlobStore(join(home, "blobs"));
			const bytes = Buffer.from("# Tide tables\n\nThursday: high water at 06:12.\n");
			await blobs.exclusive(async () => {
				const sha = await blobs.put(bytes);
				await store.commit(async (tx) => {
					const chat = (await tx.doc(Routes)).routes[routeKey({ gateway: "cli", peer: "owner" })]?.chat;
					if (chat === undefined) throw new Error("the main chat is not routed");
					await publish(tx, {
						path: join(home, "workspace", "tides.md"),
						sha,
						size: bytes.byteLength,
						title: "Tide tables",
						chat,
						call: "fixture-publish",
						at: 1_700_000_400_000,
					});
				}, context);
			});
			artifacts = await store.snapshot(Artifacts, context);
			// a coding session's report past its cut: its record keeps the cut, its blob the whole, held by the session
			const report = Buffer.from("Friday's tide tables are in, beside Thursday's. ".repeat(100));
			await blobs.exclusive(async () => {
				const sha = await blobs.put(report);
				await store.commit(async (tx) => {
					const chat = (await tx.doc(Routes)).routes[routeKey({ gateway: "cli", peer: "owner" })]?.chat;
					if (chat === undefined) throw new Error("the main chat is not routed");
					const text = report.toString("utf8");
					(await tx.doc(Harnesses)).sessions["90"] = {
						chat,
						agent: LEAD,
						harness: "claude-code",
						folder: "~/code/tides",
						prompt: "add Friday's tide tables",
						state: "closed",
						at: 1_700_000_500_000,
						ended: 1_700_000_560_000,
						steps: [
							{ kind: "asked", text: "add Friday's tide tables" },
							{ kind: "said", text: middleCut(text, 4000), full: { chars: [...text].length, blob: sha } },
						],
						dropped: 0,
						notes: [],
					};
					await hold(
						tx,
						harnessHolder(90),
						{ sha, name: "said.txt", mimeType: "text/plain", size: report.byteLength },
						"agent",
						1_700_000_560_000,
					);
				}, context);
			});
			harnesses = (await store.snapshot(Harnesses, context))?.sessions;
			permissions = await store.snapshot(Permissions, context);
			devices = await store.snapshot(Devices, context);
			const routineRecords = (await store.snapshot(Routines, context))?.routines ?? {};
			const watchRecords = (await store.snapshot(Watches, context))?.watches ?? {};
			routines = Object.fromEntries(Object.entries(routineRecords).map(([id, { path }]) => [id, path]));
			watches = Object.fromEntries(Object.entries(watchRecords).map(([id, { path }]) => [id, path]));
			for (const [id, record] of Object.entries(routineRecords))
				if (record.gone !== undefined) gone.routines[id] = record.gone;
			for (const [id, record] of Object.entries(watchRecords))
				if (record.gone !== undefined) gone.watches[id] = record.gone;
			connected = await store.snapshot(Connected, context);
		} finally {
			await store.close(context);
		}
		if (existsSync(join(home, "durable.db-wal")))
			throw new Error("the store left a write-ahead log: not all in one file");
		await mkdir(to);
		for (const kept of KEPT) await cp(join(home, kept), join(to, kept), { recursive: true });
		// the publications folder under agents is the daemon's work in flight, not a definition
		await rm(join(to, "workspace/agents/.banda-publications"), { recursive: true, force: true });
		const expected: Expected = {
			said,
			permissions,
			devices,
			routines,
			watches,
			connected,
			gone,
			unreadable,
			artifacts,
			harnesses,
		};
		await writeFile(join(to, "expected.json"), `${JSON.stringify(expected, null, "\t")}\n`);
		console.log(to);
	} finally {
		await rm(home, { recursive: true, force: true });
	}
}
