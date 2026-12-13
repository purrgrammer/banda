/**
 * Watches in the box against their accepted versions, as routines are (DESIGN.md "Watches", "The workspace"). A
 * watch file is a "before" file: the owner allows a change by the hash of the text the app showed them ("Follow this?"),
 * and only the store's copy runs. The owner's own actions (following an object from its card, pausing a watch,
 * removing it, checking now) take effect at once.
 */
import type { Context } from "@earendil-works/chord/context";
import type { Harness } from "@earendil-works/pi-durable";
import { COMPUTER_NOT_UP } from "../box/problem.ts";
import { log } from "../core/activity.ts";
import {
	Accepted,
	AGENT_NAME,
	acceptedAgent,
	activeAgents,
	agentPath,
	agentWords,
	agentWordsIn,
	isArchived,
	shaOf,
	unaccept,
} from "../core/agents.ts";
import { Connected, toolName } from "../core/connections.ts";
import { shippedDefinition } from "../core/definitions.ts";
import { type OffRead, offWords } from "../core/object-access.ts";
import { readingKey, refKey } from "../core/objects.ts";
import { withAsk } from "../core/routines.ts";
import { SignInTrouble } from "../core/sign-in-trouble.ts";
import { type SignInWaits, signInWait } from "../core/sign-in-waits.ts";
import { staleWords } from "../core/stale.ts";
import { context } from "../core/store.ts";
import {
	ALLOWED_KEPT,
	acceptedWatch,
	accountFor,
	boxWatchTexts,
	cannotFollow,
	DEFAULT_WAKES_A_DAY,
	FolderRefused,
	Followed,
	folderAgent,
	folderState,
	followed,
	identifyWatch,
	type Looked,
	MAX_WATCH_BYTES,
	MINTED_WATCH,
	onlyFoundWatch,
	parseWatch,
	relistsIn,
	targetOf,
	type Unreadable,
	unreadableIn,
	unreadableNow,
	type Watch,
	Watches,
	type WatchRecord,
	type WatchRef,
	WatchRefused,
	type WatchTarget,
	watchAgent,
	watchAt,
	watchFolder,
	watchFolders,
	watchFor,
	watchPath,
	watchRef,
	watchText,
	withUntil,
	withWakesADay,
} from "../core/watches.ts";
import { boxFiles, type Workspace, write } from "./agents.ts";
import type { SignInWait, WatchFileView, WatchState, WatchSummary, WatchTargetView, WatchView } from "./api.ts";
import type { Capabilities } from "./capabilities.ts";
import { BadRequest } from "./http.ts";

type Reconcile = (harness: Harness, ctx?: Context) => Promise<void>;

const summary = (watch: Watch): WatchSummary => ({
	object: watch.object,
	...(watch.account === undefined ? {} : { account: watch.account }),
	...(watch.until === undefined ? {} : { until: watch.until }),
	wakesADay: watch.wakesADay ?? DEFAULT_WAKES_A_DAY,
	ask: watch.ask,
});

const fileView = (name: string, sha: string, text: string): WatchFileView => {
	const parsed = parseWatch(name, text);
	return { sha, ...("watch" in parsed ? { watch: summary(parsed.watch) } : { errors: parsed.errors }) };
};

type BoxFile = { readonly text: string } | { readonly unreadable: string };

/**
 * Whether `folder` (relative to the workspace) is a folder itself, never a link: an agent's watches folder linked to
 * another's would show one file as two agents' watches.
 */
async function realFolder(workspace: Workspace, folder: string, ctx: Context): Promise<boolean> {
	const info = await workspace.env().fileInfo(`${workspace.root}/${folder}`, ctx);
	if (!info.ok) {
		if (info.error.code === "not_found") return false;
		// never taken for missing: what cannot be read is refused
		throw new FolderRefused({ folder, detail: info.error.message });
	}
	return info.value.kind === "directory";
}

/**
 * Every watch file in the box, by its watch's id: the shared ones in `watches/`, and each
 * agent's own in its folder, `agents/<agent>/watches/`; each folder a real one, never one reached through a link. A
 * file the store knows no watch for gets its record, and so its id, here, in one commit that checks and writes: this is
 * the one reader of all the box's watch folders, so no file is named to anyone before the store holds its id, and two
 * readers finding one file mint one. One that does not parse gets one too, so the owner sees what is wrong with it and
 * can decline it.
 *
 * The same commit drops each record a box file made whose file is gone (`onlyFoundWatch`, in effect nowhere): what the
 * store holds of what the box wrote is bounded by what the box holds now, however many files it wrote and removed.
 * Only a record the store held before the box was read goes: one minted since was minted for a file another reader
 * found.
 */
