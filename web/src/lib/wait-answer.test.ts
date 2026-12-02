/**
 * What answering an approval sends the daemon, byte for byte: Allow on a run again (an interrupted effect) sends no
 * edit and no permission, not even an empty edits object, which the daemon refuses; Skip and Don't send a denial and
 * nothing else; and an open card sends the owner's edits and only the permission they ticked.
 */
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Ask } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { approvalAnswer, draftCard } from "../app/draft-card.ts";

type Approval = Extract<Ask, { type: "approval" }>;

const sent: { path: string; body: unknown }[] = [];
async function loaded() {
	vi.resetModules();
	const answer = async (path: string, init: RequestInit) => {
		sent.push({ path, body: JSON.parse(String(init.body)) });
		return new Response(JSON.stringify({ chat: 1 }), { status: 200, headers: { "content-type": "application/json" } });
	};
	vi.doMock("./transport.ts", () => ({
		pickTransport: () => ({ identified: false, request: answer, stream: answer }),
	}));
	vi.stubGlobal("location", { hash: "#token=t", pathname: "/", search: "" });
	vi.stubGlobal("history", { replaceState: () => {} });
	vi.stubGlobal("addEventListener", () => {});
	return await import("./api.ts");
}

afterEach(() => {
	vi.doUnmock("./transport.ts");
	vi.unstubAllGlobals();
	sent.length = 0;
});

const approval: Approval = {
	type: "approval",
	tool: "github__add_issue_comment",
	label: "Comment on owner/repo #34",
	verb: "Comment",
	args: { owner: "owner", repo: "repo", issue_number: 34, body: "Original stored bytes\nsecond line" },
	editable: ["body"],
	scopes: [{ scope: "task", words: "Don't ask again for this task" }],
};
const edits = fc.dictionary(fc.constantFrom("body", "title"), fc.string({ maxLength: 8 }), { maxKeys: 2 });

describe("an approval's answer, as sent", () => {
	it("on a run again: Retry sends the approval alone, Skip the denial alone, whatever was typed or ticked", async () => {
		const { answerWait } = await loaded();
		await fc.assert(
			fc.asyncProperty(edits, fc.boolean(), async (typed, scoped) => {
				sent.length = 0;
				const card = draftCard({ ...approval, interrupted: true }, "interrupted-direct");
				await answerWait("interrupted-direct", "approve", "approval", approvalAnswer(card, typed, scoped));
				await answerWait("interrupted-direct", "deny", "approval");
				expect(sent).toEqual([
					{ path: "/api/waits/interrupted-direct", body: { answer: "approve", type: "approval", via: "web" } },
					{ path: "/api/waits/interrupted-direct", body: { answer: "deny", type: "approval", via: "web" } },
				]);
			}),
			{ numRuns: pbtRuns(50) },
		);
	});

	it("on an open card: the owner's edits, and a permission only when they ticked the scope", async () => {
		const { answerWait } = await loaded();
		await fc.assert(
			fc.asyncProperty(edits, fc.boolean(), async (typed, scoped) => {
				sent.length = 0;
				const card = draftCard(approval, "open-wait");
				await answerWait("open-wait", "approve", "approval", approvalAnswer(card, typed, scoped, 0));
				expect(sent).toEqual([
					{
						path: "/api/waits/open-wait",
						body: {
							answer: "approve",
							type: "approval",
							via: "web",
							edits: typed,
							...(scoped ? { permission: { scope: "task" } } : {}),
						},
					},
				]);
			}),
			{ numRuns: pbtRuns(50) },
		);
	});
});
