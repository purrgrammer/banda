/**
 * A held request's approval card: it leads with what it is and the fields it sends, and keeps the request whole
 * (headers, raw body) behind "Details", shut until the owner opens it.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import type { Ask } from "../lib/api.ts";
import { argList, draftParts, wildcardWarning } from "../lib/chat.ts";

const ask: Extract<Ask, { type: "approval" }> = {
	type: "approval",
	tool: "browser_send",
	label: "send a request from www.cp.pt to api-gateway.cp.pt/cp/services/travel-api/journeys",
	details: ["page", "method", "address", "headers", "body"],
	floor: "credentials",
	args: {
		sends: { travelDate: "2026-12-12", filters: "(2 fields)" },
		page: "www.cp.pt",
		method: "POST",
		address: "https://api-gateway.cp.pt/cp/services/travel-api/journeys",
		headers: "Content-Type: application/json\nx-api-key: ca39… (32 characters)",
		body: '{"travelDate":"2026-12-12","filters":{"class":2,"adults":1}}',
		_write: "w1",
		_hash: "abc",
	},
};

describe("a held request's card", () => {
	it("lays the draft out as facts it leads with and details behind a disclosure", () => {
		const parts = draftParts(ask);
		expect(parts.fields).toEqual([]);
		expect(argList(parts.rest)).toEqual([
			["sends › travelDate", "2026-12-12"],
			["sends › filters", "(2 fields)"],
		]);
		expect(parts.details.map(([term]) => term)).toEqual(["page", "method", "address", "headers", "body"]);
	});

	it("never leads with an argument it keeps behind Details: the headers and raw body wait there", () => {
		const name = fc.constantFrom("page", "method", "address", "headers", "body", "to", "sends", "title");
		fc.assert(
			fc.property(fc.dictionary(name, fc.string({ maxLength: 8 })), fc.uniqueArray(name), (args, details) => {
				const parts = draftParts({ ...ask, args, details });
				const led = argList(parts.rest).map(([term]) => term.split(" › ")[0]);
				for (const hidden of parts.details.map(([term]) => term)) expect(led).not.toContain(hidden);
				expect(parts.details.every(([term]) => (details as readonly string[]).includes(term))).toBe(true);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("an approval with no details draws no disclosure, and keeps every argument as a fact", () => {
		const { details: _details, ...rest } = ask;
		const plain: typeof ask = { ...rest, args: { to: "ines@example.com" } };
		const parts = draftParts(plain);
		expect(parts.details).toEqual([]);
		expect(argList(parts.rest)).toEqual([["to", "ines@example.com"]]);
	});
});

describe("an ask_hosts draft naming *", () => {
	it("flags every host exactly when a line, trimmed, is *, and only for ask_hosts", () => {
		const line = fc.constantFrom("relay.damus.io", "nos.lol", "*.example.com", "*", " * ", "**", "");
		fc.assert(
			fc.property(fc.array(line, { maxLength: 5 }), fc.constantFrom("ask_hosts", "browser_send"), (lines, tool) => {
				const warning = wildcardWarning(tool, lines.join("\n"));
				const every = tool === "ask_hosts" && lines.some((one) => one.trim() === "*");
				expect(warning !== undefined).toBe(every);
				if (every) expect(warning).toContain("every host");
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