async function watchFiles(harness: Harness, workspace: Workspace, ctx: Context): Promise<Map<string, BoxFile>> {
	const held = (await harness.snapshot(Watches, ctx))?.watches ?? {};
	const found = new Map<string, BoxFile>();
	if (await realFolder(workspace, "watches", ctx))
		for (const [name, file] of (await boxFiles(workspace, ctx, "watches", MAX_WATCH_BYTES)).files)
			found.set(watchPath({ name }), file);
	for (const agent of await agentFolders(workspace, ctx)) {
		const folder = watchFolder({ agent });
		if (!(await realFolder(workspace, `agents/${agent}`, ctx)) || !(await realFolder(workspace, folder, ctx))) continue;
		for (const [name, file] of (await boxFiles(workspace, ctx, folder, MAX_WATCH_BYTES)).files)
			found.set(watchPath({ agent, name }), file);
	}
	const unheld = (watches: { readonly [id: string]: WatchRecord }, accepted: { readonly [path: string]: unknown }) =>
		Object.keys(held).filter((id) => {
			const record = watches[id];
			return (
				record !== undefined &&
				record.path === held[id]?.path &&
				onlyFoundWatch(record) &&
				!found.has(record.path) &&
				accepted[record.path] === undefined
			);
		});
	const paths = [...found.keys()];
	const records = (await harness.snapshot(Watches, ctx))?.watches ?? {};
	const ids =
		paths.some((path) => watchAt(records, path) === undefined) ||
		unheld(records, (await harness.snapshot(Accepted, ctx))?.files ?? {}).length > 0
			? await harness.commit(async (tx) => {
					const { watches } = await tx.doc(Watches);
					for (const id of unheld(watches, (await tx.doc(Accepted)).files)) delete watches[id];
					return paths.map((path) => identifyWatch(watches, path));
				}, ctx)
			: paths.map((path) => watchAt(records, path) as string);
	return new Map(paths.map((path, i) => [ids[i] as string, found.get(path) as BoxFile]));
}

/** The agents' folders in the box, by agent; none while `agents` is no real folder. */
async function agentFolders(workspace: Workspace, ctx: Context): Promise<string[]> {
	if (!(await realFolder(workspace, "agents", ctx))) return [];
	const listed = await workspace.env().listDir(`${workspace.root}/agents`, ctx);
	if (!listed.ok) {
		if (listed.error.code === "not_found") return [];
		throw listed.error;
	}
	return listed.value.flatMap((entry) =>
		entry.kind === "directory" && AGENT_NAME.test(entry.name) ? [entry.name] : [],
	);
}

/** The file of the watch at `ref` in the box, read from its own folder alone; none while that is no real folder. */
async function watchFile(workspace: Workspace, ref: WatchRef, ctx: Context): Promise<BoxFile | undefined> {
	for (const folder of watchFolders(ref)) if (!(await realFolder(workspace, folder, ctx))) return undefined;
	return (await boxFiles(workspace, ctx, watchFolder(ref), MAX_WATCH_BYTES)).files.get(ref.name);
}

/**
 * A refusal as the owner is answered it. One for a watch's folder (`FolderRefused`, by its typed cause, never its
 * words) says the band's computer's state while that is not up, in the words the app says it with: nothing in it can be
 * read then, whichever folder was asked for. Else it names the folder as the owner knows it, by its agent's name, never
 * a path; what the box said stays the log's (`detail`). Anything else is passed on as it is.
 */
export async function forOwner(
	harness: Harness,
	workspace: Workspace,
	error: unknown,
	ctx: Context = context,
): Promise<unknown> {
	if (!(error instanceof FolderRefused)) return error;
	const { folder, link, detail } = error.trouble;
	const computer = workspace.computer?.() ?? "up";
	if (link !== true && computer !== "up") return new BadRequest(COMPUTER_NOT_UP[computer], 503, detail);
	const agent = folderAgent(folder);
	const whose = agent === undefined ? undefined : `${await agentWordsIn(harness, agent, ctx)}'s`;
	const named =
		whose === undefined
			? folder === watchFolder({})
				? "The shared watches folder"
				: "The agents folder"
			: folder === watchFolder({ agent })
				? `${whose} watches folder`
				: `${whose} folder`;
	return new BadRequest(
		`${named} ${link === true ? "is a link or a file, not a folder" : "cannot be read"}: fix it in the workspace`,
		409,
		detail,
	);
}

/** Watch `id`'s record, as a request names it; refused, 404, when the store has no such watch. */
async function known(harness: Harness, id: string, ctx: Context): Promise<WatchRecord> {
	const record = (await harness.snapshot(Watches, ctx))?.watches[id];
	// one the owner removed is no watch to act on: a file at its path since is another watch's
	if (record === undefined || record.gone !== undefined) throw new BadRequest("that watch is gone", 404);
	return record;
}

/** The words that can end a watch on the kind `ref` names (`github:pull_request:…`), as its definition says. */
function endsOf(connection: string, ref: string) {
	const follow = shippedDefinition(connection)?.objects?.[ref.split(":")[1] ?? ""]?.follow;
	return follow === undefined ? undefined : Object.keys(follow.ends);
}

/** How a watch stands, in the one word its row shows. */
function stateOf(view: Omit<WatchView, "state">, record: WatchRecord): WatchState {
	if (view.change !== undefined) return "allow";
	if (record.done !== undefined) return "done";
	if (record.paused !== undefined) return "paused";
	if (view.failed !== undefined) return "failing";
	return "active";
}

/** The read of the object switched off now, as its next look would find it: what its row says, whatever its last look was. */
function offRead(
	off: { readonly [tool: string]: "owner" | "waiting" },
	connection: string,
	ref: string,
): OffRead | undefined {
	const definition = shippedDefinition(connection);
	const kind = definition?.objects?.[ref.split(":")[1] ?? ""];
	if (definition === undefined || kind === undefined) return undefined;
	for (const read of Object.values(kind.reads)) {
		if (read.optional === true) continue;
		const why = off[toolName(connection, read.tool)];
		if (why !== undefined) return { tool: read.tool, why, service: definition.service };
	}
	return undefined;
}

/**
 * Every watch, accepted or only in the box, with the change the box holds and its state: each agent's own and the
 * shared ones, by the id the store holds for each, a name shared by several being several watches.
 */
