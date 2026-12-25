/**
 * Fault injection at the effect boundaries: storage commits (before the write, and after it is stored), gateway sends
 * (before the bytes go out, and after), model requests, answers to Waits, effects in the middle of running, commands
 * in the box (before they start, and while they run), memory files written (before and after), search catching up, a permission revoked,
 * tickets taken from the egress proxy and held requests sent, artifacts stored and written back. A schedule names a point, the hit on which it fires, and
 * what happens: `kill` ends the process with SIGKILL, as a power cut or the OOM killer would; `error` throws there,
 * as a failing disk, network or provider does. A storage error fails the Harness, which closes itself.
 */
import type { Seq, Storage, StorageWrite } from "@earendil-works/pi-durable";

export type FaultPoint =
	| import("../../src/server/remote.ts").KeyPoint
	| import("../../src/server/agent-publication.ts").AgentPublicationPoint
	/** A home's backup and its restore: each stage filled, checked and renamed into place. */
	| import("../../src/core/backup.ts").BackupPoint
	/** A provider credential changed in auth/providers.json: the provider answered, the bytes flushed, renamed in. */
	| import("../../src/core/provider-credentials.ts").CredentialPoint
	/** A sign-in that stopped renewing checked again: its renewal tried, before the commit that keeps what it found. */
	| import("../../src/core/sign-in-trouble.ts").SignInPoint
	/** A home brought to the build's format: the runner's boundaries, and those inside a test step. */
	| import("../../src/core/format.ts").FormatPoint
	| import("./format-scenario.ts").StepPoint
	| "commit:before"
	| "commit:after"
	/** A routine's run ending its routine (`end_routine`): before its call, and once it returned. */
	| "end:before"
	| "end:after"
	| "send:before"
	| "send:after"
	| "model"
	/** A synthetic accepted skill round admitted before the owner's input. */
	| "skill:write:before"
	| "skill:write:after"
	/** Before someone answers an open Wait. */
	| "answer"
	/** Before the owner revokes a permission. */
	| "revoke"
	/** Inside an effect, after it started and before it returns. */
	| "effect"
	/** A command in the box: before it starts, and when its first output arrives. */
	| "exec:before"
	| "exec:output"
	/** The owner's change of when a routine runs, written into the box: before its bytes go, and once they are there. */
	| "when:before"
	| "when:after"
	/** The owner's move of a routine, read in the views and about to be sent: before the daemon has it. */
	| "move"
	/** A watch's look: its reads made, before the commit that keeps the reading and the wake. */
	| "watch:read"
	/** A run's end: its answer settled, before the commit that ends its Turn and writes its stats. */
	| "run:end"
	/** The lead's greeting, inside the commit that queues its turn, after the turn is made. */
	| "greeting"
	/** A memory file written into the box: before its bytes go, and once they are there. */
	| "memory:before"
	| "memory:after"
	/** Search catching up, inside its transaction, before it commits. */
	| "index"
	/** Tickets taken from the egress proxy: before the store holds them, and before the proxy forgets them. */
	| "intake"
	| "intake:stored"
	/** Writes the proxy sent straight through under a host permission, taken: before the store logs them. */
	| "intake:sent"
	/** Autonomous recovery: after take, after durable ownership, and after acknowledgement. */
	| "recovery:taken"
	| "recovery:stored"
	| "recovery:acked"
	/** A held request sent: before the proxy sends it, and once it answered, before the store records it. */
	| "replay"
	| "replay:sent"
	/** A held request's release: before its effect, once it ended and before that is stored; then before the agent is woken with it. */
	| "release:run"
	| "release:ran"
	| "release:told"
	/** A chat with no home told outside the commit that ends its release: once submitted, before that end. */
	| "release:submitted"
	/** A connection allowed: before the store holds it, and after. */
	/** The owner's setting of a connection's tool, committed, before the tools are offered again. */
	| "settings:after"
	/** Signing in: the sign-in taken at the callback, the code traded for tokens, the tokens kept. */
	| "oauth:taken"
	| "oauth:exchanged"
	| "oauth:kept"
	| "oauth:device"
	/** A connection banda ships: before the store has it on, once it does; before it is removed, once it was. */
	| "shipped:before"
	| "shipped:added"
	| "shipped:remove"
	| "shipped:removed"
	/** Bringing from the other harnesses: the skills written, then accepted, then each agent saved. */
	| "bring:written"
	| "bring:accepted"
	| "bring:agent"
	| "server:before"
	/**
	 * A server run by its command: before its environment is kept, once it is, its process's marker recorded before the
	 * spawn, and once it answered, before its record.
	 */
	| "local:before"
	| "local:kept"
	| "local:marked"
	| "local:started"
	| "server:added"
	| "server:remove"
	| "server:removed"
	/** A server from an earlier version forgotten: its commit made, its credentials not yet deleted. */
	| "earlier:forgotten"
	/** A connection's tools listed, before the store holds them. */
	| "connect:listed"
	/** An account: whom a sign-in is for read; added to the store; its agent's file rewritten; switched; signed out. */
	| "account:read"
	| "account:added"
	| "account:file"
	| "account:switched"
	| "account:signed-out"
	| "account:named"
	/** OAuth refresh networking and generation/version CAS of the private credential. */
	| "credential:refresh"
	| "credential:refreshed"
	| "credential:replace"
	| "credential:replaced"
	/** A call to a remote server: before it goes, and once it answered, before the store records it. */
	| "connection:call"
	/** Each request to a connection's server counted, before it is sent. */
	| "connection:counted"
	| "connection:answered"
	/** The listings carried to the build's versions at start: before the commit, and once it is kept. */
	| "connection:carry"
	| "connection:carried"
	/** A read's call that already asked the owner, found so: before it goes on as the write it was. */
	| "connection:stays-write"
	/** An object read for its card: before the read goes, and once its reading is in the store. */
	| "object:read"
	| "object:answered"
	| "object:kept"
	/** A Gmail attachment: read, bytes received, blob put, and object/blob hold committed. */
	| "object:attachment:read"
	| "object:attachment:received"
	| "object:attachment:stored"
	| "object:attachment:kept"
	/** A web_fetch read: before its request goes, and once it answered, before the read is taken into the store. */
	| "fetch"
	| "fetch:answered"
	/** A web_search: before its request goes, and once it answered, before the search is logged. */
	| "search"
	| "search:answered"
	/** The owner's web search setting: config.json written beside, before it is renamed into place. */
	| "search-setting:written"
	/**
	 * The browser: its start, each action, a page's write sent through the proxy, a key kept and once it is; a call
	 * about to wait for the owner to give it back, and the owner giving it back.
	 */
	| "browser:start"
	| "browser:action"
	| "browser:send"
	/** A sign-in handed over, kept, before the browser is given back. */
	| "browser:signed-in"
	| "browser:capture"
	| "browser:captured"
	| "browser:wait"
	| "browser:give-back"
	/** A task paused: once its mark is stored, before what its chat runs is stopped. */
	| "task:pause"
	/**
	 * An artifact's bytes stored as a blob, before they go; its owner's version written into the box: before the box's
	 * file is moved aside, once it was, and once the owner's version is in its place.
	 */
	| "artifact:blob"
	| "artifact:write"
	| "artifact:aside"
	| "artifact:written"
	/**
	 * A proposal accepted: what it writes into the box is there, before the commit that puts it in effect.
	 */
	| "proposal:apply"
	/** A new agent the lead proposes, before its before-file is written into the box. */
	| "agent:propose"
	/** Owner agent-file publication, before and after its filesystem write. */
	| "agent:write:before"
	| "agent:write:after"
	| "agent:write:partial"
	| "agent:rename:before"
	| "agent:rename:after"
	| "agent:flush:before"
	| "agent:flush:after"
	/**
	 * A box script cut short: it runs only its first `hit` lines and then the process is killed, as a daemon killed
	 * while the script ran leaves it. Fired by the worker that runs the script, never by `hit()`.
	 */
	| "exec:cut"
	/** A harness session: its harness spawned, its ask sent, an update of its work, its ask of the owner. */
	| "harness:spawn"
	| "harness:prompted"
	| "harness:update"
	| "harness:ask"
	| "harness:note"
	/** ACP v2: Stop's cancel of one piece of background work a list names. */
	| "harness:cancel-item"
	/** ACP v2: a session done on evidence starts to settle, held for the harness's own follow-up. */
	| "harness:settle"
	/** ACP v2: Stop's session/close, sent before any cancel. */
	| "harness:stop-close"
	/** A report's whole stored as a blob, before the commit that names it and holds it. */
	| "harness:said-stored"
	/** A turn ended and the flush that stores its last message landed. */
	| "harness:turn-stored";
