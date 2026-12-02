/**
 * An answered approval reads what ran: the owner's text where they edited it, said against what the agent drafted, and
 * nothing left to edit. Through the chat's segments as the feed builds them, and the card's own functions.
 */
import { describe, expect, it } from "vitest";
import type { Item } from "../../../src/server/api.ts";
import { draftCard, fieldValue } from "../app/draft-card.ts";
import type { Ask } from "../lib/api.ts";
import { view } from "../lib/chat.ts";

describe("an answered approval", () => {
	it("reads what ran: the owner's title against the agent's, the untouched description as drafted, nothing editable", () => {
		const ask: Extract<Ask, { type: "approval" }> = {
			type: "approval",
			tool: "github__update_pull_request",
			args: { owner: "acme", repo: "banda", pullNumber: 34, title: "Drafted title", body: "Drafted description" },
			label: "Change acme/banda #34",
			editable: ["title", "body"],
		};
		const answered: Item = {
			id: 1,
			role: "wait",
			ask,
			outcome: "answered",
			answer: "approve",
			at: 1,
			edited: { ...ask.args, title: "Owner's title" },
		};
		const segment = view([answered], [], { busy: false, running: [], thinking: false }).find(
			(each) => each.kind === "approval",
		);
		if (segment?.kind !== "approval") throw new Error("no approval segment");
		expect(segment.ended?.said).toContain("Approved as you edited it");
		const card = draftCard(segment.ask, undefined);
		expect(card.readOnly).toBe(true);
		expect(fieldValue(segment.ask.args, { title: "typed" }, segment.drafted, "title", card.readOnly)).toEqual({
			value: "Owner's title",
			original: "Drafted title",
		});
		expect(fieldValue(segment.ask.args, {}, segment.drafted, "body", card.readOnly)).toEqual({
			value: "Drafted description",
			original: "Drafted description",
		});
	});
});