export async function watches(
	harness: Harness,
	workspace: Workspace,
	ctx: Context = context,
	signIns?: SignInWaits,
	/** Whether an account must sign in again now, as Connections draws it: a watch reads it here, and keeps none of it. */
	staleOf?: Capabilities["staleOf"],
): Promise<WatchView[]> {
	const accepted = (await harness.snapshot(Accepted, ctx))?.files ?? {};
	const readings = (await harness.snapshot(Followed, ctx))?.objects ?? {};
	const offNow = (await harness.snapshot(Connected, ctx))?.off ?? {};
	const now = Date.now();
	let boxed: Map<string, BoxFile> | undefined;
	try {
		boxed = await watchFiles(harness, workspace, ctx);
	} catch {
		// the box is down: what is in effect still shows
	}
	// read after the box: a file found there has its record by now
	const records = (await harness.snapshot(Watches, ctx))?.watches ?? {};
	const ids = Object.keys(records).filter(
		(id) =>
			records[id]?.gone === undefined && (accepted[records[id]?.path ?? ""] !== undefined || boxed?.has(id) === true),
	);
	// the live watches each agent follows each object with, as the store resolved them: two of one, and the owner is told
	const following = new Map<string, string[]>();
	for (const id of ids) {
		const record = records[id] as WatchRecord;
		if (accepted[record.path] === undefined || record.key === undefined || record.done !== undefined) continue;
		const at = JSON.stringify([watchAgent(record), record.key]);
		following.set(at, [...(following.get(at) ?? []), id]);
	}
	// each watch's account as Connections draws it now, by the watch's reading key (`<connection>/<account>/…`)
	const staleNow = new Map<string, string>();
	for (const id of staleOf === undefined ? [] : ids) {
		const key = records[id]?.key;
		const [name, account] = key?.split("/") ?? [];
		if (key === undefined || name === undefined || account === undefined || account === "") continue;
		const stale = await staleOf?.(name, account, ctx);
		if (stale !== undefined) staleNow.set(key, staleWords(stale.service, stale.auth));
	}
	// the provider each agent's chat thinks with, by agent, when its sign-in fails to renew: waking that agent waits
	const failing = (await harness.snapshot(SignInTrouble, ctx))?.providers ?? {};
	const signInWaiting = new Map<string, SignInWait>();
	if (signIns !== undefined && Object.keys(failing).length > 0)
		for (const agent of new Set(ids.map((id) => watchAgent(records[id] as WatchRecord)))) {
			const provider = await signIns.chat(agent);
			const fails = provider === undefined ? undefined : failing[provider];
			if (provider !== undefined && fails !== undefined)
				signInWaiting.set(agent, signInWait(provider, fails, signIns.name));
		}
	const views = ids.map((id): WatchView => {
		const record = records[id] as WatchRecord;
		const place = watchRef(record);
		const { name } = place;
		const file = accepted[record.path];
		const box = boxed?.get(id);
		const change: WatchView["change"] =
			boxed === undefined
				? undefined
				: box === undefined
					? file === undefined || record.edit?.base === null
						? undefined
						: { kind: "removed" }
					: "unreadable" in box
						? { kind: file === undefined ? "added" : "changed", errors: [`${record.path}: ${box.unreadable}`] }
						: shaOf(box.text) === file?.sha || shaOf(box.text) === record.edit?.base
							? undefined
							: {
									kind: file === undefined ? "added" : "changed",
									// its agent asked for it only when its own tool wrote exactly these bytes
									...(record.asked?.includes(shaOf(box.text)) ? { asked: true as const } : {}),
									...fileView(name, shaOf(box.text), box.text),
								};
		// the reference its card is read by: as the record says, else from its reading's key (connection/account/rest)
		const ref =
			record.ref ??
			(record.key === undefined
				? undefined
				: `${record.key.split("/")[0] ?? ""}:${record.key.split("/").slice(2).join("/")}`);
		const ends = record.connection === undefined || ref === undefined ? undefined : endsOf(record.connection, ref);
		const version = record.key === undefined ? undefined : readings[record.key]?.version;
		const object =
			record.key === undefined || ref === undefined || record.name === undefined || record.connection === undefined
				? undefined
				: {
						key: record.key,
						ref,
						name: record.name,
						connection: record.connection,
						service: record.service ?? record.connection,
						...(record.account === undefined ? {} : { account: record.account }),
						...(ends === undefined ? {} : { ends }),
						...(version === undefined ? {} : { version }),
					};
		// the owner's switch as it is now: a row never says Stopped once the tool is back on, nor waits a look to say so
		const off =
			record.done !== undefined || record.connection === undefined || ref === undefined
				? undefined
				: offRead(offNow, record.connection, ref);
		// its account as Connections draws it now: a row says to sign in again for as long as that is so, and no longer
		const stale = record.done !== undefined || record.key === undefined ? undefined : staleNow.get(record.key);
		const waits =
			file === undefined || record.done !== undefined || record.paused !== undefined
				? undefined
				: signInWaiting.get(watchAgent(record));
		const twins =
			record.key === undefined
				? []
				: (following.get(JSON.stringify([watchAgent(record), record.key])) ?? []).filter((each) => each !== id);
		const view = {
			id,
			name,
			path: record.path,
			...(place.agent === undefined ? { shared: true as const } : {}),
			...(file === undefined ? {} : { accepted: fileView(name, file.sha, file.text) }),
			...(change === undefined ? {} : { change }),
			...(twins.length === 0 || record.done !== undefined ? {} : { twins }),
			agent: watchAgent(record),
			...(object === undefined ? {} : { object }),
			...(record.looked === undefined ? {} : { looked: record.looked }),
			...(record.next === undefined || record.paused !== undefined || record.done !== undefined
				? {}
				: { next: record.next }),
			...(record.saw === undefined ? {} : { saw: [...record.saw] }),
			...(record.sawAt === undefined ? {} : { sawAt: record.sawAt }),
			...(off !== undefined
				? {
						failed: {
							at: record.failed?.off === true ? record.failed.at : now,
							why: offWords(off),
							since: record.failed?.off === true ? record.failed.since : now,
							off: true as const,
						},
					}
				: stale !== undefined
					? { failed: { at: now, why: stale, since: now, stale: true as const } }
					: record.failed === undefined || record.failed.off === true
						? {}
						: {
								failed: {
									at: record.failed.at,
									why: record.failed.why,
									since: record.failed.since,
									...(record.failed.run === undefined ? {} : { run: true as const }),
								},
							}),
			...(record.last === undefined ? {} : { lastRun: record.last }),
			...(record.behind === undefined || record.done !== undefined ? {} : { behind: record.behind }),
			...(record.pages === undefined || record.done !== undefined
				? {}
				: { pages: { since: Math.min(...Object.values(record.pages).map((walk) => walk.since)) } }),
			...(record.paused === undefined ? {} : { paused: record.paused }),
			...(waits === undefined ? {} : { waits }),
			...(record.done === undefined ? {} : { done: { ...record.done } }),
			...(record.allowed?.length ? { allowed: [...record.allowed] } : {}),
		};
		return { ...view, state: stateOf(view, record) };
	});
	// a change that would follow something else says what, and instead of what
	const moving = await retargets(
		harness,
		views.flatMap((view) => {
			const box = boxed?.get(view.id);
			const file = accepted[view.path];
			return view.change?.kind === "changed" && box !== undefined && "text" in box && file !== undefined
				? [{ id: view.id, name: view.name, agent: view.agent, from: file.text, to: box.text }]
				: [];
		}),
		ctx,
	);
	// a watch whose connection, as listed now, cannot read its kind says so, whatever its last look was: it reads
	// nothing. Its row judges the file in effect; a change waiting is judged on its own, and says why none can allow it
	const texts = (text: (view: (typeof views)[number]) => string | undefined) =>
		views.flatMap((view) => {
			const found = view.done === undefined ? text(view) : undefined;
			return found === undefined ? [] : [{ id: view.id, name: view.name, text: found }];
		});
	const standing = await unreadables(
		harness,
		texts((view) => accepted[view.path]?.text),
		ctx,
	);
	const waiting = await unreadables(
		harness,
		texts((view) => {
			const box = boxed?.get(view.id);
			return view.change !== undefined && view.change.kind !== "removed" && box !== undefined && "text" in box
				? box.text
				: undefined;
		}),
		ctx,
	);
	return (
		views
			.map((view) => {
				const retarget = moving.get(view.id);
				const why = standing.get(view.id)?.why;
				const refused = waiting.get(view.id)?.refused;
				const shown =
					why === undefined
						? view
						: { ...view, unreadable: why, state: view.state === "active" ? ("failing" as const) : view.state };
				return shown.change === undefined || shown.change.kind === "removed"
					? shown
					: {
							...shown,
							change: {
								...shown.change,
								...(retarget === undefined ? {} : { retarget }),
								...(refused === undefined ? {} : { unreadable: refused }),
							},
						};
			})
			// an id says nothing to order by: among watches of one name, by where their files are
			.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
	);
}