export type Fault = { readonly point: FaultPoint; readonly hit: number; readonly kind: "kill" | "error" };

export class InjectedFault extends Error {
	override name = "InjectedFault";
}

/**
 * One write of a commit in a few words: a task by its kind, id, status and phase, an entry by its kind, a document by
 * its kind (or its id, for a change, which names no kind).
 */
function writeWords(write: StorageWrite): string {
	if (write.type === "task") {
		const { id, kind, state } = write.value as unknown as {
			id: unknown;
			kind?: string;
			state: { status: string; checkpoint?: unknown };
		};
		const phase = (state.checkpoint as { phase?: unknown } | undefined)?.phase;
		return `task ${kind ?? "?"}#${String(id)} ${state.status}${typeof phase === "string" ? `/${phase}` : ""}`;
	}
	if (write.type === "entry") return `entry ${write.value.kind}`;
	if (write.type === "conversation") return `conversation #${String(write.value.id)}`;
	if (write.type === "submission") return "submission";
	if (write.type === "document.change" || write.type === "document.retire") return `${write.type} #${String(write.id)}`;
	return `${write.type} ${write.record.kind}#${String(write.record.id)}`;
}

export class Faults {
	readonly #schedule: readonly Fault[];
	readonly #hits = new Map<FaultPoint, number>();
	readonly #commits: string[] = [];
	/** Storage commit calls under way, and commits handed to the store whose receipt has not gone back. */
	#calls = 0;
	#unreceipted = 0;
	#thrown = 0;

