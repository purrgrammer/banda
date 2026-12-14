/**
 * The daemon: the one process that opens the store. It holds an exclusive lock on `<home>/daemon.lock` for its
 * lifetime, which the OS releases when the process dies, and publishes its port and token in `<home>/daemon.json`.
 */
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { CredentialStore, MutableModels } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import {
	AgentDoc,
	type ConversationId,
	defineExtension,
	type Harness,
	type HarnessSettings,
	type ModelRef,
	type TaskId,
} from "@earendil-works/pi-durable";
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import { DEFAULT_IMAGE_LIMITS } from "@earendil-works/pi-durable/tools";
import { type Box, type BoxKind, type BoxSetup, chooseBox, HOST_WARNING, openBox } from "./box/box.ts";
import { Refused } from "./box/browser.ts";
import {
	browserTools,
	giveBrowserBack,
	type KeyPlace,
	keepSignedIn,
	openingAt,
	SignedIn,
} from "./box/browser-tools.ts";
import { type Browsers, openBrowsers } from "./box/browsers.ts";
import { attachmentsIn, boxEnv, boxTools } from "./box/tools.ts";
import { webFetchTool } from "./box/web-fetch.ts";
import { registerAccount } from "./core/account-provider.ts";
import { ActivityLog } from "./core/activity.ts";
import { Accepted, AgentChats, agentPath } from "./core/agents.ts";
import { stopArchived } from "./core/archive.ts";
import type { EffectTool } from "./core/ask.ts";
import { allowHost, askHostsTool } from "./core/ask-hosts.ts";
import { avatarInstructionsExtension } from "./core/avatar-instructions.ts";
import { finishRestore } from "./core/backups.ts";
import { BlobStore, Blobs, safeName } from "./core/blobs.ts";
import { ChatReads, readChat } from "./core/chat-reads.ts";
import { compactionExtension, compactionSettings } from "./core/compaction.ts";
import { Companion } from "./core/companion.ts";
import { Connected, secrets } from "./core/connections.ts";
import { pause, pauseRoutine, resume } from "./core/control.ts";
import { registerCustomProviders } from "./core/custom-provider.ts";
import { isCustomProvider } from "./core/custom-providers.ts";
import { GIT_HOSTS, proxyKnows, sweepReceipts } from "./core/egress.ts";
import { dropEmptyReplies } from "./core/empty-replies.ts";
import { backupBeforeUpgrade, migrateHome } from "./core/format.ts";
import { type Gateway, INLINE_IMAGES, mimeOf, OWNER, routeKey } from "./core/gateway.ts";
import { homeIdentity } from "./core/home-identity.ts";
import { guardImages } from "./core/images.ts";
import { cacheLong } from "./core/long-cache.ts";
import { sweepLocalServers } from "./core/mcp-local.ts";
import { MemoryLock, memoryExtension } from "./core/memory.ts";
import { heard, noCredentialExtension, signInFailingExtension } from "./core/model-failure.ts";
import { nowExtension } from "./core/now.ts";
import { onPermissions, Permissions, revoke } from "./core/permissions.ts";
import { backendOf } from "./core/provider-accounts.ts";
import { FileCredentialStore } from "./core/provider-credentials.ts";
import { observeReach } from "./core/reach.ts";
import { Control, RoutineRefused, Routines } from "./core/routines.ts";
import { scrub } from "./core/scrub.ts";
import { Search } from "./core/search.ts";
import { searchService } from "./core/search-service.ts";
import { searchExtension } from "./core/search-tools.ts";
import { defineSignInTrouble, SignInTrouble } from "./core/sign-in-trouble.ts";
import type { SignInWaits } from "./core/sign-in-waits.ts";
import { skillsExtension } from "./core/skills.ts";
import { status } from "./core/status.ts";
import { context, openStore } from "./core/store.ts";
import { timeThinking } from "./core/timing.ts";
import { toolDiscoveryExtension, toolRegistry, toolSearchExtension } from "./core/tool-discovery.ts";
import { isMessageTool } from "./core/toolsets.ts";
import { defineCore, Routes, stop as stopChat, type TurnResult } from "./core/turn.ts";
import { answer, dismissQuestion } from "./core/wait.ts";
import { webSearchTool } from "./core/web-search.ts";
import { CliGateway } from "./gateways/cli.ts";
import { WebGateway } from "./gateways/web.ts";
import { daemonFile, egressCredentials, keepEgressCredential, maxFileBytes, ownerToken, readConfig } from "./home.ts";
import {
	agentWorkingBase,
	finishAgentPublication,
	publicationHistory,
	queueAgentPublication,
} from "./server/agent-publication.ts";
import { accept, agents, create, decline, retryPublication, save, seed, type Workspace } from "./server/agents.ts";
import type { ComputerView, OwnerInput, Posted, RoutedMessage, ViewEvent } from "./server/api.ts";
import { acceptedIconFace } from "./server/avatar-icon-face.ts";
import { bringable, chooseBring } from "./server/bring.ts";
import { type Capabilities, openCapabilities, watchRead } from "./server/capabilities.ts";
import { change, companion, validPicks } from "./server/companion.ts";
import { openDevices } from "./server/devices.ts";
import { BadRequest, handler } from "./server/http.ts";
import { add as addFact, boxMemory, edit as editFact, memory, remove as removeFact } from "./server/memory.ts";
import { openObjects } from "./server/objects.ts";
import { openRemote, type Remote, type RemoteSettings, type RemoteState, remoteSettings } from "./server/remote.ts";
import type { Area, Boot } from "./server/routes/area.ts";
import { AREAS } from "./server/routes/index.ts";
import {
	accept as acceptRoutine,
	control,
	decline as declineRoutine,
	move as moveRoutine,
	remove as removeRoutine,
	requested as requestedRoutine,
} from "./server/routines.ts";
import { searchSettings } from "./server/search-provider.ts";
import { seenBy } from "./server/seen.ts";
import { acceptSkill, acceptSkills, reconcileSkills, saveSkill, skills } from "./server/skills.ts";
import {
	chatContext,
	chatPrompt,
	chats,
	image,
	item,
	items,
	live,
	messageFile,
	type ShellChange,
	shell,
} from "./server/transcript.ts";

/** How often blobs no chat holds are swept. */
const SWEEP_EVERY_MS = 6 * 60 * 60_000;
/** How often every chat's writes sent under a host permission are taken into the store. */
const SENT_SWEEP_MS = 60_000;
/** How soon a proxy that could be neither told nor stopped is tried again. */
const PROXY_RETRY_MS = 5_000;
/** How long `POST /computer/start` waits for the attempt it asked for before it answers with the state as it is. */
const START_WAIT_MS = 20_000;