/**
 * For each of `files`, a watch's file by its id, why it would read nothing: its connection, with the tools its server
 * lists now, cannot read what it follows (`cannotRead`); none for one it can, or that resolves to nothing. From a
 * snapshot: a list writes nothing.
 */
async function unreadables(
	harness: Harness,
	files: readonly { id: string; name: string; text: string }[],
	ctx: Context,
): Promise<Map<string, Unreadable>> {
	const out = new Map<string, Unreadable>();
	if (files.length === 0) return out;
	const doc = await harness.snapshot(Connected, ctx);
	if (doc === undefined) return out;
	for (const { id, name, text } of files) {
		const parsed = parseWatch(name, text);
		const unreadable = "watch" in parsed ? unreadableIn(doc, parsed.watch.object) : undefined;
		if (unreadable !== undefined) out.set(id, unreadable);
	}
	return out;
}

/**
 * For each change waiting that would make a watch follow another object or account than its file in effect: what it
 * follows now and what it would, as `targetOf` resolves them (a file that resolves to nothing is shown by its own
 * object and account lines). In a commit that writes nothing.
 */
async function retargets(
	harness: Harness,
	changes: readonly { id: string; name: string; agent: string; from: string; to: string }[],
	ctx: Context,
): Promise<Map<string, { from: WatchTargetView; to: WatchTargetView }>> {
	if (changes.length === 0) return new Map();
	const shown = (target: WatchTarget | undefined, name: string, text: string): WatchTargetView => {
		if (target !== undefined)
			return {
				name: target.name,
				ref: target.ref,
				...(target.account === undefined ? {} : { account: target.account }),
			};
		const parsed = parseWatch(name, text);
		return "watch" in parsed
			? { name: parsed.watch.object, ...(parsed.watch.account === undefined ? {} : { account: parsed.watch.account }) }
			: { name: "a file that does not parse" };
	};
	return harness.commit(async (tx) => {
		const out = new Map<string, { from: WatchTargetView; to: WatchTargetView }>();
		for (const { id, name, agent, from, to } of changes) {
			const before = await targetOf(tx, agent, name, from);
			const after = await targetOf(tx, agent, name, to);
			if (before === undefined || after === undefined || before.key !== after.key)
				out.set(id, { from: shown(before, name, from), to: shown(after, name, to) });
		}
		return out;
	}, ctx);
}

