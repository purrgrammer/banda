/**
 * A coding session's final report past what its result carries reaches its agent whole, on demand: the result says how
 * much it left out, and `harness__result` pages the rest, read back character for character. Only the agent's own
 * sessions are read, and a report's blob is released with its session's record.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	type Context as ModelContext,
} from "@earendil-works/pi-ai";
import { createRegistry, type TaskId } from "@earendil-works/pi-durable";
import { expect, it, onTestFinished, vi } from "vitest";
import { Blobs, hold } from "../src/core/blobs.ts";
import { OWNER } from "../src/core/gateway.ts";
import { connectHarness, Harnesses, type HarnessSession } from "../src/core/harness.ts";
import { Search } from "../src/core/search.ts";
import { searchService } from "../src/core/search-service.ts";
import { context, openStore } from "../src/core/store.ts";
import { defineCore, type TurnResult } from "../src/core/turn.ts";
import { harnessesArea } from "../src/server/routes/harnesses.ts";
import { blobStore, FAUX_MODEL, FakeGateway, tempHome, until } from "./helpers.ts";

/** 6 characters, 7 UTF-16 units: a cut or a page by units would split the emoji; `<` must survive the fence. */
const UNIT = "abc🙂d<";
const SAID = UNIT.repeat(3400);
/** The oldest of the ended sessions kept: the next session's end drops its record, and with it its hold. */
const OLDEST = 9000;
/** Another agent's session, running: never this agent's to read. */
const FOREIGN = 8000;

type Result = {
	session: number;
	said: string;
	saidFull?: { chars: number; blob: string };
	earlierFull?: { chars: number; blob?: string }[];
	omitted: { said?: number };
};

const textOf = (content: unknown) =>
	typeof content === "string" ? content : (content as { text?: string }[]).map((part) => part.text ?? "").join("");
const fenced = (text: string, tag: string) => {
	const body = text.split(`<${tag}`)[1]?.split("\n").slice(1).join("\n").split(`</${tag}>`)[0];
	return body === undefined ? undefined : JSON.parse(body);
};

/** The agent hands the fake `script`; woken, it reads another agent's session, then its own report page by page. */
async function scenario(script: string, env: { [name: string]: string } = {}) {
	const home = await tempHome();
	const root = join(home, "code");
	await mkdir(join(root, "app", ".git"), { recursive: true });
	vi.stubEnv(
		"BANDA_HARNESSES",
		JSON.stringify({ fake: `${process.execPath} ${join(import.meta.dirname, "fixtures/fake-acp-agent.ts")}` }),
	);
	vi.stubEnv("FAKE_ACP_LOG", join(home, "acp.jsonl"));
	for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	let result: Result | undefined;
	const pages: string[] = [];
	const foreign: string[] = [];
	let finished = false;
	const respond = (request: ModelContext) => {
		const last = [...request.messages].reverse().find((message) => message.role !== "system");
		if (last?.role === "toolResult" && last.toolName === "harness__result") {
			const text = textOf(last.content);
			// an earlier message the result names by its blob, when the last was not cut
			const blob = result?.saidFull === undefined ? result?.earlierFull?.[0]?.blob : undefined;
			const named: { [name: string]: string } = blob === undefined ? {} : { blob };
			if (foreign.length === 0) {
				foreign.push(text);
				return fauxAssistantMessage([fauxToolCall("harness__result", { session: result?.session ?? 0, ...named })], {
					stopReason: "toolUse",
				});
			}
			const page = fenced(text, "harness-result-page") as { text: string; next?: number; last: boolean } | undefined;
			if (page !== undefined) pages.push(page.text);
			if (page === undefined || page.last) {
				finished = true;
				return fauxAssistantMessage("Read it all.");
			}
			return fauxAssistantMessage(
				[fauxToolCall("harness__result", { session: result?.session ?? 0, offset: page.next ?? 0, ...named })],
				{ stopReason: "toolUse" },
			);
		}
		if (last?.role === "user") {
			const text = textOf(last.content);
			if (text.includes("<harness-result")) {
				result = fenced(text, "harness-result");
				// first a session of another agent's, running: never its to read
				return fauxAssistantMessage([fauxToolCall("harness__result", { session: FOREIGN })], {
					stopReason: "toolUse",
				});
			}
			if (text === "start")
				return fauxAssistantMessage([fauxToolCall("harness__fake", { prompt: script, project: "app" })], {
					stopReason: "toolUse",
				});
		}
		return fauxAssistantMessage("Done.");
	};
	faux.setResponses(Array.from({ length: 40 }, () => respond as never));
	const registry = createRegistry();
	const blobs = blobStore();
	const core = defineCore({ blobs, gateway: () => new FakeGateway(), model: () => FAUX_MODEL });
	registry.install(core.extension);
	for (const extension of harnessesArea.install!({
		core,
		blobs,
		config: { model: FAUX_MODEL },
		home,
		box: "host",
		retrieval: searchService({
			index: new Search(join(home, "search.db")),
			blobs,
			groups: core.groups,
			harness: () => harness,
		}),
		root: home,
		log: () => {},
	}))
		registry.install(extension);
	const harness = await openStore(home, { models, registry });
	onTestFinished(() => harness.close(context));
	const ended = (i: number, agent: string): HarnessSession => ({
		chat: 1,
		agent,
		harness: "fake",
		folder: root,
		prompt: "say hi",
		state: "closed",
		at: i + 1,
		ended: i + 2,
		steps: [{ kind: "said", text: "hi" }],
		dropped: 0,
		notes: [],
	});
	await harness.commit(async (tx) => {
		await connectHarness(tx, "fake", root, "sancho");
		// twenty ended sessions are kept: the oldest holds a blob its record names
		const doc = await tx.doc(Harnesses);
		for (let i = 0; i < 20; i++) doc.sessions[OLDEST + i] = ended(i, "quijote");
		// another agent's, still running, from another home: never started here, never this agent's to read
		const { ended: _, ...running } = ended(0, "quijote");
		doc.sessions[FOREIGN] = { ...running, state: "working", home: "elsewhere" };
		await hold(
			tx,
			`harness:${OLDEST}`,
			{ sha: "0".repeat(64), name: "said.txt", mimeType: "text/plain", size: 2 },
			"agent",
			1,
		);
	}, context);
	harness.resume();
	const received = await core.receive(harness, {
		id: "start",
		origin: { gateway: "fake", peer: OWNER, thread: "main" },
		text: "start",
		agent: "sancho",
	});
	if (!("turn" in received)) throw new Error(JSON.stringify(received));
	await harness.waitForTask(received.turn as TaskId<TurnResult>, context);
	await until(() => finished, 20);
	return { result, pages, foreign, held: (await harness.snapshot(Blobs, context))?.blobs ?? {} };
}