export type DaemonOptions = {
	readonly home: string;
	/** Loopback port; 0 picks a free one. */
	readonly port?: number;
	/**
	 * pi-ai models; default every built-in provider, keys from the environment. Made from the home's credential store,
	 * a sign-in that stops renewing is told (`core/sign-in-trouble.ts`); a test's or the smoke run's provider may sign in.
	 */
	readonly models?: MutableModels | ((credentials: CredentialStore) => MutableModels);
	readonly settings?: HarnessSettings;
	readonly log?: (line: string) => void;
	/** The built web UI it serves; default `web/dist`. */
	readonly web?: string;
	/** The box the agents work in; default the one `boxKind` names. */
	readonly box?: BoxSetup;
	/** Which box, when `box` is not given: the container (the default), or host mode, asked for by name. */
	readonly boxKind?: BoxKind;
	/**
	 * Tools whose effect leaves the box, each run only as an approved draft or within a permission. None ships yet: a
	 * connection (slice 6) brings the first; tests and the smoke run pass their own.
	 */
	// biome-ignore lint/suspicious/noExplicitAny: an effect tool of any parameters
	readonly effects?: readonly EffectTool<any>[];
	/** Where devices reach it over Iroh; default the config's `remote`, and `BANDA_REMOTE`. */
	readonly remote?: RemoteSettings;
	/** Where the connections banda ships are; default `shipped/connections/` of its install. */
	readonly shipped?: string;
	/**
	 * How the daemon reaches the services its connections name, and a provider checking a key; a test fakes one that is
	 * not on this machine.
	 */
	readonly fetch?: typeof fetch;
};

export type Daemon = {
	readonly port: number;
	/** Settles once the daemon has stopped: `failed` when the store failed under it. */
	readonly stopped: Promise<{ readonly failed: boolean }>;
	close(): Promise<void>;
};

/** How long a close waits for sends in flight: a send still going after it goes again after the restart. */
const SEND_DRAIN_MS = 10_000;