/**
 * The watch a request acts on, `id` as its path names it, from a client that speaks `api`. Below API 1 a watch's id was
 * its name alone (before agents had folders): a bare name from such a client may mean the shared watch of that name or
 * an agent's own, so it is refused and told to update, never resolved to whichever exists (DESIGN.md "Watches"). A
 * minted id, or `<agent>/<name>`, is no name that client sent, so it stands. This is the one place a watch id's shape is
 * read.
 */
export function requested(id: string, api: number): string {
	if (api >= 1 || MINTED_WATCH.test(id) || id.includes("/")) return id;
	throw new BadRequest(
		`this app names a watch by its name alone, ${id}, which may be a shared watch or an agent's own: update the app, then try again`,
	);
}

/**
 * Allow the box's change to watch `id`, as the owner saw it: `sha` is the hash of the text shown, or null for a
 * removal. A file changed since is refused, as is one that does not parse. Its task follows at once.
 */
export async function accept(
	harness: Harness,
	workspace: Workspace,
	reconcile: Reconcile,
	look: (harness: Harness, id: string, ctx: Context) => Promise<Looked>,
	id: string,
	sha: string | null,
	now: number,
	ctx: Context = context,
): Promise<void> {
	const { path } = await known(harness, id, ctx);
	const ref = watchRef({ path });
	const box = await watchFile(workspace, ref, ctx);
	if (sha === null) {
		if (box !== undefined) throw new BadRequest(`${path} is back in the box: look again`, 409);
		await harness.commit(async (tx) => {
			await unaccept(tx, path, now);
			retire((await tx.doc(Watches)).watches[id], now);
			await log(tx, { at: now, watch: id, what: "You removed it" });
		}, ctx);
	} else {
		if (box === undefined || "unreadable" in box || shaOf(box.text) !== sha)
			throw new BadRequest(`${path} changed since you saw it: look again`, 409);
		const parsed = parseWatch(ref.name, box.text);
		if ("errors" in parsed) throw new BadRequest(parsed.errors.join("\n"));
		const before = await harness.commit(async (tx) => {
			const record = (await tx.doc(Watches)).watches[id];
			if (record === undefined) throw new BadRequest("that watch is gone", 404);
			// a watch wakes the agent its folder names, or a shared one's: allowed only for one that is there to wake
			// (archived first: an archived agent is accepted as no agent at all, which would say less)
			const runsAs = watchAgent(record);
			if (await isArchived(tx, runsAs))
				throw new BadRequest(`${await agentWords(tx, runsAs)} is archived: restore it first`, 409);
			const owner = ref.agent;
			if (owner !== undefined && (await acceptedAgent(tx, owner)) === undefined)
				throw new BadRequest(`${agentPath(owner)} is no agent: a watch in its folder has no one to wake`, 409);
			// what it would follow, new or changed, its connection as listed now cannot read: refused in words, so the
			// owner never allows what reads nothing (a change is not looked at first, as a new watch is)
			const unreadable = await unreadableNow(tx, parsed.watch.object);
			if (unreadable !== undefined) throw new BadRequest(unreadable.refused, 409);
			const files = (await tx.doc(Accepted)).files;
			const before = files[path] !== undefined;
			files[path] = { sha, text: box.text, at: now };
			record.allowed = [...(record.allowed ?? []).filter((each) => each !== sha), sha].slice(-ALLOWED_KEPT);
			await log(tx, { at: now, watch: id, what: before ? "You allowed its change" : "You allowed it" });
			return before;
		}, ctx);
		// a new watch's first look comes before it is live, as when the owner follows: its baseline, whatever holds
		// the task back (Pause all), and a first look that fails makes no watch
		if (!before) {
			const first = await look(harness, id, ctx);
			if (first.outcome === "failed" || first.outcome === "gone") {
				await harness.commit(async (tx) => {
					const files = (await tx.doc(Accepted)).files;
					if (files[path]?.sha === sha) delete files[path];
				}, ctx);
				throw new BadRequest(first.outcome === "failed" ? `it could not be read: ${first.why}` : "it is gone", 502);
			}
		}
	}
	await reconcile(harness, ctx);
}

/** Mark `record` removed by the owner, `at`: its id is done (`WatchRecord.gone`). */
function retire(record: WatchRecord | undefined, at: number): void {
	if (record !== undefined) record.gone ??= at;
}

/** Decline the box's change to watch `id`: the accepted file is written back, or a new one removed. */
export async function decline(harness: Harness, workspace: Workspace, id: string, ctx: Context = context) {
	const { path } = await known(harness, id, ctx);
	const file = (await harness.snapshot(Accepted, ctx))?.files[path];
	// never written or removed through a link: that file is some other folder's
	for (const folder of watchFolders(watchRef({ path })))
		if (!(await realFolder(workspace, folder, ctx))) throw new FolderRefused({ folder, link: true });
	const env = workspace.env();
	const at = `${workspace.root}/${path}`;
	if (file !== undefined) return write(env, workspace, at, file.text, ctx);
	const removed = await env.remove(at, { force: true }, ctx);
	if (!removed.ok) throw removed.error;
}

