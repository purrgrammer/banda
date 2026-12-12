/**
 * A model's failure (DESIGN.md "Copy"): the store keeps what the provider said, so pi-durable retries and compacts on
 * it; every exit toward the owner says it in banda's words; the log hears the provider once, scrubbed.
 */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type AssistantMessage,
	type CredentialStore,
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	type JsonObject,
	type OAuthCredential,
} from "@earendil-works/pi-ai";
import type { EntryRecord, SubmissionRecord, Tx } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { LEAD } from "../src/core/agent-id.ts";
import { CUT_OFF } from "../src/core/cut-off.ts";
import {
	answerWords,
	modelWords,
	NO_CREDENTIAL,
	NO_MODEL,
	runFailure,
	runFailureWords,
	SIGN_IN_FAILING,
	sentence,
	settledFailure,
	signInFailingExtension,
	signInOutage,
	submittedFailure,
} from "../src/core/model-failure.ts";
import { MODEL_REMEDY, MODEL_WORDS } from "../src/core/model-words.ts";
import { FileCredentialStore } from "../src/core/provider-credentials.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { ChatRow, GreetingView, Item, LiveEvent } from "../src/server/api.ts";
import { infer } from "../src/server/inference.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { FAUX_MODEL, tempHome, until } from "./helpers.ts";