export async function startDaemon(options: DaemonOptions): Promise<Daemon> {
	const { home } = options;
	const log = options.log ?? ((line) => console.error(line));
	// a restore the app made ready takes the home's place here, before the home is locked, made or read
	await finishRestore(home, { log });
	await mkdir(home, { recursive: true, mode: 0o700 });
	const lock = acquireLock(home);
	let harness: Harness | undefined;
	let search: Search | undefined;
	let box: Box | undefined;
	let browsers: Browsers | undefined;
	let server: Server | undefined;
	let remote: Remote | undefined;
	/** The endpoint binding, or bound: at most one at a time. */
	let binding: Promise<Remote> | undefined;
	/** Where remote reach stands (`DevicesView.remote`). */
	let remoteState: RemoteState = "off";
	let stopping = false;
	let sweeping: NodeJS.Timeout | undefined;
	let sweepingReceipts: NodeJS.Timeout | undefined;
	let stopRecovering: (() => Promise<void>) | undefined;
	let settleReceipts: (() => Promise<void>) | undefined;
	// the daemon's own port, which every config the proxy is told carries: a push waits for it, so no config ever
	// leaves the daemon's port reachable from the box; it fails if the daemon stops before it listens
	let listening!: (port: number) => void;
	let notListening!: (error: Error) => void;
	const portKnown = new Promise<number>((resolve, reject) => {
		listening = resolve;
		notListening = reject;
	});
	portKnown.catch(() => undefined);
	// the box tools' hook before a command: the proxy knows what its chat may send straight through
	let egressReady: (chat: number) => Promise<void> = async () => {};
	let unwatchPermissions: (() => Promise<void>) | undefined;
	let unwatchBox: (() => void) | undefined;
	let drain: ((ms: number) => Promise<void>) | undefined;
	let stop: Promise<void> | undefined;
	let failed = false;
	let stopped!: (end: { failed: boolean }) => void;
	const ended = new Promise<{ failed: boolean }>((resolve) => (stopped = resolve));
	const gateways = new Map<string, Gateway>();
	let areas: readonly Area[] = [];
	let stopListing: (() => void) | undefined;
	const close = () =>
		(stop ??= (async () => {
			const step = async (what: string, run: () => unknown) => {
				try {
					await run();
				} catch (error) {
					log(`close: ${what}: ${error instanceof Error ? error.message : String(error)}`);
				}
			};
			clearInterval(sweeping);
			notListening(new Error("the daemon stopped before it listened"));
			clearInterval(sweepingReceipts);
			if (unwatchPermissions !== undefined) await step("permissions watch", unwatchPermissions);
			unwatchBox?.();
			if (stopRecovering !== undefined) await step("receipt recovery", stopRecovering);
			// sends the gateways have taken are recorded before the gateways and the store go, so none goes twice
			const sends = drain;
			if (sends !== undefined) await step("sends", () => sends(SEND_DRAIN_MS));
			for (const gateway of gateways.values()) await step(gateway.name, () => gateway.stop?.());
			// an area's work in flight, a provider's sign-in and its callback server among them, ends before the process
			// may exit: a listener left open keeps it alive
			for (const area of areas) await step("area", () => area.stop?.());
			stopping = true;
			const reach = binding;
			if (reach !== undefined) await step("remote", async () => (await reach.catch(() => undefined))?.close());
			if (server !== undefined) {
				const listening = server;
				await step(
					"http",
					() =>
						new Promise<void>((resolve) => {
							listening.close(() => resolve());
							listening.closeAllConnections();
						}),
				);
			}
			if (stopListing !== undefined) await step("listings", async () => stopListing?.());
			const browsing = browsers;
			if (browsing !== undefined) await step("browser", () => browsing.close());
			// The proxy's last outcomes are taken while both its control and the store remain available.
			const sweepingLast = settleReceipts;
			if (sweepingLast !== undefined) await step("sent", sweepingLast);
			const opened = box;
			if (opened !== undefined) await step("box", () => opened.close());
			const store = harness;
			if (store !== undefined) await step("store", () => store.close(context));
			const index = search;
			if (index !== undefined) await step("search", () => index.close());
			await step("daemon.json", () => rm(daemonFile(home), { force: true }));
			lock.close();
			stopped({ failed });
		})());
	try {
		// before anything reads the home: a home of an earlier format is brought to this build's, another is refused
		await migrateHome(home, { before: async (from) => void (await backupBeforeUpgrade(home, from, log)), log });
		const config = await readConfig(home);
		const fileLimit = maxFileBytes(config);
		const turnEnded = async (turn: number) => {
			if (harness === undefined) throw new Error("the store is not open");
			return (await harness.waitForTask(turn as TaskId<TurnResult>, context)).state.outcome;
		};
		const cli = new CliGateway({
			ended: async (turn) => {
				const outcome = await turnEnded(turn);
				if (outcome.status !== "completed") return `(the turn ended: ${outcome.status})`;
				const { result } = outcome;
				return "failed" in result
					? `(the run failed: ${result.failed})`
					: result.ended === "stopped"
						? "(stopped)"
						: "";
			},
		});
		const web = new WebGateway();
		for (const gateway of [cli, web]) gateways.set(gateway.name, gateway);
		const blobs = new BlobStore(join(home, "blobs"));
		const agentBox = openBox(options.box ?? (await chooseBox(home, log, options.boxKind)), log);
		box = agentBox;
		if (agentBox.kind === "host") {
			log(`box: ${HOST_WARNING}`);
			// they are set at the proxy, and host mode has none: a connection that needs one fails as it would without it
			const unset = await egressCredentials(home, log);
			if (unset.length > 0)
				log(
					`box: no box, so the credentials auth/egress.json sets for ${unset.map((c) => c.host).join(", ")} are not set`,
				);
		}
		const registry = toolRegistry();
		registry.install(toolSearchExtension);
		// what a watch looks with: the connections' reads, once they are open below
		// a provider's sign-in that stops renewing, kept in the store and checked until it works again; a renewal before
		// the store is open is told by the next one, or the check that a failure starts
		const signIns = defineSignInTrouble({
			renew: async (provider) => {
				await models.getAuth(provider);
				return true;
			},
		});
		let reader: Capabilities | undefined;
		const core = defineCore({
			blobs,
			// what routines and watches held for a sign-in wait on is kept alive
			signInHeld: (tx, provider) => signIns.held(tx, provider),
			registry,
			read: watchRead(() => reader),
			writeSkill: async (chat, requestId, entry, ctx) => {
				const conversation = await harness?.conversation(chat as ConversationId, ctx);
				if (conversation === undefined) throw new Error(`chat ${chat} is gone`);
				await conversation.submit({ type: "write", requestId, entry }, ctx);
			},
			maxFileBytes: fileLimit,
			box: attachmentsIn(agentBox),

			workspace: () => agentBox.workspace,
			// a model an agent names for an agent must be one this daemon can ask
			knownModel: (model) => models.getModel(model.provider, model.modelId) !== undefined,
			// what an agent's create_agent or update_agent put in effect is written to the box as the owner's save is
			band: {
				workingBase: (name, ctx) => agentWorkingBase(workspace, name, ctx),
				queue: queueAgentPublication,
				finish: async (name, ctx) => {
					if (harness !== undefined) await finishAgentPublication(harness, workspace, name, ctx);
				},
				groupMade: async (ctx) => {
					if (harness !== undefined) await core.groups.asks(harness, ctx);
				},
			},
			gateway: (name) => gateways.get(name),
			model: () => config.model,
			// every tool installed, which the lead's new chats get
			tools: () =>
				registry
					.snapshot()
					.tools()
					.map(({ tool }) => tool.name),
			log,
			// the owner's origin on a gateway that reaches them unprompted
			ownerOrigin: (except) =>
				[...gateways.values()]
					.map((gateway) => gateway.ownerOrigin?.())
					.find((origin) => origin !== undefined && (except === undefined || routeKey(origin) !== routeKey(except))),
		});
		// every image the daemon decodes is measured from its header first
		const images = guardImages(await createNodePhotonImages());
		drain = core.drain;
		registry.install(core.extension);
		registry.install(core.groupExtension);
		registry.install(compactionExtension);
		registry.install(noCredentialExtension);
		registry.install(signInFailingExtension);
		registry.install(avatarInstructionsExtension);
		registry.install(skillsExtension);
		// what the proxy holds opens a release in the commit that stores it; only those releases send it
		const holding = agentBox.egress === undefined ? undefined : core.held(agentBox.egress);
		let workspaceChanged = () => {};
		registry.install(
			boxTools({
				images,
				box: agentBox,
				...(holding === undefined ? {} : { egress: holding }),
				ready: (chat) => egressReady(chat),
				changed: () => workspaceChanged(),
			}),
		);
		// where web_search searches: the owner's choice in config.json, over the search providers connected with a key
		const webSearch = searchSettings(home, () => reader, log);
		// reading the web: a GET from the box, through the proxy as the chat, acting as nobody; it asks no one. A search
		// is a POST, so it is the daemon's own read, over its public fetch, as nobody too
		registry.install(
			defineExtension({
				name: "banda.web",
				tools: [
					webFetchTool(holding === undefined ? {} : { egress: holding }),
					// where it searches is the owner's setting, read at every search
					webSearchTool({ provider: (ctx) => webSearch.choice(ctx) }),
				],
			}),
		);
		// the browsers, in the box, one per agent: whose each one's requests are is what the proxy is told, with the rest
		// of its config
		let keepKey: (key: string, place: KeyPlace) => Promise<void> = async () => {
			throw new Error("the daemon is not up yet");
		};
		let signedIn: (site: string, chat: number) => Promise<void> = async () => {};
		let browserChanged = () => {};
		const egressOf = holding;
		const setupOf = agentBox.browser;
		const agentBrowsers =
			setupOf === undefined
				? undefined
				: openBrowsers({
						setup: (agent) => setupOf.forAgent(agent),
						ensure: () => agentBox.ensure(),
						...(agentBox.recover === undefined ? {} : { recover: agentBox.recover }),
						// a chat drives the browser of the agent it runs, never another's
						agentOf: async (chat) => {
							if (harness === undefined) throw new Error("the store is not open");
							const agent = (await harness.snapshot(AgentChats, context))?.chats[chat];
							if (agent === undefined) throw new Refused("This chat runs no agent, so it has no browser.");
							return agent;
						},
						tell: async () => {
							await egressOf?.configure();
						},
						// a request to a site the owner signed in to: whose session, and whether this task may open it
						sessionAt: async (agent, chat, url, cookies) => {
							if (harness === undefined) throw new Error("the store is not open");
							const store = harness;
							if (Object.keys((await store.snapshot(SignedIn, context))?.agents[agent] ?? {}).length === 0)
								return undefined;
							let host: string;
							try {
								host = new URL(url).hostname;
							} catch {
								return undefined;
							}
							return store.commit((tx) => openingAt(tx, chat, host, cookies, Date.now()), context);
						},
						log,
						changed: () => browserChanged(),
					});
		browsers = agentBrowsers;
		if (agentBrowsers !== undefined)
			registry.install(
				defineExtension({
					name: "banda.browser",
					tools: browserTools({
						browser: (chat) => agentBrowsers.for(chat),
						...(egressOf === undefined ? {} : { egress: egressOf }),
						effect: core.effect,
						ask: core.ask,
						keep: (key, place) => keepKey(key, place),
						giveBack: async (chat) => {
							if (harness === undefined) throw new Error("the store is not open");
							await giveBrowserBack(harness, await agentBrowsers.for(chat));
						},
						signedIn: (site, chat) => signedIn(site, chat),
					}),
				}),
			);
		// what an agent may ask for ahead of a command: a request the proxy held asks by itself
		const effects = [...(agentBox.egress === undefined ? [] : [askHostsTool()]), ...(options.effects ?? [])];
		if (effects.length > 0)
			registry.install(defineExtension({ name: "banda.effects", tools: effects.map((tool) => core.effect(tool)) }));
		// memory: files in the box, found through the one derived store; a workspace never made holds none, so a
		// read answers at once rather than wait for a first bring-up (minutes), and a chat's first request, the lead's
		// greeting among them, never waits for the computer. A workspace that exists is read as it is, after the box
		// comes up: a restart loses no memory.
		const memoryFiles = boxMemory({
			env: () => agentBox.env(),
			root: agentBox.workspace,
			exists: () => agentBox.exists(),
		});
		const memoryLock = new MemoryLock();
		const index = new Search(join(home, "search.db"));
		search = index;
		const retrieval = searchService({
			index,
			groups: core.groups,
			blobs,
			harness: () => {
				if (harness === undefined) throw new Error("the store is not open");
				return harness;
			},
		});
		registry.install(searchExtension(retrieval));
		let memoryChanged = () => {};
		registry.install(
			memoryExtension({ files: memoryFiles, search: index, lock: memoryLock, changed: () => memoryChanged() }),
		);
		// the date, the hour and how full memory is, for every agent, as a prompt section after the prompt's fixed start
		registry.install(nowExtension(Date.now, memoryFiles));
		registry.install(toolDiscoveryExtension);
		// each area's extensions, before the store opens: what it installs is there when anything resumes
		const boot: Boot = { core, blobs, config, home, box: agentBox.kind, retrieval, root: agentBox.workspace, log };
		for (const area of AREAS) for (const extension of area.install?.(boot) ?? []) registry.install(extension);
		registry.install(defineExtension({ name: "banda.sign-in", tasks: [signIns.SignInCheck] }));
		const credentials = new FileCredentialStore(home, {
			signIn: async (provider, said) => {
				if (harness === undefined) return;
				await signIns.told(harness, provider, said, Date.now()).catch((error: unknown) => {
					log(`sign-in of ${provider}: ${error instanceof Error ? error.message : String(error)}`);
				});
			},
		});
		const made =
			typeof options.models === "function"
				? options.models(credentials)
				: (options.models ?? builtinModels({ credentials }));
		// the store keeps what a provider said of a failure, and whether its request reached the provider at all
		// (`observeReach`), and the log hears it once, scrubbed of every credential; the owner reads banda's words where it
		// leaves the daemon (`modelWords`)
		const models = heard(observeReach(cacheLong(timeThinking(dropEmptyReplies(made)))), (provider, said, used) => {
			void Promise.all([secrets(home), credentials.secrets()])
				.then((held) => scrub(said, [...used, ...held.flat()], { namedFields: true }))
				.catch(() => "(its words could not be scrubbed, so they are not logged)")
				.then((text) => log(`the model provider ${provider} failed: ${text.slice(0, 2000)}`));
		});
		// each account beyond a backend's first, cloned from the wrapped backend so it is wrapped the same
		const stored = await credentials.list().catch((error: unknown) => {
			log(`provider accounts: ${error instanceof Error ? error.message : String(error)}`);
			return [];
		});
		// the owner's custom providers, before the store opens: a chat that ran on one resumes on it
		await registerCustomProviders(models, home, log);
		for (const { providerId } of stored) registerAccount(models, providerId);
		const seen = (model: ModelRef) =>
			seenBy(
				model,
				models.getModel(model.provider, model.modelId)?.baseUrl ?? models.getProvider(model.provider)?.baseUrl,
				isCustomProvider(model.provider) ? models.getProvider(model.provider)?.name : undefined,
				models.getProvider(backendOf(model.provider))?.name,
			);
		harness = await openStore(home, {
			models,
			registry,
			env: boxEnv(agentBox),
			settings: { compaction: compactionSettings(models), ...options.settings },
			onReport: (report) =>
				log(`${report.kind}: ${report.error instanceof Error ? report.error.message : String(report.error)}`),
		});
		const open = harness;
		void open.closed.then((end) => {
			if (end.kind !== "failed") return;
			failed = true;
			log(`the store failed: ${end.error instanceof Error ? end.error.message : String(end.error)}`);
			void close();
		});
		// The docs the web watches exist from the start: a watch acquires only a doc that does.
		await open.commit(async (tx) => {
			await tx.doc(Routes);
			await tx.doc(ChatReads);
			await tx.doc(Accepted);
			await tx.doc(Companion);
			await tx.doc(Routines);
			await tx.doc(Control);
			await tx.doc(ActivityLog);
			await tx.doc(Permissions);
			await tx.doc(Connected);
			await tx.doc(SignedIn);
			await tx.doc(SignInTrouble);
		}, context);
		// a sign-in still failing is checked again, whatever ended its check before
		await signIns.reconcile(open);
		// the proxy learns what the store holds at every bring-up of the box, and whenever the permissions change (a
		// host the owner allowed takes writes at the proxy; one taken back, no more)
		let port = 0;
		const git = config.egress?.git ?? GIT_HOSTS;
		const knows = proxyKnows(open, () => tellProxy());
		agentBox.egress?.source(async () => ({
			git,
			daemonPort: await portKnown,
			credentials: await egressCredentials(home, log),
			permitted: await knows.permitted(),
			browsers: agentBrowsers?.holders() ?? {},
		}));
		/**
		 * Tell the proxy what the store says now, whether or not the box is up (a proxy that runs from before is told
		 * too); one stopped because it could not be told is brought up again, holding everything until it is. Thrown
		 * only when it could be neither told nor stopped: then it is tried again until it is.
		 */
		let retrying: NodeJS.Timeout | undefined;
		const tellProxy = async (): Promise<void> => {
			const egress = agentBox.egress;
			if (egress === undefined) return;
			try {
				const pushed = await egress.configure();
				if (pushed === "told") knows.told();
				clearTimeout(retrying);
				retrying = undefined;
				if (pushed === "stopped")
					void agentBox.ensure().catch((error: unknown) => log(`egress: ${(error as Error).message}`));
			} catch (error) {
				log(`egress: ${error instanceof Error ? error.message : String(error)}`);
				if (retrying === undefined && stop === undefined) {
					retrying = setTimeout(() => {
						retrying = undefined;
						if (stop === undefined) void tellProxy().catch(() => undefined);
					}, PROXY_RETRY_MS);
					retrying.unref();
				}
				throw error;
			}
		};
		const tellProxyQuietly = () => tellProxy().catch(() => undefined);
		// a chat the proxy was not told of yet is told before its command runs, so its first push goes through
		egressReady = (chat) => knows.ready(chat);
		unwatchPermissions = await onPermissions(open, tellProxyQuietly);
		// Receipt recovery runs independently of tools. Closing waits for it before draining owner messages, then only
		// settles sent outcomes; late held requests stay at the proxy for the next bring-up.
		let sweepingNow: Promise<void> | undefined;
		let recovering = true;
		const collectReceipts = async (mode: "recover" | "settled") => {
			if (holding === undefined || agentBox.state().state !== "up") return;
			await sweepReceipts(holding, open, Date.now, mode).catch((error: unknown) =>
				log(`egress: the receipts were not taken: ${error instanceof Error ? error.message : String(error)}`),
			);
		};
		const recoverReceipts = () => {
			if (!recovering) return Promise.resolve();
			sweepingNow ??= collectReceipts("recover").finally(() => {
				sweepingNow = undefined;
			});
			return sweepingNow;
		};
		stopRecovering = async () => {
			recovering = false;
			await sweepingNow;
		};
		settleReceipts = () => collectReceipts("settled");
		sweepingReceipts = setInterval(() => void recoverReceipts(), SENT_SWEEP_MS);
		sweepingReceipts.unref();
		let receiptBoxState = agentBox.state();
		const sweepAtBringUp = agentBox.watch(() => {
			const now = agentBox.state();
			if (now === receiptBoxState) return;
			receiptBoxState = now;
			if (now.state === "up") void recoverReceipts();
		});
		const workspace: Workspace = {
			env: () => agentBox.env(),
			root: agentBox.workspace,
			computer: () => agentBox.state().state,
			// the speaking tools come with every chat, so a file need not name them; message_group with every group, so none may
			tools: () =>
				registry
					.snapshot()
					.tools()
					.flatMap(({ tool }) => (isMessageTool(tool.name) ? [] : [tool.name])),
			known: (model) => models.getModel(model.provider, model.modelId) !== undefined,
		};
		let capabilitiesChanged = () => {};
		// this home's identity, in the form its store decided (decided now if not yet, in a commit on the store, whose
		// files are in the folder by then): read once, for what this daemon records and sweeps on this computer
		const identity = await open.commit((tx) => homeIdentity(tx, home), context);
		// a local server a daemon killed outright left running is stopped before any is started again
		sweepLocalServers(home, identity, log);
		// connections: what is in effect is installed before anything resumes
		const capabilities = openCapabilities({
			home,
			identity,
			blobs,
			harness: open,
			workspace,
			registry,
			effect: core.effect,
			redirect: () => `http://127.0.0.1:${port}/oauth/callback`,
			log,
			changed: () => capabilitiesChanged(),
			agentChanged: core.agentChanged,
			...(options.shipped === undefined ? {} : { shipped: options.shipped }),
			...(options.fetch === undefined ? {} : { fetch: options.fetch }),
		});
		await capabilities.carryListings();
		await capabilities.install();
		stopListing = capabilities.close;
		reader = capabilities;
		const objects = openObjects({ harness: open, capabilities, blobs });
		// the lead proposes a new agent by writing its before-file into the box; the owner reviews and accepts it in Agents

		// a key a page showed is kept in auth/ alone: as a connection's key, or a credential the proxy sets for a host
		keepKey = async (key, place) => {
			if ("connection" in place) {
				try {
					await capabilities.setKey(place.connection, key);
				} finally {
					capabilitiesChanged();
				}
				return;
			}
			await keepEgressCredential(home, {
				host: place.host,
				header: place.header,
				value: `${place.prefix ?? ""}${key}`,
			});
			await agentBox.egress?.configure();
		};
		// a sign-in is the browser's of the agent the chat runs: that agent's alone
		signedIn = async (site, chat) => {
			await open.commit(async (tx) => {
				const agent = (await tx.doc(AgentChats)).chats[chat];
				if (agent !== undefined) await keepSignedIn(tx, agent, site, chat, Date.now());
			}, context);
			// told either way: giving the browser back may have kept it already
			capabilitiesChanged();
		};
		const capabilitiesView = async () => {
			const agents = (await open.snapshot(SignedIn, context))?.agents ?? {};
			return {
				...(await capabilities.view()),
				search: await webSearch.view(),
				signedIn: Object.entries(agents)
					.flatMap(([agent, sites]) => Object.entries(sites).map(([site, { at }]) => ({ agent, site, at })))
					.sort((a, b) => b.at - a.at),
			};
		};
		// what this daemon installed is what every chat is sent, however old the chat
		await core.reconcileTools(open);
		open.resume();
		// every accepted routine has its task, whatever a crash left between a change and its task
		await core.reconcile(open);
		// a routine waiting for its agent's provider's sign-in fires, or waits on the other's, once the choice of models
		// moves that agent to another provider (an agent's own file moves it through its acceptance); what it waits on is
		// derived again from the store, so a change a crash kept from this is taken by the start's reconcile above
		const choice = await open.watchDoc(Companion, context);
		choice?.start(async () => {
			// not awaited: the watch's call only records it, and the commit comes after
			setImmediate(() => {
				void core.reconcile(open).catch((error: unknown) => log(`routines: ${(error as Error).message}`));
			});
		});
		// an archived agent runs nothing, whatever a crash left between its archive and the stop that followed
		await stopArchived(open);
		// and an archived group, whatever a crash left between its archive and its stop
		await core.groups.stopArchived(open);
		/** After an agent file is accepted: an archived agent's runs stop, and its paused routines lose their tasks. */
		const settleAgents = async () => {
			await stopArchived(open);
			await core.reconcile(open);
		};
		agentBox.warm();
		// a connection whose credentials came in before a crash kept its tools from being listed is listed now
		void capabilities.reconcile().catch((error: unknown) => log(`capabilities: ${(error as Error).message}`));
		// a new box starts with the accepted agents, the lead among them; the agents are read once the first try is over,
		// and a box that was not up for it is seeded when it comes up (until then no missing file is offered as removed)
		let seeding: Promise<void> | undefined;
		const seedWorkspace = () =>
			(seeding ??= seed(open, workspace)
				.then(() => reconcileSkills(open, workspace))
				.then((put) => {
					if (put.length > 0) log(`skills: in effect from the workspace: ${put.join(", ")}`);
				})
				.catch((error: unknown) => log(`agents: ${(error as Error).message}`))
				.finally(() => {
					seeding = undefined;
				}));
		void seedWorkspace()
			.then(() => index.memory(memoryFiles, context))
			.catch((error: unknown) => {
				log(`memory: ${(error as Error).message}`);
			});
		const listAgents = () => seedWorkspace().then(() => agents(open, workspace));
		/** What the lists read to say what waits for a provider's sign-in. */
		const signInWaits: SignInWaits = {
			chat: async (agent) => {
				const chat = await core.directChat(open, agent);
				return chat === undefined
					? undefined
					: (await open.snapshot(AgentDoc, chat as ConversationId, context))?.model?.provider;
			},
			name: (provider) => models.getProvider(backendOf(provider))?.name ?? provider,
		};
		/** The control room, and the routines in it, as the app reads it. */
		const room = (now: number) => control(open, workspace, now, context, signInWaits);
		// the owner reaches a chat's tab, in the browser of the agent it runs; or signs an agent the store knows out of a site
		const tabOf = async (all: Browsers, chat: number) => {
			try {
				return await all.for(chat);
			} catch (error) {
				if (error instanceof Refused) throw new BadRequest(error.message, 404);
				throw error;
			}
		};
		const knownAgent = async (agent: string) => {
			if ((await open.snapshot(Accepted, context))?.files[agentPath(agent)] === undefined)
				throw new BadRequest("there is no such agent", 404);
		};
		const desk = { harness: open, files: memoryFiles, search: index, lock: memoryLock };
		// blobs no chat holds, and what a crash left, go at start and every few hours
		// past their day, and search catches up
		const sweep = () => {
			void blobs.sweep(open).catch((error: unknown) => log(`blobs: sweep failed: ${(error as Error).message}`));
			void index.messages(open, context).catch((error: unknown) => log(`memory: ${(error as Error).message}`));
		};
		sweep();
		sweeping = setInterval(sweep, SWEEP_EVERY_MS);
		sweeping.unref();
		const receive = (inbound: Parameters<typeof core.receive>[1]) => core.receive(open, inbound);
		for (const gateway of gateways.values()) await gateway.start(receive);

		const listeners = new Set<(change: ShellChange) => void>();
		const changed = (change: ShellChange = "all") => {
			for (const listener of listeners) listener(change);
		};
		const changingWorkspace = async <T>(run: () => Promise<T>): Promise<T> => {
			try {
				return await run();
			} finally {
				changed();
			}
		};
		// the app hears at once when the companion's computer comes up or goes offline
		let observedBoxState = agentBox.state();
		const unwatchState = agentBox.watch(() => {
			const now = agentBox.state();
			const newBaseState = now !== observedBoxState;
			observedBoxState = now;
			if (newBaseState && now.state === "up") void seedWorkspace().then(() => changed());
			else changed(newBaseState ? "all" : "computer");
		});
		unwatchBox = () => {
			unwatchState();
			sweepAtBringUp();
		};
		const computer = (): ComputerView => {
			const now = agentBox.state();
			return {
				state: now.state,
				...(now.state === "offline" ? { problem: now.problem, why: now.why } : {}),
				box: agentBox.kind,
				network: agentBox.egress === undefined ? "none" : "guarded",
				browser: agentBox.browser?.state() ?? { state: "unavailable" },
			};
		};
		memoryChanged = changed;
		capabilitiesChanged = changed;
		browserChanged = () => changed("browsers");
		workspaceChanged = changed;

		// a message as the owner: the blobs are checked and the message that holds them received under one lock, so no
		// sweep comes between
		const post = async ({ id, text, files = [], ...to }: RoutedMessage): Promise<Posted> =>
			blobs.exclusive(async () => {
				const attachments = [];
				const seen = [];
				for (const { sha, name } of files) {
					const bytes = await blobs.read(sha).catch(() => undefined);
					if (bytes === undefined) throw new BadRequest(`${name} is no longer uploaded: attach it again`);
					const attachment = { sha, name: safeName(name), mimeType: mimeOf(name), size: bytes.length };
					attachments.push(attachment);
					// images the model can see go to it as images too
					if (INLINE_IMAGES.has(attachment.mimeType)) {
						const image = await images.prepare(bytes, attachment.mimeType, DEFAULT_IMAGE_LIMITS);
						if (image !== undefined) seen.push({ data: image.data, mimeType: image.mimeType });
					}
				}
				return web.post(id, to, text, { files: attachments, images: seen });
			});
		/** Bind the endpoint, once: at a start with a device paired, or when the owner makes an invite. */
		let bindRemote: (() => Promise<Remote>) | undefined;
		const devices = openDevices({
			harness: open,
			remote: () => remote,
			state: () => remoteState,
			bind: () => bindRemote?.() ?? Promise.reject(new Error("remote reach is not available on this computer")),
			changed,
			log,
		});
		areas = AREAS.flatMap((area) =>
			area.start === undefined
				? []
				: [
						area.start({
							...boot,
							harness: open,
							registry,
							workspace,
							desk,
							models,
							seen,
							changed,
							chats: () => chats(open, context, signInWaits.name),
							companion: async () => companion(open),
							control: async () => room(Date.now()),
							signIns: signInWaits,
							agents: listAgents,
							memory: () => memory(desk, Date.now()),
							capabilities: () => seedWorkspace().then(() => capabilitiesView()),
							staleOf: capabilities.staleOf,
							post,
							relist: (name) => capabilities.relist(name),
							...(options.fetch === undefined ? {} : { fetch: options.fetch }),
						}),
					],
		)
			.concat(devices.area)
			.map((area): Area => {
				const route = area.route;
				if (route === undefined) return area;
				return {
					...area,
					route: async (request) => {
						if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return route(request);
						let handled = true;
						try {
							const reply = await route(request);
							handled = reply !== undefined;
							return reply;
						} finally {
							if (handled) changed();
						}
					},
				};
			});
		const token = await ownerToken(home);
		server = createServer(
			handler(
				{
					status: () => status(open),
					iconFace: () => acceptedIconFace(open),
					companion: async () => companion(open),
					change: (body) =>
						changingWorkspace(async () => {
							// every pick checked before any is stored; a personality waits for a new box to have the lead's file
							const picks = validPicks(body);
							if (picks.personality !== undefined || picks.face !== undefined) await seedWorkspace();
							await change(open, workspace, picks, core.agentChanged);
							return companion(open);
						}),
					say: async ({ text, thread }, signal, heard) => ({ ended: await cli.say(text, thread, signal, heard) }),
					answer: async (key, value, via, type, approving) => {
						const filled = await answer(open, key, value, { gateway: via, peer: OWNER }, "bearer", {
							...(type === undefined ? {} : { type }),
							...(approving === undefined ? {} : { approving }),
						});
						if ("refused" in filled) throw new BadRequest(filled.refused);
						return { chat: filled.chat };
					},
					dismissQuestion: async (key) => {
						const dismissed = await dismissQuestion(open, key, { gateway: "web", peer: OWNER }, "bearer");
						if ("refused" in dismissed) throw new BadRequest(dismissed.refused);
						return { chat: dismissed.chat };
					},
					allowHost: async (agent, host) => {
						const now = Date.now();
						const allowed = await allowHost(open, agent, host, now);
						if ("refused" in allowed) throw new BadRequest(allowed.refused);
						// the proxy is told before the owner hears it is allowed; if it cannot be, it is tried again
						// with every change, and a write there is held meanwhile, never sent unrecorded
						await tellProxy().catch(() => undefined);
						return room(now);
					},
					revoke: async (id) => {
						const now = Date.now();
						if (!(await revoke(open, id, now))) return undefined;
						// a host taken back stops taking writes at the proxy before the owner hears it was: the proxy is
						// told, or stopped; if neither, the owner hears that, and it is tried again until one is done
						try {
							await tellProxy();
						} catch {
							throw new Error(
								"Taken back in banda, but your computer's proxy could not be reached, so it may still send " +
									"there: banda keeps trying until it has told or stopped it",
							);
						}
						return room(now);
					},
					chats: () => chats(open, context, signInWaits.name),
					read: (chat, through) => readChat(open, chat, through),
					items: (chat, query) => items(open, chat, query),
					context: (chat) => chatContext(open, chat, models),
					prompt: (chat, at) => chatPrompt(open, chat, context, at),
					live: (chat, write, signal) => live(open, chat, write, signal),
					post,
					limits: () => ({ fileBytes: fileLimit }),
					upload: (name, bytes) =>
						blobs.exclusive(async () => ({
							sha: await blobs.put(bytes),
							name: safeName(name),
							mimeType: mimeOf(safeName(name)),
							size: bytes.length,
						})),
					blob: async (sha) => {
						const known = (await open.snapshot(Blobs, context))?.blobs[sha];
						if (known === undefined || Object.keys(known.holders).length === 0) return undefined;
						return { mimeType: known.mimeType, bytes: await blobs.read(sha) };
					},
					image: (chat, item, n) => image(open, chat, item, n),
					file: async (chat, call, n) => {
						const attachment = await messageFile(open, chat, call, n);
						return attachment === undefined ? undefined : { attachment, bytes: await blobs.read(attachment.sha) };
					},
					startComputer: async () => {
						let waited: NodeJS.Timeout | undefined;
						await Promise.race([
							agentBox.start(),
							new Promise<void>((done) => {
								waited = setTimeout(done, START_WAIT_MS);
							}),
						]);
						clearTimeout(waited);
						return computer();
					},
					prepareBrowser: () => {
						if (agentBox.browser === undefined) return false;
						void agentBox.browser
							.prepare()
							.catch((error: unknown) =>
								log(`browser: preparation failed: ${error instanceof Error ? error.message : String(error)}`),
							);
						return true;
					},
					shell: (write, signal, api) =>
						shell(
							open,
							{
								api,
								agents: listAgents,
								memory: () => memory(desk, Date.now()),
								control: () => room(Date.now()),
								capabilities: () => seedWorkspace().then(() => capabilitiesView()),
								...(agentBrowsers === undefined ? {} : { browsers: () => agentBrowsers.views() }),
								computer,
								areas,
								name: signInWaits.name,
							},
							(listener) => {
								listeners.add(listener);
								return () => listeners.delete(listener);
							},
							write,
							signal,
						),
					stop: (chat) => stopChat(open, chat),
					agents: listAgents,
					// an explicit read reconciles: a SKILL.md that reached the box since is in effect before the page shows it
					skills: async () => {
						await reconcileSkills(open, workspace).catch((error: unknown) =>
							log(`skills: ${(error as Error).message}`),
						);
						return skills(open, workspace);
					},
					acceptSkill: (name, sha) => changingWorkspace(() => acceptSkill(open, workspace, name, sha)),
					acceptSkills: (wanted) => changingWorkspace(() => acceptSkills(open, workspace, wanted)),
					saveSkill: (name, text, base) => changingWorkspace(() => saveSkill(open, workspace, name, text, base)),
					bringable: () => bringable(open, workspace),
					chooseBring: (picks) =>
						changingWorkspace(async () => {
							const view = await chooseBring(open, workspace, picks, core.agentChanged);
							await settleAgents();
							return view;
						}),
					accept: (name, sha) =>
						changingWorkspace(async () => {
							const views = await accept(open, workspace, name, sha, core.agentChanged);
							await settleAgents();
							return views;
						}),
					decline: (name, sha) => changingWorkspace(() => decline(open, workspace, name, context, sha)),
					agentPublications: (name, before) => publicationHistory(open, workspace, name, before),
					retryAgentPublication: (name, id, sha) =>
						changingWorkspace(() => retryPublication(open, workspace, name, id, sha)),
					createAgent: (text) =>
						changingWorkspace(async () => {
							const created = await create(open, workspace, text, core.agentChanged);
							await settleAgents();
							return created;
						}),
					saveAgent: (name, text, base) =>
						changingWorkspace(async () => {
							const views = await save(open, workspace, name, text, base, core.agentChanged);
							await settleAgents();
							return views;
						}),
					control: async () => room(Date.now()),
					pause: async (paused) => {
						if (paused) await pause(open, core.reconcile, Date.now());
						else await resume(open, core.reconcile, Date.now());
						return room(Date.now());
					},
					routine: (path, act, api) =>
						changingWorkspace(async () => {
							const now = Date.now();
							const name = requestedRoutine(path, api);
							if (act.action === "accept")
								await acceptRoutine(
									open,
									workspace,
									core.reconcile,
									name,
									act.sha,
									now,
									undefined,
									act.change,
									(tx, agent, fields) => core.routineEdited(tx, agent, name, fields),
								);
							else if (act.action === "move")
								await moveRoutine(open, workspace, core.reconcile, name, act.to, act.sha, now);
							else if (act.action === "decline") await declineRoutine(open, workspace, name);
							else if (act.action === "remove") await removeRoutine(open, workspace, core.reconcile, name, now);
							else {
								const found = await pauseRoutine(open, core.reconcile, name, act.action === "pause", now).catch(
									(error: unknown) => {
										if (error instanceof RoutineRefused) throw new BadRequest(error.message, error.status);
										throw error;
									},
								);
								if (!found) throw new BadRequest(`there is no routine named ${name}`, 404);
							}
							return room(now);
						}),
					memory: () => memory(desk, Date.now()),
					fact: (act) =>
						changingWorkspace(async () => {
							const now = Date.now();
							if (act.action === "add") await addFact(desk, act.body, now);
							else if (act.action === "edit") await editFact(desk, act.id, act.text, now, act.was);
							else await removeFact(desk, act.id);
							return memory(desk, now);
						}),
					item: (chat, entry) => item(open, chat, entry),
					capabilities: () => capabilitiesView(),
					addMcp: async (config, onDevice) => ({
						name: await capabilities.addMcp(config, undefined, onDevice),
						capabilities: await capabilitiesView(),
					}),
					addAgain: async (name, config) => ({
						name: await capabilities.addAgain(name, config),
						capabilities: await capabilitiesView(),
					}),
					capability: async (act) => {
						if (act.action === "remove") await capabilities.remove(act.name);
						else if (act.action === "forget-earlier") await capabilities.forgetEarlier(act.name);
						else if (act.action === "disconnect") await capabilities.disconnect(act.name);
						else if (act.action === "search") await webSearch.choose(act.provider);
						else if (act.action === "key") await capabilities.setKey(act.name, act.key, context, act.agent);
						else if (act.action === "account")
							await capabilities.switchAccount(act.agent, act.name, act.account, act.on, context, act.version);
						else if (act.action === "signout") await capabilities.signOut(act.name, act.account);
						else if (act.action === "label") await capabilities.labelAccount(act.name, act.account, act.label);
						else if (act.action === "add") await capabilities.addShipped(act.name);
						else if (act.action === "address") await capabilities.addByAddress(act.url);
						else if (act.action === "tools")
							await capabilities.setTools(act.name, act.settings, act.version, context, act.group === true);
						else if (act.action === "public")
							await capabilities.switchAccount(act.agent, act.name, undefined, act.on, context, act.version);
						else if (act.action === "refresh") await capabilities.refresh(act.name);
						changed();
						return capabilitiesView();
					},
					signIn: (name, { agent, ...choice }) => capabilities.signIn(name, context, agent, choice),
					objects: (chat, asks, refresh) => objects.show(chat, asks, refresh),
					objectAttachment: (chat, ref, attachmentId, agent, account) =>
						objects.attachment(chat, ref, attachmentId, agent, account),
					callback: async (query) => {
						const done = await capabilities.callback(query);
						changed();
						return done;
					},
					...(agentBrowsers === undefined
						? {}
						: {
								browser: async (chat: number, write: (event: ViewEvent) => void, signal: AbortSignal) => {
									const stop = (await tabOf(agentBrowsers, chat)).watch(write);
									await new Promise<void>((resolve) => {
										if (signal.aborted) resolve();
										signal.addEventListener("abort", () => resolve(), { once: true });
									});
									stop();
								},
								browserControl: async (chat: number, hold: boolean) => {
									const browser = await tabOf(agentBrowsers, chat);
									try {
										// given back, what waited for the browser goes on: a call, and a hand-over
										if (hold) return await browser.hold(true);
										await giveBrowserBack(open, browser);
										return browser.view();
									} catch (error) {
										if (error instanceof Refused) throw new BadRequest(error.message, 409);
										throw error;
									}
								},
								browserInput: async (chat: number, input: OwnerInput) => {
									try {
										await (await tabOf(agentBrowsers, chat)).input(input);
									} catch (error) {
										if (error instanceof Refused) throw new BadRequest(error.message, 409);
										throw error;
									}
								},
								signOut: async (agent: string, site: string) => {
									await knownAgent(agent);
									await agentBrowsers.forget(agent, site);
									await open.commit(async (tx) => {
										delete (await tx.doc(SignedIn)).agents[agent]?.[site];
									}, context);
									changed();
									return capabilitiesView();
								},
							}),
				},
				() => port,
				token,
				options.web,
				areas,
				devices.gate,
				log,
			),
		);
		await listen(server, options.port ?? 7787);
		port = (server.address() as AddressInfo).port;
		listening(port);
		const reach = options.remote ?? remoteSettings(config.remote);
		if (reach.reach !== "off") {
			const settings = { ...reach, reach: reach.reach };
			const serving = server;
			bindRemote = () => {
				if (stopping) return Promise.reject(new Error("the daemon is stopping"));
				binding ??= openRemote({
					home,
					settings,
					server: serving,
					paired: devices.gate.paired,
					admits: devices.admits,
					changed,
					log,
				}).then(
					(bound) => {
						remote = bound;
						remoteState = "on";
						changed();
						log(
							`remote: endpoint ${bound.id}, reached ${settings.reach === "n0" ? "through n0's relays" : "on loopback"}`,
						);
						return bound;
					},
					(error: unknown) => {
						// the daemon serves this computer whatever Iroh does; the next invite, or start, tries again
						binding = undefined;
						log(`remote: ${error instanceof Error ? error.message : String(error)}`);
						throw error;
					},
				);
				return binding;
			};
			try {
				// the native addon, loaded without binding: a platform without its prebuilt says so in Settings
				await import("@number0/iroh");
				remoteState = "idle";
			} catch (error) {
				remoteState = "unavailable";
				bindRemote = undefined;
				log(`remote: not available on this computer: ${error instanceof Error ? error.message : String(error)}`);
			}
			// an endpoint reachable from anywhere is bound only once there is a device to reach it, or one is being paired
			if (bindRemote !== undefined && (settings.reach === "loopback" || (await devices.anyPaired())))
				await bindRemote().catch(() => undefined);
		}
		// a proxy that runs from before this daemon is told the store's config now, its own port in it, whether or not
		// the box has come up yet
		void tellProxyQuietly();
		const published = `${daemonFile(home)}.${process.pid}`;
		await writeFile(published, JSON.stringify({ pid: process.pid, port, token }), { mode: 0o600 });
		await rename(published, daemonFile(home));
		return { port, close, stopped: ended };
	} catch (error) {
		await close();
		throw error;
	}
}

/** An exclusive SQLite lock, held while the process lives and released by the OS when it dies. */
function acquireLock(home: string): DatabaseSync {
	const db = new DatabaseSync(join(home, "daemon.lock"));
	try {
		db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;");
		return db;
	} catch {
		db.close();
		throw new Error(`a banda daemon already runs on ${home}`);
	}
}

function listen(server: Server, port: number): Promise<void> {
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => {
			server.off("error", reject);
			resolve();
		});
	});
}