/** Remove watch `id`, as the owner: its file goes from the box and the store, and it never looks again. */
export async function remove(
	harness: Harness,
	workspace: Workspace,
	reconcile: Reconcile,
	id: string,
	now: number,
	ctx: Context = context,
): Promise<void> {
	const { path } = await known(harness, id, ctx);
	// its box file goes, unless a folder on its way is a link: that file is some other folder's, never removed through it
	let real = true;
	for (const folder of watchFolders(watchRef({ path }))) real &&= await realFolder(workspace, folder, ctx);
	if (real) {
		const removed = await workspace.env().remove(`${workspace.root}/${path}`, { force: true }, ctx);
		if (!removed.ok) throw removed.error;
	}
	await harness.commit(async (tx) => {
		const files = (await tx.doc(Accepted)).files;
		// whatever was in effect, the id is done: a file written at its path again is a watch of its own
		retire((await tx.doc(Watches)).watches[id], now);
		if (files[path] === undefined) return;
		delete files[path];
		await log(tx, { at: now, watch: id, what: "You removed it" });
	}, ctx);
	await reconcile(harness, ctx);
}

/** Pause watch `id` (or resume it), as the owner: in effect at once. Whether there is such a watch. */
export async function pause(
	harness: Harness,
	reconcile: Reconcile,
	id: string,
	paused: boolean,
	now: number,
	ctx: Context = context,
): Promise<boolean> {
	const found = await harness.commit(async (tx) => {
		const watch = await acceptedWatch(tx, id);
		const record = (await tx.doc(Watches)).watches[id];
		if (watch === undefined || record === undefined) return false;
		if (paused) record.paused = "owner";
		else if (record.paused !== undefined) {
			delete record.paused;
			// it looks again at once, and what changed meanwhile comes as one wake that says so; its wakes a day count
			// from the resume
			delete record.next;
			record.resumed = now;
			record.wakes = [];
		}
		await log(tx, { at: now, watch: id, what: paused ? "You paused it" : "You resumed it" });
		return true;
	}, ctx);
	if (found) await reconcile(harness, ctx);
	return found;
}

/**
 * What the owner changes in a watch, from its detail: what ends it (null: any of the kind's ends), the most times it
 * may wake in a day, what matters.
 */
export type WatchChange = { readonly until?: string | null; readonly wakesADay?: number; readonly ask?: string };

/**
 * Change watch `id` as the owner: what ends it, its wakes a day and what matters; `sha` is the version in effect they
 * saw. Only the lines changed are rewritten, every other byte kept. It is the owner's edit, so it takes effect at
 * once: the store
 * accepts the new text and notes that the box still needs it, then the box gets it and the note goes, then the task
 * reads the new file. Refused when the version in effect is not the one shown, when `until` is none of the kind's
 * ends, or when the box holds a change of its own waiting to be allowed: an edit over it would allow what the owner
 * never saw. A restart between the two writes finishes the box's (`finishEdits`).
 */
export async function changeWatch(
	harness: Harness,
	workspace: Workspace,
	reconcile: Reconcile,
	id: string,
	change: WatchChange,
	sha: string,
	now: number,
	ctx: Context = context,
): Promise<void> {
	if (change.ask !== undefined && (change.ask.trim() === "" || change.ask.length > 8000))
		throw new BadRequest("say what matters in a few lines");
	const record = (await harness.snapshot(Watches, ctx))?.watches[id];
	const file = record === undefined ? undefined : (await harness.snapshot(Accepted, ctx))?.files[record.path];
	if (record === undefined || file === undefined) throw new BadRequest("that watch is gone", 404);
	const { path } = record;
	const ref = watchRef(record);
	if (file.sha !== sha) throw new BadRequest("it changed since you saw it: look again", 409);
	const box = await watchFile(workspace, ref, ctx);
	if (box !== undefined && "unreadable" in box)
		throw new BadRequest("it has a change waiting for you to allow it: answer that first", 409);
	const pending = record.edit;
	// the box holds what is in effect, or what was before an edit of the owner's it does not hold yet
	const base = box === undefined ? null : shaOf(box.text);
	if (base !== sha && !(pending?.sha === sha && pending.base === base))
		throw new BadRequest("it has a change waiting for you to allow it: answer that first", 409);
	// its folders are looked at before the commit that would keep the edit: a refusal keeps nothing
	const state = await folderState(workspace.env(), workspace.root, ref, ctx);
	if (typeof state === "object") throw new FolderRefused(state);
	let text: string | undefined = file.text;
	if (change.until !== undefined) text = withUntil(text, change.until);
	if (change.wakesADay !== undefined && text !== undefined) text = withWakesADay(text, change.wakesADay);
	if (change.ask !== undefined && text !== undefined) text = withAsk(text, change.ask);
	const parsed = text === undefined ? undefined : parseWatch(ref.name, text);
	if (text === undefined || parsed === undefined || "errors" in parsed)
		throw new BadRequest(
			parsed !== undefined && "errors" in parsed ? parsed.errors.join("; ") : "it has no frontmatter",
		);
	const changed = shaOf(text);
	if (changed === sha) return;
	const edited = text;
	const until = change.until;
	await harness.commit(async (tx) => {
		const files = (await tx.doc(Accepted)).files;
		if (files[path]?.sha !== sha) throw new BadRequest("it changed since you saw it: look again", 409);
		if (typeof until === "string") {
			const found = await followed(tx, parsed.watch.object);
			const ends = found === undefined ? [] : Object.keys(found.kind.follow.ends);
			if (!ends.includes(until))
				throw new BadRequest(
					found === undefined
						? await cannotFollow(tx, parsed.watch.object)
						: ends.length === 0
							? "nothing ends it: leave until out"
							: `until is one of ${ends.join(", ")}`,
				);
		}
		files[path] = { sha: changed, text: edited, at: now };
		const kept = (await tx.doc(Watches)).watches[id];
		if (kept === undefined) throw new BadRequest("that watch is gone", 404);
		kept.edit = { sha: changed, base };
		await log(tx, { at: now, watch: id, what: "You changed it" });
	}, ctx);
	await finishEdit(harness, workspace, id, ctx);
	await reconcile(harness, ctx);
}

