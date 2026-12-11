/**
 * The daemon's API, through the page's transport (`transport.ts`). In a browser, with the owner's token: the link
 * `serve` and `status` print carries it in the URL's fragment, which the browser never sends; it is kept in this
 * browser and dropped from the address bar. It survives daemon restarts; when the daemon refuses it (rotated), the UI
 * says where the link is. In the phone's native shell no token is kept: the shell's paired device identity is what
 * lets a request in.
 */
import type { Setting } from "../../../src/core/tool-kinds.ts";
import {
	type AgentCreated,
	type AgentPublicationHistory,
	type AgentView,
	type Answer,
	API,
	type Approving,
	type Ask,
	type BrowserView,
	type CapabilitiesView,
	type ChatContext,
	type ChatPrompt,
	type CompanionView,
	type ComputerView,
	type ControlView,
	type CreateAgent,
	type ExchangeView,
	type FilePreview,
	type Item,
	type LiveEvent,
	type MemoryView,
	type OwnerInput,
	type Posted,
	type PostMessage,
	type Preview,
	type ShellEvent,
	type StatusView,
	type ViewEvent,
} from "../../../src/server/api.ts";
import type { BringPick, BringView } from "../../../src/server/bring.ts";
import type { DesignedFace } from "../../../src/server/routes/faces.ts";
import type { SkillView } from "../../../src/server/skills.ts";
import { oneStream } from "./one-stream.ts";
import { Refused, Unauthorized } from "./refusals.ts";
import { pickTransport } from "./transport.ts";

export type * from "../../../src/server/api.ts";
export type { BringOffer, BringPick, BringView, HostHarnessView } from "../../../src/server/bring.ts";
export type { SkillView } from "../../../src/server/skills.ts";

const KEY = "banda.token";

