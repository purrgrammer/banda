/** The app's places in the hash: read and written back the same; anything else is home. */
import { describe, expect, it } from "vitest";
import { sourceHref, sourceLink } from "../src/core/source-link.ts";
import { hrefOf, isSourceHref, lastOf, mainChatAgent, parse, placeOf } from "../web/src/app/where.ts";

describe("where", () => {
	it("reads each place and writes it back", () => {
		for (const hash of [
			"#/",
			"#/a/sancho",
			"#/a/mara-2?at=41",
			"#/g/7",
			"#/g/7?at=3",
			"#/x/mara/atlas",
			"#/x/mara/atlas?call=toolu_01AB.cd%3A1",
			"#/settings",
			"#/connections",
			"#/specimen",
		])
			expect(hrefOf(parse(hash))).toBe(hash);
	});

	it("takes anything else as home, and a bad entry as none", () => {
		expect(parse("#/inbox")).toEqual({ name: "home" });
		expect(parse("#/a/Bad Name")).toEqual({ name: "home" });
		expect(parse("#/a/mara?at=-3")).toEqual({ name: "agent", id: "mara" });
		expect(parse("")).toEqual({ name: "home" });
	});

	it("reads an exchange between two different agents, at a call when one is given", () => {
		expect(parse("#/x/mara/atlas?call=toolu_01AB.cd%3A1")).toEqual({
			name: "exchange",
			a: "mara",
			b: "atlas",
			call: "toolu_01AB.cd:1",
		});
		// a call that is no id drops; an agent with itself, or a bad id, is no exchange
		expect(parse("#/x/mara/atlas?call=%3Cscript%3E")).toEqual({ name: "exchange", a: "mara", b: "atlas" });
		expect(parse("#/x/mara/mara")).toEqual({ name: "home" });
		expect(parse("#/x/mara/Bad Name")).toEqual({ name: "home" });
		expect(lastOf("#/x/mara/atlas")).toBeUndefined();
	});

	it("remembers only a chat as the last place", () => {
		expect(lastOf("#/a/mara?at=9")).toEqual({ name: "agent", id: "mara" });
		expect(lastOf("#/g/4")).toEqual({ name: "group", room: 4 });
		expect(lastOf("#/settings")).toBeUndefined();
		expect(lastOf(null)).toBeUndefined();
	});
});

it("only canonical search source links open inside the app", () => {
	for (const href of ["chat:3/9", "chat:3", "group:4/17", "group:4", "artifact:abcdef0123456789"])
		expect(isSourceHref(href)).toBe(true);
	// as a build before ids wrote them, into transcripts kept since
	for (const href of ["#/a/mara?at=9", "#/g/4?at=17", "#/artifact/abc123"]) expect(isSourceHref(href)).toBe(true);
	for (const href of [
		"chat:0/1",
		"chat:3/0",
		"chat:mara/9",
		"chat:3?at=9",
		"chat:99999999999999999/1",
		"group:-1",
		"artifact:abc123",
		"artifact:abcdef0123456789?v=2",
		undefined,
		"https://example.com/#/a/mara",
		"javascript:alert(1)",
		"#/settings",
		"#token=secret",
		"#/a/mara?token=secret",
		"#/g/-1",
		"#/a/mara?at=9007199254740992",
		"#/artifact/abc123?v=0",
		"#/a/mara?at=1&token=secret",
	])
		expect(isSourceHref(href)).toBe(false);
});

it("reads back each link the daemon writes, by ids alone", () => {
	for (const source of [
		{ kind: "message", chat: 3, entry: 9 },
		{ kind: "message", chat: 3 },
		{ kind: "group", room: 4, entry: 17 },
		{ kind: "artifact", id: "abcdef0123456789" },
	] as const)
		expect(sourceLink(sourceHref(source))).toEqual(source);
	expect(sourceLink("#/a/mara?at=9")).toEqual({ kind: "message", agent: "mara", entry: 9 });
	expect(sourceLink("#/artifact/abc123?v=2")).toEqual({ kind: "artifact", id: "abc123", version: 2 });
});

it("opens a source link at the app's own place, the daemon's ids mapped by the chat list", () => {
	// chat 5 is one of mara's too, but not her main chat (a routine run's, say): the app has no page for it
	const agentOf = mainChatAgent([
		{ chat: 3, agent: "mara", main: true },
		{ chat: 5, agent: "mara" },
	]);
	const open = (href: string) => {
		const place = placeOf(sourceLink(href)!, agentOf);
		return place === undefined ? undefined : hrefOf(place);
	};
	expect(open("chat:3/9")).toBe("#/a/mara?at=9");
	expect(open("chat:3")).toBe("#/a/mara");
	expect(open("chat:8/9")).toBeUndefined();
	expect(open("chat:5/9")).toBeUndefined();
	expect(open("chat:5")).toBeUndefined();
	expect(open("group:4/17")).toBe("#/g/4?at=17");
	expect(open("artifact:abcdef0123456789")).toBe("#/artifact/abcdef0123456789");
	// a link written before ids opens where it always did
	for (const href of ["#/a/mara?at=9", "#/a/atlas", "#/g/4?at=17", "#/artifact/abc123", "#/artifact/abc123?v=2"])
		expect(open(href)).toBe(href);
});