/**
 * Write an owner's edit of watch `id` into the box, if one waits: the box gets the accepted text unless it changed to
 * something else since (then that is a change of the box's own, which waits to be allowed), and the note goes.
 */
async function finishEdit(harness: Harness, workspace: Workspace, id: string, ctx: Context): Promise<void> {
	const found = (await harness.snapshot(Watches, ctx))?.watches[id];
	const edit = found?.edit;
	if (found === undefined || edit === undefined) return;
	const ref = watchRef(found);
	const file = (await harness.snapshot(Accepted, ctx))?.files[found.path];
	const box = await watchFile(workspace, ref, ctx);
	const text = box === undefined ? undefined : "unreadable" in box ? null : box.text;
	const held =
		edit.base === null ? text === undefined : text !== undefined && text !== null && shaOf(text) === edit.base;
	if (file?.sha === edit.sha && held) {
		if (edit.base === null) {
			const made = await workspace.env().createDir(`${workspace.root}/${watchFolder(ref)}`, { recursive: true }, ctx);
			if (!made.ok) throw made.error;
		}
		for (const folder of watchFolders(ref))
			if (!(await realFolder(workspace, folder, ctx)))
				throw new Error(`${folder} is not a folder: the box keeps no copy`);
		await write(workspace.env(), workspace, `${workspace.root}/${found.path}`, file.text, ctx);
	}
	await harness.commit(async (tx) => {
		const record = (await tx.doc(Watches)).watches[id];
		if (record?.edit?.sha === edit.sha) delete record.edit;
	}, ctx);
}

/** Finish every owner's edit the box does not hold yet: on start, after a restart cut one short. */
export async function finishEdits(harness: Harness, workspace: Workspace, ctx: Context = context): Promise<void> {
	const records = (await harness.snapshot(Watches, ctx))?.watches ?? {};
	for (const [id, record] of Object.entries(records))
		if (record.edit !== undefined) await finishEdit(harness, workspace, id, ctx);
}

/** What the owner follows from an object's card or the panel: whose watch, what, as whom, until what, and what matters. */
export type NewWatch = {
	readonly agent: string;
	readonly object: string;
	readonly account?: string;
	readonly until?: string;
	readonly ask?: string;
};

/**
 * Follow an object as the owner, from its card or the panel: a file the daemon writes as the owner's own, in effect at
 * once, for agent `agent`, whose chat it wakes. The first look comes before the watch is live: it is the baseline,
 * and a first look that fails makes no watch, the refusal saying why. Its id, which that commit mints, and its name.
 */
export async function createWatch(
	harness: Harness,
	workspace: Workspace,
	reconcile: Reconcile,
	look: (harness: Harness, id: string, ctx: Context) => Promise<Looked>,
	made: NewWatch,
	now: number,
	ctx: Context = context,
): Promise<{ readonly id: string; readonly name: string }> {
	const object = made.object.trim();
	if (object === "" || object.length > 500) throw new BadRequest("give the link of what to follow");
	const ask =
		(made.ask ?? "").trim() === "" ? "Tell me what changed, in a line, when it matters." : (made.ask as string);
	if (ask.length > 8000) throw new BadRequest("say what matters in a few lines");
	const accepted = (await harness.snapshot(Accepted, ctx))?.files ?? {};
	if (!activeAgents(accepted).includes(made.agent)) throw new BadRequest(`there is no agent named ${made.agent}`, 404);
	// the agent's and the shared files as the tool reads them: what cannot be read as a watch is still there
	const texts = await boxWatchTexts(workspace.env(), workspace.root, made.agent, ctx);
	// the folders it may be kept in, looked at before the commit that would keep it: a refusal keeps nothing
	const folders = {
		own: await folderState(workspace.env(), workspace.root, { agent: made.agent }, ctx),
		shared: await folderState(workspace.env(), workspace.root, {}, ctx),
	};
	const { id, name, path, sha, before, earlier } = await harness.commit(async (tx) => {
		if (await isArchived(tx, made.agent))
			throw new BadRequest(`${await agentWords(tx, made.agent)} is archived: restore it first`, 409);
		const found = await followed(tx, object);
		if (found === undefined) throw new BadRequest(await cannotFollow(tx, object), 404);
		// a kind its connection, as listed now, cannot read is never followed: refused in words, nothing kept
		const unreadable = await unreadableNow(tx, object);
		if (unreadable !== undefined) throw new BadRequest(unreadable.refused, 409);
		const ends = Object.keys(found.kind.follow.ends);
		if (made.until !== undefined && !ends.includes(made.until))
			throw new BadRequest(
				ends.length === 0 ? "nothing ends it: leave until out" : `until is one of ${ends.join(", ")}`,
			);
		const { watches } = await tx.doc(Watches);
		const picked = await accountFor(tx, made.agent, found.connection, made.account);
		if ("refused" in picked) throw new BadRequest(picked.refused, 409);
		// which watch is the agent, the connection, the object as it canonically is and the account; never its words.
		// Matched against every file of the agent's in effect or waiting by what each actually follows
		const key = readingKey(picked.account, refKey(found.ref, found.connection.objects ?? {}));
		const chosen = await watchFor(tx, made.agent, key, texts);
		if ("taken" in chosen)
			throw new BadRequest(
				chosen.unreadable === true
					? `${chosen.taken} holds something that cannot be read as a watch: it is not replaced`
					: `${chosen.taken} holds a watch on something else: it is not replaced`,
				409,
			);
		const { path } = chosen;
		const ref = watchRef({ path });
		const state = ref.agent === undefined ? folders.shared : folders.own;
		if (typeof state === "object") throw new FolderRefused(state);
		// one agent follows an object as one account once while that watch lives: following it again starts afresh once
		// it ended
		if (chosen.as === "live")
			throw new BadRequest(`${await agentWords(tx, made.agent)} already follows it (${path})`, 409);
		const files = (await tx.doc(Accepted)).files;
		// a change of that identity waiting in the box is the agent's ask, never written over unseen
		const box = texts.get(path);
		// copies: the commit that puts them back, should the first look fail, is another
		const held = files[path];
		const before = held === undefined ? undefined : { ...held };
		if (chosen.as === "waiting" || (box !== undefined && (box === null || shaOf(box) !== before?.sha)))
			throw new BadRequest(`${path} waits for you to allow or decline it: answer that first`, 409);
		const text = watchText({
			object,
			...(picked.id === undefined ? {} : { account: picked.id }),
			...(made.until === undefined ? {} : { until: made.until }),
			ask,
		});
		const parsed = parseWatch(ref.name, text);
		if ("errors" in parsed) throw new BadRequest(parsed.errors.join("; "));
		const sha = shaOf(text);
		// following again what it followed until it ended starts that watch afresh: a new record under the id it had,
		// the box's file replaced
		const was = watchAt(watches, path);
		const earlier = was === undefined ? undefined : (JSON.parse(JSON.stringify(watches[was])) as WatchRecord);
		const id = identifyWatch(watches, path);
		files[path] = { sha, text, at: now };
		watches[id] = { path, agent: made.agent, edit: { sha, base: before?.sha ?? null }, since: now, sha };
		await log(tx, { at: now, watch: id, what: "You made it" });
		return { id, name: ref.name, path, sha, before, earlier };
	}, ctx);
	// the first look, before the watch is live: its baseline
	const first = await look(harness, id, ctx);
	if (first.outcome === "failed" || first.outcome === "gone") {
		// no watch: what was there before stays as it was, and the id stays its file's
		await harness.commit(async (tx) => {
			const files = (await tx.doc(Accepted)).files;
			if (files[path]?.sha !== sha) return;
			const { watches } = await tx.doc(Watches);
			if (before === undefined) delete files[path];
			else files[path] = before;
			watches[id] = earlier ?? { path };
		}, ctx);
		throw new BadRequest(first.outcome === "failed" ? `it could not be read: ${first.why}` : "it is gone", 502);
	}
	await finishEdit(harness, workspace, id, ctx);
	await reconcile(harness, ctx);
	return { id, name };
}