describe("a model's failure in banda's words", () => {
	it("keeps the classes banda had, asks pi-ai whether the rest is worth retrying, and gives no fix it does not know", () => {
		expect(modelWords("OAuth refresh failed for anthropic: invalid_grant")).toBe(
			`${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}`,
		);
		expect(modelWords("401 invalid x-api-key")).toBe(`${MODEL_WORDS.key} ${MODEL_REMEDY.key}`);
		expect(modelWords("fetch failed")).toBe(MODEL_WORDS.dropped);
		// retryable for pi-ai: busy
		for (const said of ["529 overloaded_error", "429 Too Many Requests", "503 Service Unavailable"])
			expect(modelWords(said)).toBe(MODEL_WORDS.busy);
		// not retryable: nothing structured says why, so only that it returned an error, and no fix that may be false (a
		// content stop, an overflow compaction could not fix, an image too large, out of credit, an unknown model)
		for (const said of [
			'404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}',
			'429 {"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}',
			"No more faux responses queued",
			"Provider stopped with: sensitive",
			"Provider stopped with: content_filter",
			"prompt is too long: 250000 tokens > 200000 maximum",
			'400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.0.content.1.image.source.base64: image exceeds 5 MB maximum"}}',
		])
			expect(modelWords(said)).toBe(MODEL_WORDS.failed);
		expect(modelWords(undefined)).toBe(MODEL_WORDS.failed);
		// a provider with no key or sign-in as it failed (recorded then): connecting it is the fix, whatever it said
		const none = `${MODEL_WORDS.none} ${MODEL_REMEDY.none}`;
		for (const said of ["No API key for provider: faux", "Provider is not configured: faux", "fetch failed", undefined])
			expect(modelWords(said, false)).toBe(none);
		const failed = fauxAssistantMessage("", { stopReason: "error", errorMessage: "Provider is not configured: faux" });
		expect(answerWords(failed)).toBe(MODEL_WORDS.failed);
		expect(answerWords({ ...failed, diagnostics: [{ type: NO_CREDENTIAL, timestamp: 1 }] })).toBe(none);
		expect(
			runFailureWords("model_error", { answer: { ...failed, diagnostics: [{ type: NO_CREDENTIAL, timestamp: 1 }] } }),
		).toBe(none);
		expect(runFailureWords("model_error", { detail: "529 overloaded" })).toBe(MODEL_WORDS.busy);
		// a model banda did not have: pi-durable's typed reason and the fix, naming no model
		expect(runFailureWords("no_model")).toBe("this agent's model wasn't available. Choose one in Settings.");
		expect(runFailureWords("turn_limit")).toBe("the request failed: turn limit.");
	});

	it("names its fix as a field of its own, beside what happened, and only where banda knows one", () => {
		expect(runFailure("model_error", { detail: "401 invalid x-api-key" })).toEqual({
			failed: MODEL_WORDS.key,
			fix: "key",
		});
		expect(runFailure("model_error", { detail: "invalid_grant" })).toEqual({
			failed: MODEL_WORDS.signIn,
			fix: "signIn",
		});
		expect(runFailure("no_model")).toEqual({ failed: MODEL_WORDS.noModel, fix: "model" });
		expect(runFailure("model_error", { detail: "529 overloaded" })).toEqual({ failed: MODEL_WORDS.busy });
	});

	it("says an answer failed at its sign-in when that was recorded as it failed, whatever the provider's words", () => {
		const answer = (errorMessage: string, types: string[] = []) =>
			({
				role: "assistant",
				stopReason: "error",
				errorMessage,
				diagnostics: types.map((type) => ({ type, timestamp: 0 })),
			}) as unknown as AssistantMessage;
		expect(answerWords(answer("socket hang up", [SIGN_IN_FAILING]))).toBe(
			`${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}`,
		);
		expect(answerWords(answer("socket hang up"))).toBe(MODEL_WORDS.dropped);
		// one recorded before it said which outage still says the sign-in, and names none
		expect(signInOutage(answer("socket hang up", [SIGN_IN_FAILING]))).toBeUndefined();
		expect(
			signInOutage({
				...answer("x"),
				diagnostics: [{ type: SIGN_IN_FAILING, timestamp: 0, details: { provider: "anthropic", since: 5 } }],
			}),
		).toEqual({ provider: "anthropic", since: 5 });
		// details of another shape name no outage: a client never relabels a reply from a guess
		for (const details of [
			{ provider: "anthropic", since: "5" },
			{ since: 5 },
			{ provider: 1, since: 5 },
		] as JsonObject[])
			expect(
				signInOutage({ ...answer("x"), diagnostics: [{ type: SIGN_IN_FAILING, timestamp: 0, details }] }),
				JSON.stringify(details),
			).toBeUndefined();
		// no credential at all when it failed says that, recorded the same way
		expect(answerWords(answer("x", [NO_CREDENTIAL, SIGN_IN_FAILING]))).toBe(`${MODEL_WORDS.none} ${MODEL_REMEDY.none}`);
	});

	it("records, on an answer that failed while its sign-in failed to renew, which outage: the provider and the mark's since", async () => {
		// the mark as the store holds it: failing since 5, last at 20 minutes on; the feed relabels by `since` alone
		const failing = { since: 5, last: 20 * 60_000, expires: 1, check: 2 };
		const api = { snapshot: async () => ({ providers: { faux: failing } }) };
		type Hook = (message: AssistantMessage, api: object, ctx: undefined) => Promise<void>;
		const extension = signInFailingExtension as unknown as { hooks: [{ handlers: { afterResponse: Hook } }] };
		const record = extension.hooks[0].handlers.afterResponse;
		const failed = fauxAssistantMessage("", { stopReason: "error", errorMessage: "socket hang up" });
		await record(failed, api, undefined);
		expect(failed.diagnostics).toEqual([
			{ type: SIGN_IN_FAILING, timestamp: failed.timestamp, details: { provider: FAUX_MODEL.provider, since: 5 } },
		]);
		expect(signInOutage(failed)).toEqual({ provider: FAUX_MODEL.provider, since: 5 });
		// an answer that did not fail, or failed on a provider whose renewal works, records nothing
		const answered = fauxAssistantMessage("hi");
		await record(answered, api, undefined);
		const other = { ...fauxAssistantMessage("", { stopReason: "error" }), provider: "openai" };
		await record(other, api, undefined);
		expect([answered.diagnostics, other.diagnostics]).toEqual([undefined, undefined]);
	});

	it("reads how an input failed from how the store says it settled and the answer it failed on, never from a sentence", async () => {
		const refused = "401 invalid x-api-key";
		const failedOn = (errorMessage: string, more: Partial<AssistantMessage> = {}) => ({
			...fauxAssistantMessage("", { stopReason: "error", errorMessage }),
			...more,
		});
		const tool = fauxAssistantMessage([fauxToolCall("read", { path: "x" })], { stopReason: "toolUse" });
		/** A store of `run`'s entries, ids from 1, read a page at a time, and its submissions by request id. */
		const storeOf = (run: readonly (string | AssistantMessage)[], submissions: Record<string, object>) => {
			const entries = run.map(
				(each, index) =>
					(typeof each === "string"
						? { id: index + 1, kind: each, model: [{ role: "user", content: "x" }] }
						: { id: index + 1, kind: "pi.assistant", model: [each] }) as unknown as EntryRecord,
			);
			return {
				entry: async (id: number) => entries[id - 1],
				submissionByRequest: async (_chat: number, request: string) => submissions[request],
				scanEntries: async (query: { minEntryId?: number }, limit: number, cursor?: number) => {
					const from = (cursor ?? 0) + entries.findIndex((entry) => Number(entry.id) >= (query.minEntryId ?? 0));
					const items = entries.slice(from, from + limit);
					const next = from + limit < entries.length ? (cursor ?? 0) + limit : undefined;
					return { items, ...(next === undefined ? {} : { next }) };
				},
			} as unknown as Tx;
		};
		const unanswered = (entry: number, reason: string, detail?: string) =>
			({
				type: "input",
				status: "unanswered",
				entry,
				reason,
				...(detail === undefined ? {} : { detail }),
			}) as SubmissionRecord;
		const read = (tx: Tx, settled: SubmissionRecord | undefined) => settledFailure(tx, 1, settled);

		expect(await read(storeOf(["banda.inbound"], {}), unanswered(1, "no_model"))).toEqual(NO_MODEL);
		expect(await read(storeOf(["banda.inbound"], {}), unanswered(1, "turn_limit", "21 turns"))).toEqual({
			failed: "the request failed: turn limit.",
		});
		// a run long past a page of entries: its answer, read on, with what was recorded beside it as it failed
		const unkeyed = failedOn(refused, { diagnostics: [{ type: NO_CREDENTIAL, timestamp: 1 }] });
		const long = ["banda.inbound", ...Array.from({ length: 260 }, () => tool), unkeyed];
		expect(await read(storeOf(long, {}), unanswered(1, "model_error", refused))).toEqual({
			failed: MODEL_WORDS.none,
			fix: "none",
		});
		// never an earlier run's answer that said the same
		const twice = [failedOn(refused), "banda.inbound", tool, unkeyed];
		expect(await read(storeOf(twice, {}), unanswered(2, "model_error", refused))).toEqual({
			failed: MODEL_WORDS.none,
			fix: "none",
		});
		// an input steered into the run: the run's answer, after it
		const steered = ["banda.inbound", tool, "banda.inbound", failedOn(refused)];
		expect(await read(storeOf(steered, {}), unanswered(1, "model_error", refused))).toEqual({
			failed: MODEL_WORDS.key,
			fix: "key",
		});
		// a run that failed with no answer of its own (its compaction failed): never a later run's answer
		const compacted = ["banda.inbound", tool, "banda.inbound", failedOn(refused)];
		expect(await read(storeOf(compacted, {}), unanswered(1, "model_error", "Compaction failed"))).toEqual({
			failed: MODEL_WORDS.failed,
		});
		// its answer is not in the store: what pi-durable settled it with says the class
		expect(await read(storeOf(["banda.inbound"], {}), unanswered(1, "model_error", refused))).toEqual({
			failed: MODEL_WORDS.key,
			fix: "key",
		});
		// a reply cut off in the middle of a tool call settled as an answer; an answer after a retried error, answered
		const cut = fauxAssistantMessage([fauxToolCall("message_user", { text: "he" })], { stopReason: "length" });
		const done = (answer: number) => ({ type: "input", status: "done", entry: 1, answer }) as SubmissionRecord;
		expect(await read(storeOf(["banda.inbound", cut], {}), done(2))).toEqual({ failed: CUT_OFF });
		const retried = ["banda.inbound", failedOn("529 overloaded"), fauxAssistantMessage("hello")];
		expect(await read(storeOf(retried, {}), done(3))).toBeUndefined();
		// the store keeps nothing of it: nothing is said for it
		expect(await read(storeOf(["banda.inbound"], {}), undefined)).toBeUndefined();
		expect(await submittedFailure(storeOf(long, { "r:1": unanswered(1, "model_error", refused) }), 1, "r:2")).toBe(
			undefined,
		);
	});

	it("is one noun, never asks to try again, and ends on one full stop", () => {
		for (const words of [...Object.values(MODEL_WORDS), ...Object.values(MODEL_REMEDY)]) {
			expect(words).not.toMatch(/try again/i);
			expect(words).not.toMatch(/model's provider|\.\.$/);
			expect(words).toMatch(/[^.]\.$/);
		}
		expect(sentence(MODEL_WORDS.busy)).toBe("The model provider is busy.");
	});

	it("says it in words where an inference ends: a failed answer or a throw", async () => {
		const answer = (message: AssistantMessage) => ({
			models: { completeSimple: async () => message },
		});
		const base = {
			model: { provider: "faux", id: "faux-1" } as never,
			system: "s",
			ask: "a",
			read: () => ({ ok: true as const, value: 1 }),
			record: async () => {},
		};
		const failed = await infer({
			...base,
			...answer(fauxAssistantMessage("", { stopReason: "error", errorMessage: "No more faux responses queued" })),
		});
		expect(failed).toEqual({ ok: false, why: sentence(MODEL_WORDS.failed) });
		const thrown = await infer({
			...base,
			models: {
				completeSimple: async () => {
					throw new Error("OAuth refresh failed for faux: invalid_grant bob@example.com");
				},
			},
		});
		expect(thrown).toEqual({ ok: false, why: `${sentence(MODEL_WORDS.signIn)} ${MODEL_REMEDY.signIn}` });
	});
});

const SECOND = "faux-2";
/** A key from banda's credentials alone: with none stored, pi-ai finds the provider not configured. */
const STORED = {
	apiKey: {
		name: "Faux",
		resolve: async ({ credential }: { credential?: { key?: string } }) =>
			credential?.key === undefined ? undefined : { auth: { apiKey: credential.key } },
	},
};

type Reply = (request: {
	messages: readonly { role: string; content: unknown }[];
	systemPrompt?: string;
}) => AssistantMessage;

/** A daemon on faux on a throwaway home; `reply` answers each request; `log` keeps its lines. */
async function daemon(
	reply: Reply,
	options: {
		credentials?: (store: CredentialStore) => void;
		oauth?: boolean;
		stored?: boolean;
		model?: { provider: string; modelId: string };
		/** A second provider, `faux-2`, whose key comes from banda's credentials alone: none is stored. */
		second?: boolean;
	} = {},
) {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: options.model ?? FAUX_MODEL }));
	const web = join(home, "web");
	await mkdir(web, { recursive: true });
	await writeFile(join(web, "index.html"), "<!doctype html><title>banda</title>");
	const log: string[] = [];
	let requests = 0;
	const faux = fauxProvider();
	faux.setResponses(
		Array.from({ length: 50 }, () => (request: Parameters<Reply>[0]) => {
			requests++;
			return reply(request);
		}),
	);
	const provider =
		options.oauth === true
			? {
					...faux.provider,
					auth: {
						...faux.provider.auth,
						oauth: {
							name: "Faux sign-in",
							login: async () => {
								throw new Error("no login here");
							},
							refresh: async () => {
								throw new Error('400 {"error":"invalid_grant","error_description":"bob@example.com sk-faux-refresh"}');
							},
							toAuth: async (credential: OAuthCredential) => ({ apiKey: credential.access }),
						},
					},
				}
			: options.stored === true
				? { ...faux.provider, auth: STORED }
				: faux.provider;
	let made: ReturnType<typeof createModels> | undefined;
	const started = await startDaemon({
		home,
		port: 0,
		models: (credentials) => {
			const models = createModels({ credentials });
			models.setProvider(provider as typeof faux.provider);
			if (options.second === true) {
				const other = fauxProvider({ provider: SECOND });
				other.setResponses(Array.from({ length: 50 }, () => reply));
				models.setProvider({ ...other.provider, auth: STORED } as typeof faux.provider);
			}
			made = models;
			return models;
		},
		log: (line) => log.push(line),
		box: hostBox(home),
		web,
		settings: { retry: { baseDelayMs: 5, maxAgentDelayMs: 20 } },
	});
	const token = (await readDaemonFile(home))!.token!;
	const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${started.port}/api${path}`, {
			...init,
			headers: { authorization: `Bearer ${token}`, ...init.headers },
		});
		if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
		return (await response.json()) as T;
	};
	const greeted = async () => {
		await api<GreetingView>("/greeting", { method: "POST" });
		return until(async () => {
			const state = await api<GreetingView>("/greeting");
			return state.state === "answered" || state.state === "failed" ? state : undefined;
		});
	};
	/** The chat's failed answer's words, as `/items` reads them now. */
	const errorIn = (chat: number) =>
		until(async () => {
			const page = await api<{ items: { role: string; error?: string }[] }>(`/chats/${chat}/items`);
			return page.items.find((item) => item.role === "assistant" && item.error !== undefined)?.error;
		});
	const say = (text: string) =>
		api<{ chat: number }>("/messages", {
			method: "POST",
			body: JSON.stringify({ id: randomUUID(), thread: `agent:${LEAD}`, text }),
		});
	/** The chat's live events from now on, as its stream sends them, until `stop`. */
	const events = async (chat: number) => {
		const seen: LiveEvent[] = [];
		const stop = new AbortController();
		const response = await fetch(`http://127.0.0.1:${started.port}/api/chats/${chat}/events`, {
			headers: { authorization: `Bearer ${token}` },
			signal: stop.signal,
		});
		const reader = response.body!.getReader();
		const decoder = new TextDecoder();
		void (async () => {
			let buffered = "";
			for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
				buffered += decoder.decode(chunk.value, { stream: true });
				for (let end = buffered.indexOf("\n\n"); end !== -1; end = buffered.indexOf("\n\n")) {
					seen.push(JSON.parse(buffered.slice(0, end).replace(/^data: /, "")) as LiveEvent);
					buffered = buffered.slice(end + 2);
				}
			}
		})().catch(() => {});
		return { seen, stop: () => stop.abort() };
	};
	const key = async (value: string | undefined) => {
		const store = new FileCredentialStore(home);
		if (value === undefined) await store.delete("faux");
		else await store.modify("faux", async () => ({ type: "api_key", key: value }));
	};
	return {
		home,
		api,
		log,
		greeted,
		errorIn,
		events,
		say,
		key,
		models: () => made!,
		requests: () => requests,
		close: () => started.close(),
	};
}

