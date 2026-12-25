/**
 * A fork of a home (scripts/fork-home.ts): the store and the owner's setup copied, the source only read, routines
 * paused in the fork, and the providers' sign-in shared, so a refresh in either home is the other's too. The box's
 * volumes need Docker and are left out here.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { createRegistry, defineExtension, type TaskId } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { forkHome } from "../scripts/fork-home.ts";
import { backupHome, restoreHome } from "../src/core/backup.ts";
import { HOME_FORMAT } from "../src/core/format.ts";
import {
	answerAsk,
	defineHarnesses,
	HARNESS_EARLIER,
	HARNESS_ELSEWHERE,
	type HarnessDefinition,
	Harnesses,
	type HarnessSession,
} from "../src/core/harness.ts";
import { HomeIdentity, homeIdentity, identityOf } from "../src/core/home-identity.ts";
import { MARKER, marked, treeGroups } from "../src/core/processes.ts";
import { FileCredentialStore } from "../src/core/provider-credentials.ts";
import { Control } from "../src/core/routines.ts";
import { context, openStore } from "../src/core/store.ts";
import { echoModels } from "./fixtures/models.ts";
import { blobStore, folderIdentity, supportedForm, until } from "./helpers.ts";

const FORMS = ["birth", "device"] as const;

const dirs: string[] = [];
const dir = (prefix: string) => {
	const next = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(next);
	return next;
};
afterEach(() => {
	for (const next of dirs.splice(0)) rmSync(next, { recursive: true, force: true });
});

const control = async (home: string) => {
	const harness = await openStore(home, { models: createModels(), registry: createRegistry() });
	try {
		return await harness.snapshot(Control, context);
	} finally {
		await harness.close(context);
	}
};

it("copies computer files without adopting runtime authority or pending proxy sends", async () => {
	const from = dir("banda-microvm-source-");
	const store = await openStore(from, { models: createModels(), registry: createRegistry() });
	await store.close(context);
	for (const path of ["workspace", "work", "tools", "browser", "proxy/kept", "runtime"]) {
		mkdirSync(join(from, "computer", path), { recursive: true });
		writeFileSync(join(from, "computer", path, "marker"), path);
	}
	const to = dir("banda-microvm-fork-");
	const copied = await forkHome(from, to);
	expect(copied).toEqual(expect.arrayContaining(["computer workspace", "computer work", "computer tools"]));
	for (const path of ["workspace", "work", "tools"])
		expect(readFileSync(join(to, "computer", path, "marker"), "utf8")).toBe(path);
	for (const path of ["browser", "proxy", "runtime"]) expect(() => lstatSync(join(to, "computer", path))).toThrow();
	const withBrowser = dir("banda-microvm-browser-fork-");
	await forkHome(from, withBrowser, { browser: true });
	expect(readFileSync(join(withBrowser, "computer/browser/marker"), "utf8")).toBe("browser");
	expect(readFileSync(join(from, "computer/proxy/kept/marker"), "utf8")).toBe("proxy/kept");
});

it("forks a home's store and setup, pauses its routines, and leaves the source as it was", async () => {
	const from = dir("banda-main-");
	const harness = await openStore(from, { models: createModels(), registry: createRegistry() });
	try {
		// the source's daemon keeps the store open, as a live home's does
		await harness.commit(async (tx) => {
			(await tx.doc(Control)).chat = 7;
		}, context);
		mkdirSync(join(from, "auth"), { recursive: true });
		mkdirSync(join(from, "blobs", "ab"), { recursive: true });
		writeFileSync(join(from, "blobs", "ab", "abcd"), "bytes");
		writeFileSync(join(from, "config.json"), '{"model":{"provider":"openai","id":"x"}}');
		writeFileSync(join(from, "auth", "token"), "owner-token");
		writeFileSync(join(from, "auth", "egress.json"), '{"credentials":[]}');
		writeFileSync(join(from, "auth", "egress.key"), "f".repeat(64));
		await new FileCredentialStore(from).modify("openai", async () => ({ type: "api_key", key: "first" }));

		const to = join(dir("banda-fork-"), "home");
		const done = await forkHome(from, to, { volumes: false });
		expect(done).toEqual([
			"store",
			"blobs",
			"config",
			"auth/token",
			"auth/egress.json",
			"auth/providers.json (linked)",
			"routines paused",
		]);
		expect(await control(to)).toMatchObject({ chat: 7, paused: expect.any(Number) });
		expect(readFileSync(join(to, "blobs", "ab", "abcd"), "utf8")).toBe("bytes");
		expect(readFileSync(join(to, "auth", "token"), "utf8")).toBe("owner-token");
		// the proxy's key is the fork's own, made by its daemon
		expect(() => lstatSync(join(to, "auth", "egress.key"))).toThrow();
		// the source: still running, not paused
		expect((await harness.snapshot(Control, context))?.paused).toBeUndefined();
		await expect(forkHome(from, to, { volumes: false })).rejects.toThrow("is not empty");
		await expect(forkHome(from, from, { volumes: false })).rejects.toThrow("onto itself");

		// a refresh in the fork is written to the source's file, and the fork keeps its link
		await new FileCredentialStore(to).modify("openai", async () => ({ type: "api_key", key: "refreshed" }));
		expect(lstatSync(join(to, "auth", "providers.json")).isSymbolicLink()).toBe(true);
		expect(await new FileCredentialStore(from).read("openai")).toEqual({ type: "api_key", key: "refreshed" });
	} finally {
		await harness.close(context);
	}
});

describe("the processes a forked store remembers", () => {
	const FAKE = join(import.meta.dirname, "fixtures/fake-acp-agent.ts");
	/** The fake harness; given `launches`, each process it starts first writes a line there. */
	const definitions = (launches?: string) => () =>
		new Map<string, HarnessDefinition>([
			[
				"fake",
				{
					name: "fake",
					service: "Fake Code",
					command: process.execPath,
					args:
						launches === undefined
							? [FAKE]
							: [
									"-e",
									`require("node:fs").appendFileSync(${JSON.stringify(launches)}, "launched\\n"); import(${JSON.stringify(FAKE)})`,
								],
				},
			],
		]);

	/** A home's store with the harness sessions installed, as its daemon opens it; nothing runs until `resume`. */
	async function open(home: string, launches?: string) {
		const woken: number[] = [];
		const made = defineHarnesses({
			blobs: blobStore(),
			home,
			definitions: definitions(launches),
			followUp: async (_tx, chat) => {
				woken.push(chat);
				return 0;
			},
			log: () => {},
			openMs: 20_000,
		});
		const registry = createRegistry();
		registry.install(defineExtension({ name: "test.harness", tasks: [made.Session] }));
		const harness = await openStore(home, { models: echoModels().models, registry });
		const sessions = async () => (await harness.snapshot(Harnesses, context))?.sessions ?? {};
		const chat = () =>
			harness.commit(
				async (tx) => Number((await tx.createConversation({ ownership: { kind: "ownerless" } })).id),
				context,
			);
		/** This home's identity, in the form its store decided. */
		const identity = async () => {
			const form = (await harness.snapshot(HomeIdentity, context))?.form;
			if (form === undefined) throw new Error("this home's store decided no form yet");
			return folderIdentity(home, form);
		};
		return { harness, made, sessions, chat, woken, identity };
	}

	const forkOf = async (from: string) => {
		const to = join(dir("banda-fork-"), "home");
		await forkHome(from, to, { volumes: false });
		return to;
	};

	/** A process of its own group, as a harness's shells are; never the test's group, so killing it touches nothing else. */
	function sleeper(env: NodeJS.ProcessEnv = {}) {
		const child: ChildProcess = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
			detached: true,
			stdio: "ignore",
			env: { ...process.env, ...env },
		});
		const exit = new Promise<NodeJS.Signals | null>((done) => child.once("exit", (_code, signal) => done(signal)));
		onTestFinished(() => {
			child.kill("SIGKILL");
		});
		return { child, pid: child.pid as number, exit };
	}

	/** Whether it still runs: from the process table, so a kill shows before this process has reaped its child. */
	const running = (pid: number) => {
		try {
			return !execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" })
				.trim()
				.startsWith("Z");
		} catch {
			return false;
		}
	};

	it("leaves the session its source is running alone, so it finishes there", async () => {
		const from = dir("banda-main-");
		const folder = dir("banda-folder-");
		const main = await open(from);
		main.harness.resume();
		try {
			const chat = await main.chat();
			const task = await main.harness.commit(
				(tx) => main.made.begin(tx, { chat, agent: "sancho", harness: "fake", folder, ask: "ask npm test" }),
				context,
			);
			// the harness waits on the owner: a live process, and the store holds its marker, as any running session's does
			const ask = await until(async () => (await main.sessions())[task]?.asks?.[0]);
			expect((await main.sessions())[task]?.marker).toEqual(expect.any(String));

			const fork = await open(await forkOf(from));
			try {
				await fork.made.reconcile(fork.harness, context);
				fork.harness.resume();
				await until(async () => (await fork.sessions())[task]?.ended !== undefined);
			} finally {
				await fork.harness.close(context);
			}

			await main.harness.commit((tx) => answerAsk(tx, task, ask.id, true), context);
			const ended = await until(async () => {
				const session = (await main.sessions())[task];
				return session?.ended === undefined ? undefined : session;
			});
			expect({ state: ended.state, outcome: ended.state === "failed" ? ended.outcome : undefined }).toEqual({
				state: "closed",
				outcome: undefined,
			});
		} finally {
			await main.harness.close(context);
		}
	});

	for (const route of ["resumed", "reconciled", "aborted"] as const) {
		it(`kills nothing of its source when a session is ${route} in the fork, and the source's own daemon still does`, async () => {
			const from = dir("banda-main-");
			const marker = `fork-test-${route}-${process.pid}-${Date.now()}`;
			// one found only by the marker, one only by the group, so each way of killing is held to it apart
			const byMarker = sleeper({ [MARKER]: marker });
			const byGroup = sleeper();
			expect(marked(marker)).toContain(byMarker.pid);
			const groups = treeGroups(byGroup.pid);
			expect(groups.map((group) => group.id)).toEqual([byGroup.pid]);

			const main = await open(from);
			try {
				const chat = await main.chat();
				const task = await main.harness.commit(async (tx) => {
					const id =
						route !== "reconciled"
							? await main.made.begin(tx, { chat, agent: "sancho", harness: "fake", folder: from, ask: "say hi" })
							: 9999;
					const doc = await tx.doc(Harnesses);
					doc.sessions[id] = {
						...(doc.sessions[id] ?? {
							chat,
							agent: "sancho",
							harness: "fake",
							folder: from,
							prompt: "say hi",
							state: "working" as const,
							at: 1,
							steps: [],
							dropped: 0,
							notes: [],
						}),
						prompted: true,
						home: await homeIdentity(tx, from),
						marker,
						groups,
					};
					if (route === "reconciled") expect(await tx.task(id as TaskId)).toBeUndefined();
					return id;
				}, context);

				const fork = await open(await forkOf(from));
				try {
					// stopped in the copy before it runs there (its chat archived, its group changed, or a stop copied with
					// the store): the one route that ends a session without first asking whose it is
					if (route === "aborted") await fork.harness.abortTask(task as TaskId, context);
					await fork.made.reconcile(fork.harness, context);
					fork.harness.resume();
					const ended = await until(async () => {
						const one = (await fork.sessions())[task];
						return one?.ended === undefined ? undefined : one;
					});
					// ended there (with its line, unless it was stopped), its agent not woken to take it up
					expect({ state: ended.state, outcome: ended.outcome, woken: fork.woken }).toEqual(
						route === "aborted"
							? { state: "stopped", outcome: undefined, woken: [] }
							: { state: "failed", outcome: HARNESS_ELSEWHERE, woken: [] },
					);
				} finally {
					await fork.harness.close(context);
				}
				expect({ marker: running(byMarker.pid), group: running(byGroup.pid) }).toEqual({ marker: true, group: true });

				// the same record in the store of the home that made it: what its dead daemon left running goes
				await main.made.reconcile(main.harness, context);
				main.harness.resume();
				expect(await byMarker.exit).toBe("SIGKILL");
				expect(await byGroup.exit).toBe("SIGKILL");
			} finally {
				await main.harness.close(context);
			}
		});
	}

	for (const route of ["forked", "copied by hand", "restored from a backup"] as const)
		it(`starts nothing of its source's sessions in a home ${route}: each ends there with its line, and wakes nobody`, async () => {
			const from = dir("banda-main-");
			const folder = dir("banda-folder-");
			const launches = join(dir("banda-launches-"), "launches");
			const launched = () => (existsSync(launches) ? readFileSync(launches, "utf8").split("\n").length - 1 : 0);
			// the source's daemon opened two and stopped: one not yet sent to its harness, one sent (a restart takes it up)
			const main = await open(from, launches);
			const { chat, waiting, sent } = await (async () => {
				try {
					const chat = await main.chat();
					return await main.harness.commit(async (tx) => {
						const waiting = await main.made.begin(tx, {
							chat,
							agent: "sancho",
							harness: "fake",
							folder,
							ask: "ask npm test",
						});
						const sent = await main.made.begin(tx, { chat, agent: "sancho", harness: "fake", folder, ask: "say hi" });
						Object.assign((await tx.doc(Harnesses)).sessions[sent] ?? {}, {
							prompted: true,
							state: "working",
							sessionId: "its-own",
						});
						return { chat, waiting, sent };
					}, context);
				} finally {
					await main.harness.close(context);
				}
			})();
			let to = join(dir("banda-copy-"), "home");
			if (route === "forked") to = await forkOf(from);
			else if (route === "copied by hand") execFileSync("cp", ["-a", from, to]);
			else {
				writeFileSync(join(from, "format"), String(HOME_FORMAT));
				const backup = join(dir("banda-backup-"), "backup");
				await backupHome(from, backup, { computer: false });
				await restoreHome(backup, to, { format: HOME_FORMAT });
			}
			// in either form the source's store may have decided, which the copy carries
			for (const form of FORMS) expect(folderIdentity(to, form)).not.toBe(folderIdentity(from, form));

			const copy = await open(to, launches);
			try {
				await copy.made.reconcile(copy.harness, context);
				copy.harness.resume();
				const ended = await until(async () => {
					const sessions = await copy.sessions();
					return [waiting, sent].every((task) => sessions[task]?.ended !== undefined) ? sessions : undefined;
				});
				expect([ended[waiting], ended[sent]].map((one) => ({ state: one?.state, outcome: one?.outcome }))).toEqual([
					{ state: "failed", outcome: HARNESS_ELSEWHERE },
					{ state: "failed", outcome: HARNESS_ELSEWHERE },
				]);
			} finally {
				await copy.harness.close(context);
			}
			expect({ launched: launched(), woken: copy.woken }).toEqual({ launched: 0, woken: [] });

			// a follow-up there is a new session of its own, never a reopening of the source's
			// it runs there, as the copy's own: whatever a person asks in a copy is theirs to ask
			const theirs = join(dir("banda-launches-"), "launches");
			const again = await open(to, theirs);
			try {
				const next = await again.harness.commit(
					(tx) =>
						again.made.begin(tx, {
							chat,
							agent: "sancho",
							harness: "fake",
							folder,
							ask: "ask npm test",
							continues: sent,
						}),
					context,
				);
				const begun = (await again.sessions())[next];
				expect({ resume: begun?.resume, home: begun?.home }).toEqual({
					resume: undefined,
					home: await again.identity(),
				});
				again.harness.resume();
				await until(async () => (await again.sessions())[next]?.asks?.[0]);
				expect(readFileSync(theirs, "utf8")).toBe("launched\n");
			} finally {
				await again.harness.close(context);
			}

			// the source's own daemon goes on with its own: the waiting one starts, the sent one ends and wakes its agent
			const source = await open(from, launches);
			try {
				await source.made.reconcile(source.harness, context);
				source.harness.resume();
				await until(async () => (await source.sessions())[waiting]?.asks?.[0]);
				const interrupted = await until(async () => {
					const one = (await source.sessions())[sent];
					return one?.ended === undefined ? undefined : one;
				});
				expect({ state: interrupted.state, woken: source.woken, launched: launched() }).toEqual({
					state: "interrupted",
					woken: [chat],
					launched: 1,
				});
				const next = await source.harness.commit(
					(tx) =>
						source.made.begin(tx, { chat, agent: "sancho", harness: "fake", folder, ask: "go on", continues: sent }),
					context,
				);
				expect((await source.sessions())[next]?.resume).toBe("its-own");
			} finally {
				await source.harness.close(context);
			}
		});

	it("takes up an earlier build's sessions only in their own home, by its path, and stamps them; a copy takes none", async () => {
		const from = dir("banda-main-");
		const folder = dir("banda-folder-");
		const launches = join(dir("banda-launches-"), "launches");
		const launched = () => (existsSync(launches) ? readFileSync(launches, "utf8").split("\n").length - 1 : 0);
		const marker = `fork-test-main-${process.pid}-${Date.now()}`;
		// the store as main left it: the path from a launch (sent, its harness's process alive), none before or after
		const left = sleeper({ [MARKER]: marker });
		const main = await open(from, launches);
		const { chat, sent, waiting, ended, stamped } = await (async () => {
			try {
				const chat = await main.chat();
				return await main.harness.commit(async (tx) => {
					const begin = (ask: string) => main.made.begin(tx, { chat, agent: "sancho", harness: "fake", folder, ask });
					const sent = await begin("say hi");
					const waiting = await begin("ask npm test");
					const ended = await begin("say first");
					const stamped = await begin("say again");
					const sessions = (await tx.doc(Harnesses)).sessions;
					const shaped = (task: number, as: Partial<HarnessSession>) => {
						const one = sessions[task];
						if (one === undefined) throw new Error(`no session ${task}`);
						delete one.home;
						Object.assign(one, as);
					};
					shaped(sent, { home: resolve(from), prompted: true, state: "working", marker, sessionId: "sent-own" });
					shaped(waiting, {});
					shaped(ended, { state: "done", ended: 2, sessionId: "ended-own" });
					// as an earlier commit of this change stamped it: inode and birth time, before any form was decided
					shaped(stamped, {
						home: identityOf(statSync(from, { bigint: true }), "birth"),
						prompted: true,
						state: "working",
					});
					// and no decision in the store, as every build before this one left it
					await tx.retireDoc(HomeIdentity);
					return { chat, sent, waiting, ended, stamped };
				}, context);
			} finally {
				await main.harness.close(context);
			}
		})();
		const followUps = async (at: Awaited<ReturnType<typeof open>>) =>
			at.harness.commit(async (tx) => {
				const goOn = (continues: number) =>
					at.made.begin(tx, { chat, agent: "sancho", harness: "fake", folder, ask: "go on", continues });
				const [a, b] = [await goOn(sent), await goOn(ended)];
				const sessions = (await tx.doc(Harnesses)).sessions;
				return [sessions[a]?.resume, sessions[b]?.resume];
			}, context);

		// copied by hand: nothing of it starts, its process is left alone, nothing reopens natively
		const to = join(dir("banda-copy-"), "home");
		execFileSync("cp", ["-a", from, to]);
		const copy = await open(to, launches);
		try {
			await copy.made.reconcile(copy.harness, context);
			copy.harness.resume();
			const sessions = await until(async () => {
				const all = await copy.sessions();
				return [sent, waiting, stamped].every((task) => all[task]?.ended !== undefined) ? all : undefined;
			});
			expect([sessions[sent]?.outcome, sessions[waiting]?.outcome, sessions[stamped]?.outcome]).toEqual([
				HARNESS_ELSEWHERE,
				HARNESS_EARLIER,
				HARNESS_ELSEWHERE,
			]);
			expect({ launched: launched(), woken: copy.woken, alive: running(left.pid) }).toEqual({
				launched: 0,
				woken: [],
				alive: true,
			});
		} finally {
			await copy.harness.close(context);
		}
		const inCopy = await open(to);
		try {
			expect(await followUps(inCopy)).toEqual([undefined, undefined]);
		} finally {
			await inCopy.harness.close(context);
		}

		// its own home, upgraded: the launched one's process killed, it is interrupted, woken, stamped and reopens natively;
		// the one never launched recorded no home, so it is not started; the one ended before reopens with a recap
		const source = await open(from, launches);
		try {
			await source.made.reconcile(source.harness, context);
			source.harness.resume();
			const sessions = await until(async () => {
				const all = await source.sessions();
				return [sent, waiting, stamped].every((task) => all[task]?.ended !== undefined) ? all : undefined;
			});
			expect(await left.exit).toBe("SIGKILL");
			// the form decided at this first start, after the store's files, is the one this file system gives: with birth
			// times, the one the records already carry, so the stamped one is this home's; without, it is another's
			const form = (await source.harness.snapshot(HomeIdentity, context))?.form;
			expect(form).toBe(await supportedForm(from));
			expect(sessions[stamped]?.state).toBe(form === "birth" ? "interrupted" : "failed");
			expect({
				sent: [sessions[sent]?.state, sessions[sent]?.home],
				waiting: [sessions[waiting]?.state, sessions[waiting]?.outcome],
				woken: source.woken,
				launched: launched(),
			}).toEqual({
				sent: ["interrupted", await source.identity()],
				waiting: ["failed", HARNESS_EARLIER],
				woken: form === "birth" ? [chat, chat] : [chat],
				launched: 0,
			});
			expect(await followUps(source)).toEqual(["sent-own", undefined]);
		} finally {
			await source.harness.close(context);
		}
	});
	it("goes on with its sessions in a home moved within its volume, as the same home it is", async () => {
		const parent = dir("banda-moved-");
		const from = join(parent, "before");
		mkdirSync(from);
		const folder = dir("banda-folder-");
		const launches = join(dir("banda-launches-"), "launches");
		const main = await open(from, launches);
		const waiting = await (async () => {
			try {
				const chat = await main.chat();
				return await main.harness.commit(
					(tx) => main.made.begin(tx, { chat, agent: "sancho", harness: "fake", folder, ask: "ask npm test" }),
					context,
				);
			} finally {
				await main.harness.close(context);
			}
		})();
		const to = join(parent, "after");
		const before = FORMS.map((form) => folderIdentity(from, form));
		renameSync(from, to);
		expect(FORMS.map((form) => folderIdentity(to, form))).toEqual(before);
		const moved = await open(to, launches);
		try {
			moved.harness.resume();
			await until(async () => (await moved.sessions())[waiting]?.asks?.[0]);
			expect(readFileSync(launches, "utf8")).toBe("launched\n");
		} finally {
			await moved.harness.close(context);
		}
	});
});