/**
 * Before the owner's Check now on watch `id`, click `key`: when its connection, as listed, cannot read what it follows,
 * or listed no tools at all, list that connection's tools again first (`relist`), so a server that came to offer them (with no new version, which
 * nothing else relists for) is read with now. Only then: a healthy watch's Check now asks the service for nothing more,
 * a click already taken asks for nothing at all, and no look ever relists on its own. A listing that fails throws the
 * connection's problem, in its words, and nothing looks. Whether it relisted.
 */
export async function relistUnreadable(
	harness: Harness,
	id: string,
	key: string,
	relist: (connection: string) => Promise<void>,
	ctx: Context = context,
): Promise<boolean> {
	const record = (await harness.snapshot(Watches, ctx))?.watches[id];
	const text = record === undefined ? undefined : (await harness.snapshot(Accepted, ctx))?.files[record.path]?.text;
	const doc = await harness.snapshot(Connected, ctx);
	if (record === undefined || record.done !== undefined || text === undefined || doc === undefined) return false;
	if (record.checked?.includes(key)) return false;
	const parsed = parseWatch(watchRef(record).name, text);
	const connection = "watch" in parsed ? relistsIn(doc, parsed.watch.object) : undefined;
	if (connection === undefined) return false;
	await relist(connection);
	return true;
}

/** Look now at watch `id`'s object, as the owner; once per click `key`. */
export async function checkNow(
	check: (id: string, key: string) => Promise<Looked | { readonly outcome: "already" }>,
	id: string,
	key: string,
): Promise<Looked | { readonly outcome: "already" }> {
	if (!/^[A-Za-z0-9-]{1,64}$/.test(key)) throw new BadRequest("key names the click: letters, digits and dashes");
	try {
		return await check(id, key);
	} catch (error) {
		if (error instanceof WatchRefused) throw new BadRequest(error.message, error.status, error.detail);
		throw error;
	}
}

/**
 * When each of `records` was taken out of effect, by id: its record's `gone`, which the commit that removed it wrote,
 * so a later routine or watch at the same path is never said to be removed. A record a build before `gone` left has
 * none: its file's removal (`removed`, by path) stands for it while no file is in effect at that path.
 */
export function removedById(
	records: { readonly [id: string]: { readonly path: string; readonly gone?: number } },
	accepted: {
		readonly removed?: { readonly [path: string]: number };
		readonly files?: { readonly [path: string]: unknown };
	},
): { [id: string]: number } {
	const removed = accepted.removed ?? {};
	const files = accepted.files ?? {};
	return Object.fromEntries(
		Object.entries(records).flatMap(([id, { path, gone }]) => {
			const at = gone ?? (files[path] === undefined ? removed[path] : undefined);
			return at === undefined ? [] : [[id, at]];
		}),
	);
}

/** The watches the owner took out of effect, by id: when (`removedById`). */
export async function watchesRemoved(
	harness: Harness,
	accepted: Parameters<typeof removedById>[1],
	ctx: Context = context,
): Promise<{ [id: string]: number }> {
	return removedById((await harness.snapshot(Watches, ctx))?.watches ?? {}, accepted);
}