const hello = fauxAssistantMessage([fauxToolCall("message_user", { text: "hello" })], { stopReason: "toolUse" });
const lastRole = (request: Parameters<Reply>[0]) => request.messages.at(-1)?.role;

describe("a model's failure through the daemon", () => {
	it("is retried as the provider said it: overloaded, then the greeting answers on the second request", async () => {
		let n = 0;
		const d = await daemon((request) => {
			if (lastRole(request) === "toolResult") return fauxAssistantMessage("done");
			n++;
			return n === 1 ? fauxAssistantMessage("", { stopReason: "error", errorMessage: "529 overloaded_error" }) : hello;
		});
		try {
			expect(await d.greeted()).toEqual({ state: "answered" });
			expect(n).toBe(2);
		} finally {
			await d.close();
		}
	});

	it("compacts a context that overflowed, as the provider said it, and answers", async () => {
		let overflowed = false;
		let summarized = false;
		const d = await daemon((request) => {
			const text = JSON.stringify(request.messages);
			if (text.includes("context checkpoint summary")) {
				summarized = true;
				return fauxAssistantMessage("## Goal\nSay hello.");
			}
			if (lastRole(request) === "toolResult") return fauxAssistantMessage("done");
			if (text.includes("ZZSECOND") && !overflowed) {
				overflowed = true;
				return fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: "prompt is too long: 250000 tokens > 200000 maximum",
				});
			}
			return hello;
		});
		try {
			expect(await d.greeted()).toEqual({ state: "answered" });
			// enough before it to compact: more than the newest turns a compaction keeps
			let chat = 0;
			for (const [text, words] of [
				["ZZONE", 8000],
				["ZZTWO", 8000],
				["ZZTHREE", 8000],
				["ZZSECOND", 10],
			] as const)
				({ chat } = await d.api<{ chat: number }>("/messages", {
					method: "POST",
					body: JSON.stringify({
						id: randomUUID(),
						thread: `agent:${LEAD}`,
						text: `${text} ${"words ".repeat(words)}`,
					}),
				}));
			// the overflow compacted the chat, and the run answered after it
			const items = await until(async () => {
				const page = await d.api<{ items: { role: string; reason?: string; text?: string }[] }>(`/chats/${chat}/items`);
				const at = page.items.findIndex((item) => item.role === "compaction" && item.reason === "overflow");
				return at >= 0 && page.items.slice(at).some((item) => item.text === "done") ? page.items : undefined;
			});
			expect(summarized).toBe(true);
			// what the provider said is the store's and the log's, never the chat's
			expect(JSON.stringify(items)).not.toContain("prompt is too long");
			expect(d.log.some((line) => line.includes("prompt is too long"))).toBe(true);
			expect(overflowed).toBe(true);
		} finally {
			await d.close();
		}
	});

	it("says a sign-in that could not be renewed in words, and logs what the provider said, scrubbed", async () => {
		const d = await daemon(() => hello, { oauth: true });
		await new FileCredentialStore(d.home).modify("faux", async () => ({
			type: "oauth",
			access: "sk-faux-access",
			refresh: "sk-faux-refresh",
			expires: 1,
		}));
		try {
			const failed = await d.greeted();
			expect(failed).toMatchObject({ state: "failed", why: MODEL_WORDS.signIn, fix: "signIn" });
			expect(JSON.stringify(failed)).not.toMatch(/invalid_grant|bob@example|sk-faux/);
			const lines = await until(async () => {
				const found = d.log.filter((line) => line.includes("OAuth refresh failed"));
				return found.length > 0 ? found : undefined;
			});
			expect(lines.join("\n")).toContain("[a credential, hidden]");
			expect(d.log.join("\n")).not.toContain("sk-faux-refresh");
		} finally {
			await d.close();
		}
	});

	it("marks a reply that failed at a sign-in that stops renewing, from the store, and its chat says what it waits for", async () => {
		const d = await daemon(() => hello, { oauth: true });
		try {
			await d.api<GreetingView>("/greeting/skip", { method: "POST" });
			await new FileCredentialStore(d.home).modify("faux", async () => ({
				type: "oauth",
				access: "sk-faux-access",
				refresh: "sk-faux-refresh",
				expires: 1,
			}));
			const { chat } = await d.say("hi");
			const failed = await until(async () => {
				const page = await d.api<{ items: Item[] }>(`/chats/${chat}/items`);
				return page.items.find((item) => item.role === "assistant" && item.error !== undefined);
			});
			// which outage it failed in: the provider, and since when its renewal failed, as the store had it then
			expect(failed).toMatchObject({
				signIn: { provider: "faux", since: expect.any(Number) },
				error: `${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}`,
			});
			// the chat thinks with that provider: its row says so, still checked (expired comes a quarter hour on)
			const row = (await d.api<ChatRow[]>("/chats")).find((each) => each.chat === chat);
			expect(row?.waits).toEqual({ provider: d.models().getProvider("faux")?.name });
		} finally {
			await d.close();
		}
	});

	it("says a model the provider does not know returned an error, in every exit, and the log has the provider's words", async () => {
		const said = '404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}';
		const d = await daemon(() => fauxAssistantMessage("", { stopReason: "error", errorMessage: said }));
		try {
			// the greeting
			const failed = await d.greeted();
			expect(failed).toMatchObject({ state: "failed", why: MODEL_WORDS.failed });
			// a chat's turn: its answer as the chat draws it
			await d.api<GreetingView>("/greeting/skip", { method: "POST" });
			const posted = await d.api<{ chat: number }>("/messages", {
				method: "POST",
				body: JSON.stringify({ id: randomUUID(), thread: `agent:${LEAD}`, text: "hi" }),
			});
			const items = await until(async () => {
				const page = await d.api<{ items: { role: string; error?: unknown }[] }>(`/chats/${posted.chat}/items`);
				return page.items.some((item) => item.role === "assistant" && item.error !== undefined)
					? page.items
					: undefined;
			});
			expect(items.find((item) => item.role === "assistant" && item.error !== undefined)?.error).toBe(
				MODEL_WORDS.failed,
			);
			expect(JSON.stringify({ failed, items })).not.toContain("claude-x");
			await until(async () => d.log.some((line) => line.includes("claude-x")));
		} finally {
			await d.close();
		}
	});
	it("says a provider had no key or sign-in when it failed, as recorded then, whatever its credentials are later", async () => {
		const d = await daemon(() => hello, { stored: true });
		try {
			const none = `${MODEL_WORDS.none} ${MODEL_REMEDY.none}`;
			expect(await d.greeted()).toMatchObject({ state: "failed", why: MODEL_WORDS.none, fix: "none" });
			expect(d.requests()).toBe(0);
			await d.api<GreetingView>("/greeting/skip", { method: "POST" });
			const { chat } = await d.say("hi");
			expect(await d.errorIn(chat)).toBe(none);
			// a key added since changes nothing said of a failure before it
			await d.key("sk-faux-added-0123456789");
			expect(await d.models().checkAuth("faux")).toBeDefined();
			expect(await d.errorIn(chat)).toBe(none);
		} finally {
			await d.close();
		}
	});

	it("says a failure with a key as it was, after the key is removed and after its provider is deleted", async () => {
		const d = await daemon(
			() =>
				fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: '404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}',
				}),
			{ stored: true },
		);
		await d.key("sk-faux-held-0123456789");
		try {
			expect(await d.greeted()).toMatchObject({ state: "failed", why: MODEL_WORDS.failed });
			await d.api<GreetingView>("/greeting/skip", { method: "POST" });
			const { chat } = await d.say("hi");
			expect(await d.errorIn(chat)).toBe(MODEL_WORDS.failed);
			await d.key(undefined);
			expect(await d.models().checkAuth("faux")).toBeUndefined();
			expect(await d.errorIn(chat)).toBe(MODEL_WORDS.failed);
			d.models().deleteProvider("faux");
			expect(await d.errorIn(chat)).toBe(MODEL_WORDS.failed);
		} finally {
			await d.close();
		}
	});

	it("says a model banda did not have, by pi-durable's own reason, with the fix and no model's name", async () => {
		const d = await daemon(() => hello, { model: { provider: "faux", modelId: "claude-x" } });
		try {
			expect(await d.greeted()).toEqual({ state: "failed", why: MODEL_WORDS.noModel, fix: "model", provider: "faux" });
			expect(d.requests()).toBe(0);
		} finally {
			await d.close();
		}
	});

	it("says after the owner's message that its run had no model, as the run ends and to a page opened later", async () => {
		const d = await daemon(() => hello, { model: { provider: "faux", modelId: "claude-x" } });
		const words = "this agent's model wasn't available. Choose one in Settings.";
		const ready = (seen: readonly LiveEvent[]) => until(async () => seen.find((event) => event.type === "ready"));
		try {
			await d.greeted();
			await d.api<GreetingView>("/greeting/skip", { method: "POST" });
			// the greeting's run ended the same way, but its input is nobody's message: the chat says nothing of it
			const { chat } = await d.say("hi");
			const first = await d.events(chat);
			expect(await until(async () => first.seen.find((event) => event.type === "ready" && !event.busy))).toMatchObject({
				failed: words,
			});
			first.seen.length = 0;
			await d.say("again");
			// live: the event that ends the run says why, and nothing is said of it while the run works
			const ended = (event: LiveEvent) => event.type === "busy" && !event.busy;
			expect(await until(async () => first.seen.find(ended))).toEqual({ type: "busy", busy: false, failed: words });
			expect(first.seen.find((event) => event.type === "busy" && event.busy)).not.toHaveProperty("failed");
			first.stop();
			// the run stored no failed answer: the chat's items hold the owner's messages alone
			const page = await d.api<{ items: { role: string }[] }>(`/chats/${chat}/items`);
			expect(page.items.filter((item) => item.role === "assistant")).toEqual([]);
			// a page opened later reads it from the store
			const later = await d.events(chat);
			expect(await ready(later.seen)).toMatchObject({ busy: false, failed: words });
			later.stop();
			expect(d.requests()).toBe(0);
		} finally {
			await d.close();
		}
	});

	it("says nothing in the chat of a greeting whose run had no model: its input is nobody's message", async () => {
		const d = await daemon(() => hello, { model: { provider: "faux", modelId: "claude-x" } });
		try {
			await d.greeted();
			const chats = await d.api<{ chat: number }[]>("/chats");
			const stream = await d.events(chats[0]!.chat);
			const first = await until(async () => stream.seen.find((event) => event.type === "ready"));
			stream.stop();
			expect(first).toMatchObject({ busy: false });
			expect(first).not.toHaveProperty("failed");
		} finally {
			await d.close();
		}
	});

	it("records no key for the provider that failed, whatever another provider holds", async () => {
		// the failing provider has no key and another has one: the fact is the failing provider's
		const without = await daemon(() => hello, { second: true, model: { provider: SECOND, modelId: "faux-1" } });
		try {
			expect(await without.models().checkAuth("faux")).toBeDefined();
			expect(await without.models().checkAuth(SECOND)).toBeUndefined();
			expect(await without.greeted()).toMatchObject({ state: "failed", why: MODEL_WORDS.none, fix: "none" });
		} finally {
			await without.close();
		}
		// the failing provider has a key and another has none: nothing is recorded
		const held = await daemon(
			() => fauxAssistantMessage("", { stopReason: "error", errorMessage: "404 no such model" }),
			{
				second: true,
			},
		);
		try {
			expect(await held.models().checkAuth(SECOND)).toBeUndefined();
			expect(await held.greeted()).toEqual({ state: "failed", why: MODEL_WORDS.failed, provider: "faux" });
		} finally {
			await held.close();
		}
	});

	it("says a compaction that failed in banda's words in the chat's context, and the log has the provider's", async () => {
		const said = "summarizer refused: ZZRAW-COMPACTION";
		const d = await daemon((request) => {
			const text = JSON.stringify(request.messages);
			if (text.includes("context checkpoint summary"))
				return fauxAssistantMessage("", { stopReason: "error", errorMessage: said });
			if (lastRole(request) === "toolResult") return fauxAssistantMessage("done");
			if (text.includes("ZZSECOND"))
				return fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: "prompt is too long: 250000 tokens > 200000 maximum",
				});
			return hello;
		});
		try {
			expect(await d.greeted()).toEqual({ state: "answered" });
			let chat = 0;
			for (const [text, words] of [
				["ZZONE", 8000],
				["ZZTWO", 8000],
				["ZZTHREE", 8000],
				["ZZSECOND", 10],
			] as const)
				({ chat } = await d.api<{ chat: number }>("/messages", {
					method: "POST",
					body: JSON.stringify({
						id: randomUUID(),
						thread: `agent:${LEAD}`,
						text: `${text} ${"words ".repeat(words)}`,
					}),
				}));
			const context = await until(async () => {
				const read = await d.api<{ failure?: string }>(`/chats/${chat}/context`);
				return read.failure === undefined ? undefined : read;
			});
			expect(context.failure).toBe(MODEL_WORDS.failed);
			expect(JSON.stringify(context)).not.toContain("ZZRAW");
			await until(async () => d.log.some((line) => line.includes("ZZRAW-COMPACTION")));
		} finally {
			await d.close();
		}
	});

	it("logs a failed inference once, scrubbed: a face the provider could not design", async () => {
		const d = await daemon(() =>
			fauxAssistantMessage("", { stopReason: "error", errorMessage: "403 forbidden for sk-faux-held-key-0123456789" }),
		);
		await new FileCredentialStore(d.home).modify("faux", async () => ({
			type: "api_key",
			key: "sk-faux-held-key-0123456789",
		}));
		try {
			await expect(
				d.api("/faces", { method: "POST", body: JSON.stringify({ description: "a teapot" }) }),
			).rejects.toThrow(sentence(MODEL_WORDS.failed));
			const lines = await until(async () => {
				const found = d.log.filter((line) => line.startsWith("the model provider faux failed:"));
				return found.length > 0 ? found : undefined;
			});
			expect(lines).toEqual(["the model provider faux failed: 403 forbidden for [a credential, hidden]"]);
		} finally {
			await d.close();
		}
	});
});