	constructor(schedule: readonly Fault[] = []) {
		this.#schedule = schedule;
	}

	/** Count a hit of `point` and fire what the schedule says for it. */
	hit(point: FaultPoint): void {
		const hits = (this.#hits.get(point) ?? 0) + 1;
		this.#hits.set(point, hits);
		const fault = this.#schedule.find((f) => f.point === point && f.hit === hits);
		if (fault?.kind === "kill") process.kill(process.pid, "SIGKILL");
		if (fault?.kind === "error") {
			this.#thrown++;
			throw new InjectedFault(`${point} #${hits}`);
		}
	}

	/** How many faults this process threw: a schedule's thrown fault that never fired tested nothing. */
	thrown(): number {
		return this.#thrown;
	}

	/** What the fault storage is in the middle of, for a hung worker's diagnostics. */
	inFlight(): { readonly calls: number; readonly unreceipted: number } {
		return { calls: this.#calls, unreceipted: this.#unreceipted };
	}

	hits(point: FaultPoint): number {
		return this.#hits.get(point) ?? 0;
	}

	/** How many times this process passed each point it passed at all. */
	counts(): { [point: string]: number } {
		return Object.fromEntries(this.#hits);
	}

	/**
	 * What each commit this process reached wrote, in order (`commits()[n - 1]` is hit `n` of `commit:before`): what a
	 * sweep prints beside a kill that failed, to say which commit it was. A hit's number is no name for a commit: the
	 * store reserves every task that can run in one commit, so two tasks ready a moment apart are one commit or two.
	 */
	commits(): readonly string[] {
		return this.#commits;
	}

	/**
	 * Storage whose commits pass `commit:before` and, once stored, `commit:after`. pi-durable hands Storage a group of
	 * commits in one call; each is passed on alone, so every commit is a boundary of its own, as when each was a call.
	 * The receipts go back once the group is stored (or before a failure is rethrown), as `Storage.commit()` promises.
	 */
	storage(inner: Storage): Storage {
		const commit: Storage["commit"] = async (batches, receive, context) => {
			const receipts: [number, Seq][] = [];
			const settle = () => {
				this.#unreceipted -= receipts.length;
				for (const [index, seq] of receipts) receive(index, seq);
				receipts.length = 0;
			};
			this.#calls++;
			try {
				for (const [index, writes] of batches.entries()) {
					this.#commits.push(writes.map(writeWords).sort().join("; "));
					this.hit("commit:before");
					const result = await inner.commit(
						[writes],
						(_, seq) => {
							receipts.push([index, seq]);
							this.#unreceipted++;
						},
						context,
					);
					if (result.kind === "refused") {
						settle();
						return { kind: "refused", stored: index, refused: result.refused };
					}
					this.hit("commit:after");
				}
			} catch (error) {
				settle();
				throw error;
			} finally {
				this.#calls--;
			}
			settle();
			return { kind: "stored", stored: batches.length };
		};
		return new Proxy(inner, {
			get: (target, property) => {
				if (property === "commit") return commit;
				const value = Reflect.get(target, property, target) as unknown;
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
	}
}