function take(): string | undefined {
	const match = /(?:^#|&)token=([\w-]+)/.exec(location.hash);
	if (match?.[1] !== undefined) {
		try {
			localStorage.setItem(KEY, match[1]);
		} catch {
			// storage unavailable: the token lives for this page only
		}
		history.replaceState(null, "", `${location.pathname}${location.search}#/`);
		return match[1];
	}
	try {
		return localStorage.getItem(KEY) ?? undefined;
	} catch {
		return undefined;
	}
}

export { Refused, Unauthorized };

const transport = pickTransport();
let token = transport.identified ? undefined : take();

export const hasToken = () => transport.identified || token !== undefined;

/** The page runs on a paired device (the phone's shell), not on the computer banda runs on. */
export const runsOnDevice = transport.identified;

/** The link pasted into a page that is already open changes only the hash: take the token from it then too. */
export function onToken(listener: () => void): () => void {
	const check = () => {
		if (transport.identified || !/(?:^#|&)token=/.test(location.hash)) return;
		token = take();
		listener();
	};
	addEventListener("hashchange", check);
	return () => removeEventListener("hashchange", check);
}

const unauthorized = new Set<() => void>();
export function onUnauthorized(listener: () => void): () => void {
	unauthorized.add(listener);
	return () => unauthorized.delete(listener);
}

const deviceRefused = new Set<() => void>();
/**
 * This device's request was refused (403). Only a reason to ask the daemon where the device stands: other refusals are
 * 403s too, and what the device is comes from the pairing route alone.
 */
export function onDeviceRefused(listener: () => void): () => void {
	deviceRefused.add(listener);
	return () => deviceRefused.delete(listener);
}

async function call(path: string, init: RequestInit = {}, as: "request" | "stream" = "request"): Promise<Response> {
	if (!transport.identified && token === undefined) throw new Unauthorized("no token");
	const response = await transport[as](`/api${path}`, {
		...init,
		headers: {
			...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
			"content-type": "application/json",
			...init.headers,
			"x-banda-api": String(API),
		},
	});
	if (response.status === 401) {
		for (const listener of unauthorized) listener();
		throw new Unauthorized("the daemon refused the token");
	}
	if (response.status === 403 && transport.identified) for (const listener of deviceRefused) listener();
	return response;
}

export { API };

/**
 * The API the daemon speaks and the build it runs, as `GET /api/status` says: API 0 for one from before it said any,
 * and no version for one from before 0.2.0.
 */
export const daemonApi = async (): Promise<{ api: number; version: string | undefined }> => {
	const status = await api<StatusView>("/status");
	return { api: status.api ?? 0, version: status.version };
};

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
	const response = await call(path, init);
	if (!response.ok) {
		const refused = (await response.json().catch(() => ({}))) as { error?: string };
		throw typeof refused.error === "string"
			? new Refused(refused.error, response.status)
			: new Refused(`HTTP ${response.status}`, response.status, false);
	}
	return (await response.json()) as T;
}

/** Accept an agent-authored proposal, or keep things as they are. */
export const actOnProposal = (
	id: string,
	action: "accept" | "decline",
	/** The owner's text for what it proposes, edited before accepting. */
	edits?: { readonly description?: string; readonly instructions?: string },
) =>
	api<{ state: "accepted" | "declined" }>(`/proposals/${encodeURIComponent(id)}`, {
		method: "POST",
		body: JSON.stringify({ action, ...(edits === undefined ? {} : { edits }) }),
	});

/** Stop a chat's run and the inputs queued behind it. */
export const stopChat = (chat: number) => api<{ stopped: boolean }>(`/chats/${chat}/stop`, { method: "POST" });

/** How full a chat's context is, against the budget it compacts at. */
export const chatContext = (chat: number) => api<ChatContext>(`/chats/${chat}/context`);

/** The system prompt and tools chat `chat`'s model is sent. */
export const chatPrompt = (chat: number, at?: number) =>
	api<ChatPrompt>(`/chats/${chat}/prompt${at === undefined ? "" : `?at=${at}`}`);

export const readChat = (chat: number, through: number) =>
	api<{ read: true }>(`/chats/${chat}/read`, { method: "POST", body: JSON.stringify({ through }) });

/** Answer the open ask `key` as the owner; rejects with why when the daemon refuses it. */
export const answerWait = (key: string, answer: Answer, type: Ask["type"], approving: Approving = {}) =>
	api<{ chat: number }>(`/waits/${key}`, {
		method: "POST",
		body: JSON.stringify({ answer, type, via: "web", ...approving }),
	});

/** Close a question without inventing an answer. */
export const dismissQuestion = (key: string) => api<{ chat: number }>(`/waits/${key}/dismiss`, { method: "POST" });

/** Take back a permission: it covers nothing from now on. What the avatar sheet shows (`ControlView`) as it is after. */
export const revokePermission = (id: string) => api<ControlView>(`/permissions/${id}/revoke`, { method: "POST" });
/** Allow agent `agent` to send anything to `host`: a host, `*.example.com`, or `*` for every host. */
export const allowHost = (agent: string, host: string) =>
	api<ControlView>(`/agents/${agent}/hosts`, { method: "POST", body: JSON.stringify({ host }) });

/** The page's one stream (`one-stream.ts`), over the daemon's `GET /api/events?chat=`. */
const one = oneStream((path, onEvent, signal) => stream<ShellEvent>(path, onEvent, signal));
/**
 * A device's streams, each its own: the shell read once, and a chat's live events from the chat's own stream. A
 * device holds as many streams as it asks for, and what it is short of is bytes (a browser reaches the daemon through
 * a relay that carries tens of kilobytes a second): the one stream reopens for every chat, and the daemon then sends
 * the shell again, whole.
 */
const apart: typeof one = {
	events: (chat, onEvent, signal) => stream<LiveEvent>(`/chats/${chat}/events`, onEvent, signal),
	shellEvents: (onEvent, signal) =>
		stream<ShellEvent>("/events", (event) => void (event.type === "live" || onEvent(event)), signal),
	takeReopen: () => false,
};
export const { events, shellEvents, takeReopen } = transport.identified ? apart : one;

/** Watch chat `chat`'s browser tab: its state, and its page live, until `signal` aborts or the stream ends. */
export const browserEvents = (chat: number, onEvent: (event: ViewEvent) => void, signal: AbortSignal) =>
	stream(`/chats/${chat}/browser`, onEvent, signal);

/** Start the band's computer when it is off: the daemon's state for it now, or rejects with why not. */
export const startComputer = () => api<ComputerView>("/computer/start", { method: "POST" });

/** Prepare the shared browser without opening a page. Progress arrives through the computer events. */
export const prepareBrowser = () => api<{ readonly ok: true }>("/computer/browser/prepare", { method: "POST" });

/** Take chat `chat`'s browser tab, or give it back; the tab as it is after, or rejects with why. */
export const holdBrowser = (chat: number, hold: boolean) =>
	api<BrowserView>(`/chats/${chat}/browser/control`, { method: "POST", body: JSON.stringify({ hold }) });

/** The owner's input on chat `chat`'s tab's live view; rejects unless they hold it. */
export const browserInput = (chat: number, input: OwnerInput) =>
	api<object>(`/chats/${chat}/browser/input`, { method: "POST", body: JSON.stringify(input) });

/** Sign agent `agent`'s browser out of a site; what the companion can use as it is after. */
export const signOutSite = (agent: string, site: string) =>
	api<CapabilitiesView>(`/browsers/${agent}/sites/${encodeURIComponent(site)}`, { method: "DELETE" });

/** Server-sent events read from the response as it comes, as EventSource cannot send the token. */
async function stream<E>(path: string, onEvent: (event: E) => void, signal: AbortSignal) {
	const response = await call(path, { signal }, "stream");
	if (!response.ok || response.body === null) {
		const body = (await response.json().catch(() => ({}))) as { error?: string };
		throw new Error(body.error ?? `HTTP ${response.status}`);
	}
	const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let buffer = "";
	for (;;) {
		const { value, done } = await reader.read();
		if (done) return;
		buffer += value;
		for (let end = buffer.indexOf("\n\n"); end !== -1; end = buffer.indexOf("\n\n")) {
			const frame = buffer.slice(0, end);
			buffer = buffer.slice(end + 2);
			if (frame.startsWith("data: ")) onEvent(JSON.parse(frame.slice("data: ".length)) as E);
		}
	}
}

/** Object URLs of blobs already fetched: a blob's bytes never change, so each is fetched once a page. */
const blobUrls = new Map<string, Promise<string>>();

/** A blob some chat holds, as an object URL; it needs the token, so an `<img>` cannot fetch one itself. */
export function blobFile(sha: string): Promise<string> {
	let url = blobUrls.get(sha);
	if (url === undefined) {
		url = call(`/blobs/${sha}`).then(async (response) => {
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			return URL.createObjectURL(await response.blob());
		});
		// a failure is not kept: the next asking tries again
		url.catch(() => blobUrls.delete(sha));
		blobUrls.set(sha, url);
	}
	return url;
}

let limitsOnce: Promise<{ fileBytes: number }> | undefined;

/** What the daemon takes, read once a page: how much one file may weigh. */
export function limits(): Promise<{ fileBytes: number }> {
	limitsOnce ??= api<{ fileBytes: number }>("/limits").catch((error: unknown) => {
		limitsOnce = undefined;
		throw error;
	});
	return limitsOnce;
}

/** A size as people read it. */
/** Upload a file as a blob for a message to name; resolves with what the message names it by. */
export async function upload(
	file: File,
	signal?: AbortSignal,
): Promise<{ sha: string; name: string; mimeType: string; size: number }> {
	const response = await call("/blobs", {
		method: "POST",
		body: file,
		headers: {
			"content-type": file.type || "application/octet-stream",
			"x-file-name": encodeURIComponent(file.name || "file"),
		},
		...(signal === undefined ? {} : { signal }),
	});
	if (!response.ok)
		throw new Error(
			((await response.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${response.status}`,
		);
	return (await response.json()) as { sha: string; name: string; mimeType: string; size: number };
}

/** The `n`th file a message sent, as an object URL: like an image, it needs the token. */
export async function sentFile(chat: number, message: string, n: number): Promise<string> {
	const response = await call(`/chats/${chat}/messages/${encodeURIComponent(message)}/files/${n}`);
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return URL.createObjectURL(await response.blob());
}

/** An image of a transcript item, as an object URL: images need the token, so an `<img>` cannot fetch one itself. */
export async function image(chat: number, item: number, n: number): Promise<string> {
	const response = await call(`/chats/${chat}/items/${item}/images/${n}`);
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return URL.createObjectURL(await response.blob());
}

/** Post the owner's message: to a new thread (a browser-made UUID, which starts a chat) or to a chat. */
export const postMessage = (message: PostMessage) =>
	api<Posted>("/messages", { method: "POST", body: JSON.stringify(message) });

/** What the owner may change of the companion: any of its picks. */
export type CompanionPicks = Partial<Pick<CompanionView, "name" | "face" | "personality">>;

/** Change the companion as the owner picked; rejects with why a pick is refused. */
export const changeCompanion = (picks: CompanionPicks) =>
	api<CompanionView>("/companion", { method: "PUT", body: JSON.stringify(picks) });

/** Pause everything, or resume; what the avatar sheet shows (`ControlView`) as it is after. */
export const setPaused = (paused: boolean) =>
	api<ControlView>(`/control/${paused ? "pause" : "resume"}`, { method: "POST" });

/** What the owner does to memory: add a fact, change its words, or delete it. */
export type FactAct =
	| {
			readonly action: "add";
			readonly text: string;
			readonly scope: "global" | "agent";
			readonly agent?: string;
			/** Whom it is about, when not the owner: declared by the owner, never detected. */
			readonly about?: string;
			/** For a fact about someone else: the owner's task it serves. */
			readonly task?: string;
	  }
	| {
			readonly action: "edit";
			readonly id: string;
			readonly text: string;
			/** The words the edit started from: a fact changed since is a conflict, not overwritten. */
			readonly was: string;
	  }
	| { readonly action: "delete"; readonly id: string };

/** Read the current files again without replacing an owner's unsaved drafts. */
export const readMemory = () => api<MemoryView>("/memory");

/** Act on memory as the owner; memory as it is after, or rejects with why. */
export const actOnFact = (act: FactAct) =>
	act.action === "add"
		? api<MemoryView>("/memory", {
				method: "POST",
				body: JSON.stringify({
					text: act.text,
					scope: act.scope,
					...(act.agent === undefined ? {} : { agent: act.agent }),
					...(act.about === undefined ? {} : { about: act.about }),
					...(act.task === undefined ? {} : { task: act.task }),
				}),
			})
		: act.action === "edit"
			? api<MemoryView>(`/memory/${act.id}`, {
					method: "PUT",
					body: JSON.stringify({ text: act.text, was: act.was }),
				})
			: api<MemoryView>(`/memory/${act.id}`, { method: "DELETE" });

/** What agents `a` and `b` said to each other: the newest page, or the one before cursor `before`. */
export const exchange = (a: string, b: string, before?: string) =>
	api<ExchangeView>(
		`/exchanges/${encodeURIComponent(a)}/${encodeURIComponent(b)}${before === undefined ? "" : `?before=${encodeURIComponent(before)}`}`,
	);

/** One item of a chat's transcript: the message a fact came from. */
export const transcriptItem = (chat: number, item: number) => api<Item>(`/chats/${chat}/items/${item}`);

/** Allow the change the box made to an agent's file, as shown (`sha`, null for a removal), or decline it. */
export const answerAgent = (name: string, allow: boolean, sha: string | null) =>
	api<AgentView[]>(`/agents/${name}/${allow ? "accept" : "decline"}`, {
		method: "POST",
		body: JSON.stringify({ sha }),
	});

export const agentPublications = (name: string, before?: number) =>
	api<AgentPublicationHistory>(`/agents/${name}/publications${before === undefined ? "" : `?before=${before}`}`);

export const retryAgentPublication = (name: string, id: string, sha: string | null) =>
	api<AgentView[]>(`/agents/${name}/publication`, { method: "POST", body: JSON.stringify({ id, sha }) });

/** Design a face from the owner's description, or from the agent's name alone: a validated candidate, stored nowhere. */
export const designFace = async (description: string, name: string) =>
	(await api<DesignedFace>("/faces", { method: "POST", body: JSON.stringify({ description, name }) })).definition;

/** Save the owner's reviewed definition of agent `name`; `base` is the accepted hash they edited. */
export const saveAgent = (name: string, text: string, base: string) =>
	api<AgentView[]>(`/agents/${name}`, { method: "PUT", body: JSON.stringify({ text, base }) });

/** Make a new agent from the owner's reviewed definition: the daemon names it, and answers the id it gave. */
export const createAgent = (text: string) =>
	api<AgentCreated>("/agents", { method: "POST", body: JSON.stringify({ text } satisfies CreateAgent) });

/** Owner-entered MCP setup; the server returns its stable connection name, also on a retry. */
export const addMcp = (
	config:
		| import("../../../src/core/mcp-config.ts").RemoteMcpConfig
		| import("../../../src/core/mcp-config.ts").LocalMcpInput,
) =>
	api<{ name: string; capabilities: CapabilitiesView }>("/capabilities/mcp", {
		method: "POST",
		body: JSON.stringify(config),
	});
/** Add server `name` an earlier version had again, by the address the owner confirmed in the form, under its name. */
export const addAgain = (name: string, config: import("../../../src/core/mcp-config.ts").RemoteMcpConfig) =>
	api<{ name: string; capabilities: CapabilitiesView }>(`/capabilities/earlier/${name}/again`, {
		method: "POST",
		body: JSON.stringify(config),
	});
/** Forget server `name` an earlier version had: its file, its accounts and their credentials. */
export const forgetEarlier = (name: string) =>
	api<CapabilitiesView>(`/capabilities/earlier/${name}/forget`, { method: "POST", body: "{}" });
export const refreshConnection = (name: string) =>
	api<CapabilitiesView>(`/capabilities/connections/${name}/refresh`, { method: "POST", body: "{}" });
/** Set connection `name`'s tools, each as given, for the `version` the owner saw: a stale view changes nothing. */
export const setConnectionTools = (
	name: string,
	settings: { readonly [tool: string]: Setting },
	version: string,
	group = false,
) =>
	api<CapabilitiesView>(`/capabilities/connections/${name}/tools`, {
		method: "POST",
		body: JSON.stringify({ settings, version, ...(group ? { group: true } : {}) }),
	});
export const switchPublicConnection = (name: string, agent: string, on: boolean, version?: string) =>
	api<CapabilitiesView>(`/capabilities/connections/${name}/public`, {
		method: "POST",
		body: JSON.stringify({ agent, on, version }),
	});
/** Shared catalogue, including box changes awaiting the owner's acceptance. */
export const skills = () => api<SkillView[]>("/skills");
/** Accept every listed proposal at the hash shown: all, or none when one changed since. */
export const acceptSkills = (accept: readonly { name: string; sha: string }[]) =>
	api<SkillView[]>("/skills", { method: "POST", body: JSON.stringify({ accept }) });
export const acceptSkill = (name: string, sha: string) =>
	api<SkillView[]>(`/skills/${name}/accept`, { method: "POST", body: JSON.stringify({ sha }) });
export const saveSkill = (name: string, text: string, base: string | null) =>
	api<SkillView[]>(`/skills/${name}`, { method: "PUT", body: JSON.stringify({ text, base }) });
/** What the other harnesses on this computer have to import at first run. */
export const bringable = () => api<BringView>("/bring");
/** Import the picks; none skips. */
export const chooseBring = (skills: readonly BringPick[], agents: readonly BringPick[]) =>
	api<BringView>("/bring", { method: "POST", body: JSON.stringify({ skills, agents }) });

/** Choose where the band searches the web: DuckDuckGo, or a search provider connected with a key. */
export const chooseSearch = (provider: string) =>
	api<CapabilitiesView>("/capabilities/search", { method: "PUT", body: JSON.stringify({ provider }) });

/** What the owner does to a connection or one of its tools. */
export type CapabilityAct =
	| { readonly action: "remove"; readonly name: string }
	| { readonly action: "disconnect"; readonly name: string }
	| { readonly action: "key"; readonly name: string; readonly key: string; readonly agent?: string | undefined }
	| { readonly action: "add"; readonly name: string }
	| { readonly action: "address"; readonly url: string };

/** Act on a connection as the owner; what the companion can use as it is after, or rejects with why. */
export const actOnCapability = (act: CapabilityAct) =>
	act.action === "address"
		? api<CapabilitiesView>("/capabilities/connections", { method: "POST", body: JSON.stringify({ url: act.url }) })
		: api<CapabilitiesView>(`/capabilities/connections/${act.name}/${act.action}`, {
				method: "POST",
				body: JSON.stringify(
					act.action === "key" ? { key: act.key, ...(act.agent === undefined ? {} : { agent: act.agent }) } : {},
				),
			});

/**
 * Start signing in to a connection: the page to send the browser to, which comes back to banda; or the code the owner
 * types on the service's own page, which the connection then shows until it is typed.
 */
/** Sign an account of connection `name` in, asking for `scopes` (else the file's default); `account` signs that one in again. */
export const signIn = (
	name: string,
	agent?: string,
	choice: { readonly scopes?: readonly string[]; readonly account?: string } = {},
) =>
	api<{ url: string } | { code: string; page: string; expires: number } | { connected: true }>(
		`/capabilities/connections/${name}/signin`,
		{
			method: "POST",
			body: JSON.stringify({ ...(agent === undefined ? {} : { agent }), ...choice }),
		},
	);

/**
 * Fetch one file named by a card: a Gmail message's attachment, or a file a Slack message in a thread's or channel's
 * card shares. The daemon verifies the object, account and file before storing it in the chat's files.
 */
export const objectAttachment = (
	chat: number,
	ref: string,
	attachmentId: string,
	options: { readonly agent?: string; readonly account?: string } = {},
) =>
	api<{ readonly sha: string; readonly name: string; readonly mimeType: string; readonly size: number }>(
		"/objects/attachment",
		{
			method: "POST",
			body: JSON.stringify({ chat, ref, attachmentId, ...options }),
		},
	);
export const gmailAttachment = objectAttachment;

/** What the daemon drew of a blob, by the name it is shown by (its kind follows the name); `full` for the viewer. */
export const blobPreview = (sha: string, name: string, full = false) =>
	api<FilePreview>(`/blobs/${sha}/preview?name=${encodeURIComponent(name)}${full ? "&full=1" : ""}`);

/** What the daemon drew of the `n`th file a message sent. */
export const sentPreview = (chat: number, message: string, n: number, full = false) =>
	api<FilePreview>(`/chats/${chat}/messages/${encodeURIComponent(message)}/files/${n}/preview${full ? "?full=1" : ""}`);

/** What the daemon draws of a file attached in the composer, before it is sent: its bytes go, nothing is kept. */
export async function localPreview(file: File, signal?: AbortSignal): Promise<Preview> {
	const response = await call("/previews", {
		method: "POST",
		body: file,
		headers: {
			"content-type": file.type || "application/octet-stream",
			"x-file-name": encodeURIComponent(file.name || "file"),
		},
		...(signal === undefined ? {} : { signal }),
	});
	const body = (await response.json().catch(() => ({}))) as { preview?: Preview; error?: string };
	if (!response.ok || body.preview === undefined) throw new Error(body.error ?? `HTTP ${response.status}`);
	return body.preview;
}

/** A file's bytes as an object URL of its own media type, so audio and video play from it. */
export async function typedUrl(url: string, mimeType: string): Promise<string> {
	const bytes = await (await fetch(url)).blob();
	return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}
/** Switch account `account` of connection `name` on or off for agent `agent`, in effect at once. */
export const switchAccount = (name: string, account: string, agent: string, on: boolean, version?: string) =>
	api<CapabilitiesView>(`/capabilities/connections/${name}/accounts/${encodeURIComponent(account)}/switch`, {
		method: "POST",
		body: JSON.stringify({ agent, on, version }),
	});

/** Name numbered account `account` of connection `name`, whose server did not say whom it is for. */
export const labelAccount = (name: string, account: string, label: string) =>
	api<CapabilitiesView>(`/capabilities/connections/${name}/accounts/${encodeURIComponent(account)}/label`, {
		method: "POST",
		body: JSON.stringify({ label }),
	});

/** Sign account `account` of connection `name` out: off for every agent, its permissions and drafts ended. */
export const signOutAccount = (name: string, account: string) =>
	api<CapabilitiesView>(`/capabilities/connections/${name}/accounts/${encodeURIComponent(account)}/signout`, {
		method: "POST",
	});