it("a 20 KB report is read back whole, by pages, from the agent's own session only", async () => {
	const { result, pages, foreign, held } = await scenario(`says 3400 ${UNIT}`);
	// read in pages, it is the report as it was said, character for character
	expect(pages.join("")).toBe(SAID);
	expect(pages.length).toBeGreaterThan(1);
	// the result says what it left out, and where the whole is
	expect(result?.saidFull?.chars).toBe([...SAID].length);
	expect(result?.said.startsWith(UNIT)).toBe(true);
	expect(result?.said.endsWith(UNIT)).toBe(true);
	expect(result?.omitted.said).toBeGreaterThanOrEqual([...SAID].length - 4000);
	expect(foreign[0]).toContain("not one of yours");
	// the report's blob is held by its session; the dropped session's hold went with its record
	expect(Object.keys(held[result?.saidFull?.blob ?? ""]?.holders ?? {})).toEqual([`harness:${result?.session}`]);
	expect(held["0".repeat(64)]?.holders ?? {}).toEqual({});
}, 60_000);

it("a chunk of the report that comes while the session closes is kept with the rest, and named", async () => {
	// Stop's close is never answered, so the session takes its clock to close: a chunk comes meanwhile
	const { result, pages, held } = await scenario(`says 3400 ${UNIT}\nlate 1500 ${UNIT}`, {
		FAKE_ACP_CLOSE: "1",
		FAKE_ACP_CLOSE_HANG: "1",
	});
	expect(result?.saidFull?.blob).toBeDefined();
	expect(pages.join("")).toBe(SAID + UNIT);
	// the session holds the blob its record names, not one of each text it had along the way
	const ours = Object.keys(held).filter((sha) => held[sha]?.holders[`harness:${result?.session}`] !== undefined);
	expect(ours).toEqual([result?.saidFull?.blob]);
}, 60_000);

it("a long report followed by a short last message is read by the blob the result names", async () => {
	const { result, pages } = await scenario(`says 3400 ${UNIT}\nedit src/a.ts +1 -0\nsay Background task finished.`);
	expect(result?.said).toBe("Background task finished.");
	expect(result?.earlierFull).toEqual([{ chars: [...SAID].length, blob: expect.any(String) }]);
	expect(pages.join("")).toBe(SAID);
}, 60_000);
