/** The band's rows: the newest thing said and who said it, an open ask in a few words, and where the owner read. */
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { AgentDoc, type ConversationId, createRegistry, defineTask } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { readChat } from "../src/core/chat-reads.ts";
import { RoutineRuns } from "../src/core/routines.ts";
import { CONFIRMED_MS, SignInTrouble } from "../src/core/sign-in-trouble.ts";
import { context, openStore } from "../src/core/store.ts";
import { Routes } from "../src/core/turn.ts";
import { WAIT } from "../src/core/wait.ts";
import { askOf, askWords, chats } from "../src/server/transcript.ts";
import { echoModels } from "./fixtures/models.ts";
import { tempHome, until } from "./helpers.ts";

/** A task no registry here holds: it is parked, as a task of a definition the daemon lost would be. */
const Lost = defineTask<null, { phase: "idle" }, null>({
	name: "test.lost",
	version: 1,
	initial: () => ({ phase: "idle" }),
	phases: { idle: async () => {} },
	abort: async () => {},
});

describe("chat rows", () => {
	it("carry the newest words, who said them, and the read cursor", async () => {
		const harness = await openStore(await tempHome(), { registry: createRegistry(), models: echoModels().models });
		try {
			const chat = await harness.commit(async (tx) => {
				const { id } = await tx.createConversation({ ownership: { kind: "ownerless" } });
				(await tx.doc(Routes)).chats[id] = { origin: { gateway: "web", peer: "owner" }, agent: "sancho" };
				await tx.appendEntry(id, {
					kind: "test.owner",
					model: [{ role: "user", content: "Find me a **flight**", timestamp: 1 }],
				});
				return Number(id);
			}, context);
			let [row] = await chats(harness);
			expect(row).toMatchObject({ chat, excerpt: "Find me a flight", by: "owner", read: 0 });

			await harness.commit(async (tx) => {
				await tx.appendEntry(chat as never, {
					kind: "test.reply",
					model: [fauxAssistantMessage([fauxToolCall("message_user", { text: "Three fit.\n\nThe 9:15 is best." })])],
				});
			}, context);
			[row] = await chats(harness);
			expect(row).toMatchObject({ excerpt: "Three fit. The 9:15 is best.", by: "agent", unread: 1 });

			// a file alone: the row still says what reached the owner
			await harness.commit(async (tx) => {
				await tx.appendEntry(chat as never, {
					kind: "test.file",
					model: [fauxAssistantMessage([fauxToolCall("message_user", { files: ["/work/out/report.pdf"] })])],
				});
			}, context);
			[row] = await chats(harness);
			expect(row).toMatchObject({ excerpt: "Sent report.pdf", unread: 2, reactions: 0 });
			const said = row?.said;

			// a reaction is never news: not unread, not the excerpt, not what orders the row, but a reaction of its own
			await harness.commit(async (tx) => {
				await tx.appendEntry(chat as never, {
					kind: "test.react",
					model: [fauxAssistantMessage([fauxToolCall("react", { reaction: "👍" })], { timestamp: 5_000 })],
				});
			}, context);
			[row] = await chats(harness);
			expect(row).toMatchObject({ excerpt: "Sent report.pdf", by: "agent", unread: 2, reactions: 1 });
			expect(row?.said).toBe(said);

			// a message that asks is never unread, even with words of its own: its ask says it
			await harness.commit(async (tx) => {
				await tx.appendEntry(chat as never, {
					kind: "test.asks",
					model: [
						fauxAssistantMessage([fauxToolCall("message_user", { text: "Found three.", question: "Book the 9:15?" })]),
					],
				});
			}, context);
			[row] = await chats(harness);
			expect(row).toMatchObject({ unread: 2, reactions: 1 });

			// the owner approving a draft is their newest act: it dates and words the row
			await harness.commit(async (tx) => {
				await tx.appendEntry(chat as never, {
					kind: WAIT,
					data: {
						ask: { type: "approval", tool: "github_comment", args: {}, label: "Comment on #34" },
						outcome: "answered",
						answer: "approve",
						at: 9_000,
					},
				});
			}, context);
			[row] = await chats(harness);
			expect(row).toMatchObject({ excerpt: "Approved: Comment on #34", by: "owner", said: 9_000 });

			// a question the owner answered says so: it never reads as the ask it was
			await harness.commit(async (tx) => {
				await tx.appendEntry(chat as never, {
					kind: WAIT,
					data: {
						ask: { type: "question", question: "Book the 9:15?" },
						outcome: "answered",
						answer: "Book it",
						at: 9_500,
					},
				});
			}, context);
			[row] = await chats(harness);
			expect(row).toMatchObject({ excerpt: "Answered: Book the 9:15?", by: "owner", said: 9_500 });

			await readChat(harness, chat);
			[row] = await chats(harness);
			expect(row?.read).toBeGreaterThan(0);
			expect(row?.unread).toBe(0);
			expect(row?.ask).toBeUndefined();
		} finally {
			await harness.close(context);
		}
	});

	it("look failed while a task of theirs cannot run, a routine's run's included", async () => {
		const harness = await openStore(await tempHome(), { registry: createRegistry(), models: echoModels().models });
		try {
			const [home, other] = await harness.commit(async (tx) => {
				const chat = async () => {
					const { id } = await tx.createConversation({ ownership: { kind: "ownerless" } });
					(await tx.doc(Routes)).chats[id] = { origin: { gateway: "web", peer: "owner" }, agent: "sancho" };
					return id;
				};
				return [await chat(), await chat()];
			}, context);
			const park = (chat: ConversationId) =>
				harness.commit(
					(tx) => tx.createTask(Lost, null, { ownership: { kind: "conversation" }, conversationId: chat }),
					context,
				);
			const looks = async () => new Map((await chats(harness)).map((row) => [row.chat, row.look]));
			expect(await looks()).toEqual(
				new Map([
					[home, undefined],
					[other, undefined],
				]),
			);

			// a routine's run runs in a conversation of its own, and its row is the chat it speaks in
			const run = await harness.commit(async (tx) => {
				const { id } = await tx.createConversation({ ownership: { kind: "ownerless" } });
				(await tx.doc(RoutineRuns)).runs[id] = {
					agent: "sancho",
					routine: "r",
					chat: home,
					wake: { routine: "r", due: 0, description: "R" },
				};
				return id;
			}, context);
			await park(run);
			await until(async () => (await looks()).get(home) === "failed");
			expect((await looks()).get(other)).toBeUndefined();

			await park(other);
			await until(async () => (await looks()).get(other) === "failed");
		} finally {
			await harness.close(context);
		}
	});

	it("say the provider each thinks with while its renewal fails, by its name, expired once the daemon calls it so", async () => {
		const harness = await openStore(await tempHome(), { registry: createRegistry(), models: echoModels().models });
		try {
			/** A chat of `agent` thinking with `provider`. */
			const chatOn = (agent: string, provider: string) =>
				harness.commit(async (tx) => {
					const { id } = await tx.createConversation({ ownership: { kind: "ownerless" } });
					(await tx.doc(Routes)).chats[id] = { origin: { gateway: "fake", peer: "owner", thread: agent }, agent };
					(await tx.doc(AgentDoc, id)).model = { provider, modelId: "m" };
					return Number(id);
				}, context);
			const mara = await chatOn("mara", "anthropic");
			const otto = await chatOn("otto", "openai");
			const name = (provider: string) => (provider === "anthropic" ? "Anthropic" : provider);
			const waits = async () =>
				new Map((await chats(harness, context, name)).map((row) => [row.chat, row.waits] as const));
			const fail = (since: number, last: number) =>
				harness.commit(async (tx) => {
					(await tx.doc(SignInTrouble)).providers.anthropic = { since, last, expires: 0, check: 0 };
				}, context);
			expect([...(await waits()).values()]).toEqual([undefined, undefined]);
			// failing, not yet for a quarter of an hour: still checked; only the chat on that provider says it
			await fail(0, CONFIRMED_MS - 1);
			expect((await waits()).get(mara)).toEqual({ provider: "Anthropic" });
			expect((await waits()).get(otto)).toBeUndefined();
			await fail(0, CONFIRMED_MS);
			// which outage: the provider by its id, and since when it failed
			expect((await waits()).get(mara)).toEqual({
				provider: "Anthropic",
				expired: true,
				outage: { provider: "anthropic", since: 0 },
			});
			// a stream that cannot name it says nothing of it
			expect((await chats(harness)).find((row) => row.chat === mara)?.waits).toBeUndefined();
			// a renewal that works clears the mark, and with it the row's
			await harness.commit(async (tx) => {
				delete (await tx.doc(SignInTrouble)).providers.anthropic;
			}, context);
			expect((await waits()).get(mara)).toBeUndefined();
		} finally {
			await harness.close(context);
		}
	});

	it("say an open ask in a few words, and whether it is a question rather than a permission", () => {
		expect(askOf({ type: "question", question: "Book the 9:15?" })).toEqual({ ask: "Book the 9:15?", question: true });
		expect(askOf({ type: "approval", tool: "github_comment", args: {}, label: "Comment on #34" })).toEqual({
			ask: "Comment on #34",
		});
		expect(askWords({ type: "question", question: "Book the **9:15**?" })).toBe("Book the 9:15?");
		expect(askWords({ type: "approval", tool: "github_comment", args: {}, label: "Comment on #34" })).toBe(
			"Comment on #34",
		);
		expect(askWords({ type: "approval", tool: "github_comment", args: {} })).toBe("github_comment");
	});
});
