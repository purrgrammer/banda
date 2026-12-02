/**
 * An approval card sends the daemon what the owner did on it and nothing more: a permission only when they ticked the
 * scope the daemon offered, none on the floor, and a run again exactly as drafted, whatever was typed or ticked.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Ask } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { approvalAnswer, draftCard, draftWhat, fieldValue } from "./draft-card.ts";

type Approval = Extract<Ask, { type: "approval" }>;

const scopeKind = fc.constantFrom("task", "hour", "today", "always", "host" as const);
const approval: fc.Arbitrary<Approval> = fc.record(
	{
		type: fc.constant("approval" as const),
		tool: fc.constantFrom("gmail__send_message", "github__create_issue", "bash", "ask_hosts"),
		args: fc.dictionary(fc.constantFrom("to", "title", "body", "hosts"), fc.string(), { maxKeys: 4 }),
		verb: fc.constantFrom("Send", "Comment", "Publish"),
		interrupted: fc.boolean(),
		floor: fc.constant({ reason: "invented" } as unknown as NonNullable<Approval["floor"]>),
		scopes: fc.array(fc.record({ scope: scopeKind, words: fc.string() }), { maxLength: 3 }),
	},
	{ requiredKeys: ["type", "tool", "args"] },
);
const edits = fc.dictionary(fc.constantFrom("to", "title", "body", "hosts"), fc.string(), { maxKeys: 4 });
const wait = fc.option(fc.constantFrom("w-1", "w-2"), { nil: undefined });

describe("an approval card", () => {
	it("gives a permission exactly when the owner ticked a scope the daemon offered, off the floor and not a run again", () => {
		fc.assert(
			fc.property(approval, wait, edits, fc.boolean(), (ask, at, typed, scoped) => {
				const card = draftCard(ask, at);
				const sent = approvalAnswer(card, typed, scoped, 0);
				const offered = ask.interrupted !== true && ask.floor === undefined && (ask.scopes?.length ?? 0) > 0;
				expect("permission" in sent).toBe(scoped && offered);
				if (sent.permission !== undefined) {
					const first = ask.scopes?.[0]?.scope;
					expect(sent.permission.scope).toBe(first === "hour" || first === "today" ? "until" : first);
				}
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("runs again exactly what was drafted: no edit and no permission travel, and nothing is editable", () => {
		fc.assert(
			fc.property(approval, wait, edits, fc.boolean(), (ask, at, typed, scoped) => {
				const card = draftCard({ ...ask, interrupted: true }, at);
				expect(approvalAnswer(card, typed, scoped)).toEqual({});
				expect(card).toMatchObject({ readOnly: true, verb: "Retry", declineLabel: "Skip", scope: undefined });
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("says the daemon's verb, or Allow, never a word the label or arguments carry", () => {
		fc.assert(
			fc.property(approval, wait, (ask, at) => {
				const { verb } = draftCard({ ...ask, interrupted: false }, at);
				expect(verb).toBe(ask.verb ?? "Allow");
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("shows the owner's edit only while open, and what ran once answered, each said against the agent's draft", () => {
		fc.assert(
			fc.property(
				fc.dictionary(fc.constantFrom("title", "body"), fc.string(), { minKeys: 2 }),
				edits,
				fc.option(fc.dictionary(fc.constantFrom("title", "body"), fc.string()), { nil: undefined }),
				fc.constantFrom("title", "body"),
				fc.boolean(),
				(args, typed, drafted, name, readOnly) => {
					const { value, original } = fieldValue(args, typed, drafted, name, readOnly);
					expect(value).toBe(readOnly ? args[name] : (typed[name] ?? args[name]));
					expect(original).toBe(drafted?.[name] ?? args[name]);
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("an approval card's heading", () => {
	it("names the email's recipient as the owner edited it, and the drafted one until they do", () => {
		const address = fc.emailAddress();
		fc.assert(
			fc.property(address, fc.option(address, { nil: undefined }), fc.boolean(), (drafted, edited, interrupted) => {
				const ask: Approval = {
					type: "approval",
					tool: "gmail__send_message",
					args: { to: drafted, subject: "Hi", body: "Hello" },
					interrupted,
				};
				const heading = draftWhat(ask, edited === undefined ? {} : { to: edited }, "Send an email");
				if (interrupted) expect(heading).toBe("Send an email");
				else expect(heading).toBe(`Send email to ${edited ?? drafted}`);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("names a new event by its title as edited, and says the daemon's label for any other draft", () => {
		fc.assert(
			fc.property(
				fc.string({ maxLength: 12 }),
				fc.option(fc.string({ maxLength: 12 }), { nil: undefined }),
				(title, edited) => {
					const event: Approval = { type: "approval", tool: "calendar__create_event", args: { title } };
					const shown = (edited ?? title).trim();
					expect(draftWhat(event, edited === undefined ? {} : { title: edited }, "label")).toBe(
						shown === "" ? "Create an event" : `Create “${shown}”`,
					);
					const other: Approval = { type: "approval", tool: "github__create_issue", args: { to: "x", title } };
					expect(draftWhat(other, { to: "y", title: "z" }, "Create an issue")).toBe("Create an issue");
				},
			),
			{ numRuns: pbtRuns(100) },
		);
	});
});
