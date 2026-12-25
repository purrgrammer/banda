/**
 * An upgrade keeps the owner's home: every home under `fixtures/homes/` was left by a released build, and this build
 * opens each one, as a daemon would after the upgrade: it brings the home to its own format, lists the chats that were
 * there, goes on in one of them, and reads what was stored back through today's definitions.
 *
 * A fixture is made once, by the build it is named after, and never edited or made again: later builds change, the
 * home an owner already has does not. When one is due:
 * - The format moves (a step joins `MIGRATIONS` in `src/core/format.ts`). In the commit that adds the step, run
 *   `node test/fixtures/homes/make.ts format-<the new format>` and commit the folder with it: the first test below
 *   fails until every format since the floor has a home. The earlier fixtures stay, and now pass through the new step:
 *   what the step converts is asserted here, on them.
 * - A release. `node test/fixtures/homes/make.ts` names the folder by package.json's version; a home of the same
 *   format as the one before still differs in what the build stored (a new doc, a newer pi-durable).
 * - `make.ts` grows when a build stores something no fixture holds; what it adds to `expected.json` is optional in
 *   `Expected`, since the earlier fixtures lack it.
 *
 * A fixture that stops opening is never fixed by changing the fixture: the build is missing a migration.
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createRegistry, createSession, defineDoc, type JsonObject } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { describe, expect, it } from "vitest";
import { Accepted } from "../src/core/agents.ts";
import { Artifacts } from "../src/core/artifacts.ts";
import { Blobs } from "../src/core/blobs.ts";
import { Connected } from "../src/core/connections.ts";
import { Devices } from "../src/core/devices.ts";
import { FORMAT_FLOOR, HOME_FORMAT } from "../src/core/format.ts";
import { routeKey } from "../src/core/gateway.ts";
import { Groups } from "../src/core/groups.ts";
import { Harnesses, type HarnessSession, harnessHolder } from "../src/core/harness.ts";
import { Permissions } from "../src/core/permissions.ts";
import { Routines } from "../src/core/routines.ts";
import { context, openStore } from "../src/core/store.ts";
import { Routes } from "../src/core/turn.ts";
import { Watches } from "../src/core/watches.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { CapabilitiesView } from "../src/server/api.ts";
import type { Expected } from "./fixtures/homes/make.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome } from "./helpers.ts";

const HOMES = join(import.meta.dirname, "fixtures/homes");
const fixtures = readdirSync(HOMES, { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => ({ name: entry.name, format: Number(readFileSync(join(HOMES, entry.name, "format"), "utf8")) }));

describe("a home an earlier build left", () => {
	it("is kept for every format since the floor", () => {
		const kept = new Set(fixtures.map((fixture) => fixture.format));
		for (let format = FORMAT_FLOOR; format <= HOME_FORMAT; format++)
			expect(kept.has(format), `no home in format ${format} under test/fixtures/homes`).toBe(true);
	});

	it.each(fixtures)("opens: $name (format $format)", async ({ name }) => {
		// a copy: the fixture is never opened where it is kept
		const home = await tempHome();
		await cp(join(HOMES, name), home, { recursive: true });
		// the store is the fixture: without it a new home opens, and proves nothing
		expect(existsSync(join(home, "durable.db")), `${name} has no store`).toBe(true);
		const expected = JSON.parse(await readFile(join(home, "expected.json"), "utf8")) as Expected;
		const threads = [...new Set(expected.said.map((said) => said.thread))];

		// the fixture's chats ran on the faux provider's first model; here it answers one more message, whatever the
		// request holds (the home has moved, so the prompt's paths have: the echo fixture would take that for a reply)
		const faux = fauxProvider();
		const models = createModels();
		models.setProvider(faux.provider);
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("message_user", { text: "Still here." }, { id: "c1" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Told them."),
		]);
		const daemon = await startDaemon({ home, port: 0, models, log: () => {}, box: hostBox(home) });
		try {
			const cli = async (...args: string[]) =>
				(await promisify(execFile)(process.execPath, ["src/cli/index.ts", ...args, "--home", home])).stdout;
			if (expected.earlier !== undefined) {
				// each server the home kept as a file and this build did not carry over is a row of its own in Connections
				const { port, token } = (await readDaemonFile(home))!;
				const response = await fetch(`http://127.0.0.1:${port}/api/capabilities`, {
					headers: { authorization: `Bearer ${token}` },
				});
				expect(((await response.json()) as CapabilitiesView).earlier).toEqual(expected.earlier);
			}
			const status = await cli("status");
			for (const thread of threads)
				expect(status).toMatch(new RegExp(`^cli/owner${thread === "" ? "" : `/${thread}`} {2}#\\d+ {2}idle$`, "m"));
			// the chat goes on where it was
			const last = expected.said.at(-1)!;
			const more = last.thread === "" ? ["once more"] : ["--thread", last.thread, "once more"];
			expect(await cli("say", ...more)).toBe("Still here.\n");
			expected.said.push({ thread: last.thread, text: "once more", reply: "Still here." });
		} finally {
			await daemon.close();
		}
		expect(await readFile(join(home, "format"), "utf8")).toBe(`${HOME_FORMAT}\n`);

		const store = await openStore(home, { models: createModels(), registry: createRegistry() });
		try {
			expect(await store.snapshot(Permissions, context)).toEqual(expected.permissions);
			expect(await store.snapshot(Devices, context)).toEqual(expected.devices);
			// each routine under the id it had, its record saying where its file is
			const routines = (await store.snapshot(Routines, context))?.routines ?? {};
			expect(Object.fromEntries(Object.entries(routines).map(([id, { path }]) => [id, path]))).toEqual(
				expected.routines ?? {},
			);
			// and each watch
			const watches = (await store.snapshot(Watches, context))?.watches ?? {};
			expect(Object.fromEntries(Object.entries(watches).map(([id, { path }]) => [id, path]))).toEqual(
				expected.watches ?? {},
			);
			// the routines and watches the owner removed are marked so, when they were, and no other is: a record in
			// effect stays live through the step that marks the ones a build before `gone` removed
			const marked = (records: { [id: string]: { gone?: number } }) =>
				Object.fromEntries(
					Object.entries(records).flatMap(([id, { gone }]) => (gone === undefined ? [] : [[id, gone]])),
				);
			expect({ routines: marked(routines), watches: marked(watches) }).toEqual(
				expected.gone ?? { routines: {}, watches: {} },
			);
			// the watch told that its connection cannot read its kind is still told, so no look draws the line again
			if (expected.unreadable !== undefined)
				expect(watches[expected.unreadable.watch]?.unreadable).toBe(expected.unreadable.at);
			// each artifact as it was stored, the agent that published it among it
			if (expected.artifacts !== undefined)
				expect(await store.snapshot(Artifacts, context)).toEqual(expected.artifacts);
			// each coding session as it was stored, a report's blob named and still held by its session
			if (expected.harnesses !== undefined) {
				expect((await store.snapshot(Harnesses, context))?.sessions).toEqual(expected.harnesses);
				const blobs = (await store.snapshot(Blobs, context))?.blobs ?? {};
				for (const [task, session] of Object.entries(expected.harnesses as { [task: string]: HarnessSession }))
					for (const step of session.steps)
						if (step.kind === "said" && step.full?.blob !== undefined)
							expect(Object.keys(blobs[step.full.blob]?.holders ?? {})).toContain(harnessHolder(task));
			}
			if (expected.connected !== undefined) {
				// what was stored of each connection reads back as it was; a listing that failed since adds nothing to it.
				// The 0.1.0-alpha.8 fixtures also say what is added, signed in and switched: the connections they had on are
				// added, with their accounts and switches
				const kept = expected.connected as { [field: string]: unknown };
				const connected = (await store.snapshot(Connected, context))! as unknown as { [field: string]: unknown };
				const fields = ["servers", "public", "versions", "added", "accounts", "on", "off"].filter((field) =>
					Object.hasOwn(kept, field),
				);
				expect(Object.fromEntries(fields.map((field) => [field, connected[field]]))).toEqual(
					Object.fromEntries(fields.map((field) => [field, kept[field]])),
				);
			}
			if (expected.agents !== undefined) {
				// every agent the owner had is still accepted, its file read as before
				const { files } = (await store.snapshot(Accepted, context))!;
				const agents = Object.keys(files).flatMap((path) => /^agents\/([^/]+)\.md$/.exec(path)?.[1] ?? []);
				expect(agents.sort()).toEqual(expected.agents);
			}
			if (expected.groups !== undefined) {
				// and every group, with its members
				const { groups } = (await store.snapshot(Groups, context))!;
				expect(Object.values(groups).map(({ name, members }) => ({ name, members }))).toEqual(expected.groups);
			}
			const { routes } = (await store.snapshot(Routes, context))!;
			for (const thread of threads) {
				const origin = { gateway: "cli", peer: "owner", ...(thread === "" ? {} : { thread }) };
				const chat = routes[routeKey(origin)]?.chat;
				expect(chat, `the chat of ${JSON.stringify(origin)}`).toBeDefined();
				const page = await (await store.conversation(chat as never, context))!.entries({}, 1000, undefined, context);
				const transcript = JSON.stringify(page.items);
				// the line that told it stays in its chat, marked as what it is
				if (thread === "" && expected.unreadable !== undefined) {
					expect(transcript).toContain(JSON.stringify(expected.unreadable.why).slice(1, -1));
					expect(transcript).toContain('"unreadable":true');
				}
				for (const said of expected.said.filter((said) => said.thread === thread)) {
					expect(transcript).toContain(said.text);
					expect(transcript).toContain(said.reply);
				}
			}
		} finally {
			await store.close(context);
		}
	});
});

describe("a home 0.1.0-alpha.8 left with no connection banda ships accepted", () => {
	// the step to format 10 then adds nothing and commits nothing: what reads the connections doc as that build stored
	// it (version 2, or 3 after a start that failed on it) is Connected's own migrate, alone
	it.each(["0.1.0-alpha.8", "0.1.0-alpha.8-failed-on-0.2.0"])(
		"opens, its connections as they were: %s",
		async (name) => {
			const home = await tempHome();
			await cp(join(HOMES, name), home, { recursive: true });
			const expected = JSON.parse(await readFile(join(home, "expected.json"), "utf8")) as Expected;
			// the variant: the same home with GitHub's accepted file taken out, edited as stored, no step run on it
			const AsStored = defineDoc<{ files: { [path: string]: JsonObject } }>({
				kind: "banda.accepted",
				version: 1,
				scope: "session",
				initial: () => ({ files: {} }),
				checkpointWhen: () => true,
			});
			const raw = createSession(await openNodeSqliteStorage(join(home, "durable.db")));
			try {
				await raw.commit(async (tx) => {
					const { files } = await tx.doc(AsStored);
					// GitHub, and in the fixture alpha.8 made, the two servers it kept as files (not carried over)
					expect(Object.keys(files).filter((path) => path.startsWith("connections/"))).toContain(
						"connections/github.md",
					);
					delete files["connections/github.md"];
				}, context);
			} finally {
				await raw.close(context);
			}

			const faux = fauxProvider();
			const models = createModels();
			models.setProvider(faux.provider);
			faux.setResponses([
				fauxAssistantMessage([fauxToolCall("message_user", { text: "Still here." }, { id: "c1" })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("Told them."),
			]);
			const daemon = await startDaemon({ home, port: 0, models, log: () => {}, box: hostBox(home) });
			try {
				const { stdout } = await promisify(execFile)(process.execPath, [
					"src/cli/index.ts",
					"say",
					"--thread",
					"work",
					"once more",
					"--home",
					home,
				]);
				expect(stdout).toBe("Still here.\n");
			} finally {
				await daemon.close();
			}
			const store = await openStore(home, { models: createModels(), registry: createRegistry() });
			try {
				const kept = expected.connected as { accounts: unknown; on: unknown; off: unknown };
				const { added, accounts, on, off } = (await store.snapshot(Connected, context))!;
				// nothing added, and what was signed in and switched kept, read in today's shape
				expect({ added, accounts, on, off }).toEqual({
					added: {},
					accounts: kept.accounts,
					on: kept.on,
					off: kept.off,
				});
			} finally {
				await store.close(context);
			}
		},
	);
});
