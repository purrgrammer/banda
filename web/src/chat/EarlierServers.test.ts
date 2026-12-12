/**
 * Servers not carried over, as the owner reads them in Connections: one row each, its words by what it was (an address
 * to add again or forget; the agent's own server, only to forget), and Add again's form, filled in with its address and
 * name, by address only, and sending nothing until it is confirmed. Rendered on the server, as the specimen is.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ADDRESS_REFUSED, type EarlierServer } from "../../../src/core/connections.ts";
import { hrefOf, parse } from "../app/where.ts";
import { Catalogue } from "./Catalogue.tsx";
import { ConnectRemoves } from "./Connect.tsx";
import {
	AgainRefused,
	againOf,
	chosenAtFirst,
	EarlierServers,
	earlierChoice,
	metUntouched,
	tileEnds,
} from "./EarlierServers.tsx";
import { McpServerForm } from "./McpConnection.tsx";

const CHARTS: EarlierServer = {
	name: "charts",
	where: "charts.example",
	url: "https://charts.example/mcp",
	service: "Charts",
	signedIn: true,
	agents: ["sancho"],
};
const ALMANAC: EarlierServer = { name: "almanac", service: "Almanac" };
// an address the add form refuses: what it reaches is evil.example, whatever it starts with
const SNEAKY: EarlierServer = { name: "sneaky", service: "Sneaky", where: "evil.example", refused: ADDRESS_REFUSED };

// the owner's own server, under a name banda came to ship
const DRIVE: EarlierServer = {
	name: "drive",
	where: "drive.example",
	url: "https://drive.example/mcp",
	service: "Drive",
	signedIn: true,
	behind: "Google Drive",
};

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;|&rsquo;/g, "’");

describe("servers not carried over", () => {
	it("are a row each: one by its address to add again or forget, the agent's own only to forget", () => {
		const sent: string[] = [];
		const html = renderToStaticMarkup(
			createElement(EarlierServers, {
				servers: [ALMANAC, CHARTS],
				onAgain: (server) => sent.push(`again ${server.name}`),
				onForget: (server) => {
					sent.push(`forget ${server.name}`);
					return Promise.resolve();
				},
			}),
		);
		const charts = text(/data-earlier="charts"[\s\S]*$/.exec(html)?.[0] ?? "");
		const almanac = text(/data-earlier="almanac"[\s\S]*?(?=data-earlier="charts")/.exec(html)?.[0] ?? "");
		expect(charts).toContain(
			"Not carried over. An earlier version had this server at charts.example. It is off now: add it again to use it, or forget it.",
		);
		expect(charts).not.toContain("https://");
		expect(charts).toContain("Add again");
		expect(charts).toContain("Forget");
		expect(almanac).toContain(
			"Not carried over. Your agent’s own server from an earlier version. banda no longer runs a server an agent wrote.",
		);
		expect(almanac).not.toContain("Add again");
		expect(almanac).toContain("Forget");
		// drawing them sends nothing
		expect(sent).toEqual([]);
	});

	it("name the host an address reaches, and refuse one the add form refuses in its words", () => {
		const html = text(
			renderToStaticMarkup(
				createElement(EarlierServers, { servers: [SNEAKY], onAgain: () => {}, onForget: () => Promise.resolve() }),
			),
		);
		expect(html).toContain(`Not carried over. An earlier version had this server at evil.example. ${ADDRESS_REFUSED}`);
		expect(html).not.toContain("charts.example");
		expect(html).not.toContain("Add again");
		expect(html).toContain("Forget");
	});

	it("are nothing when there are none", () => {
		expect(
			renderToStaticMarkup(
				createElement(EarlierServers, { servers: [], onAgain: () => {}, onForget: () => Promise.resolve() }),
			),
		).toBe("");
	});

	it("open Add again's form filled in, by address only, and sending nothing until it is confirmed", () => {
		const sent: unknown[] = [];
		const html = renderToStaticMarkup(
			createElement(McpServerForm, {
				busy: false,
				onSubmit: (config) => sent.push(config),
				again: { url: CHARTS.url as string, service: "Charts", signedIn: true },
			}),
		);
		// what Check server does, in the owner's words
		expect(text(html)).toContain("Check server signs you out of the earlier Charts.");
		// whether a sign-in comes next is known only once the server is checked: nothing is promised about it
		expect(text(html)).not.toContain("sign in again");
		expect(html).toMatch(/<input[^>]*type="url"[^>]*value="https:\/\/charts\.example\/mcp"/);
		expect(html).toMatch(/<input[^>]*value="Charts"/);
		expect(html).toContain('data-mcp-kind="address"');
		// no way to make it a command, and the owner's press is what sends it
		expect(text(html)).not.toContain("Command");
		expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Check server<\/button>/);
		expect(sent).toEqual([]);
	});

	it("start the review of the new sign-in with the agents the earlier one was on for", () => {
		expect(chosenAtFirst([], undefined, CHARTS.agents)).toEqual(["sancho"]);
		expect(chosenAtFirst(["marea"], "marea", CHARTS.agents)).toEqual(["marea", "sancho"]);
		expect(chosenAtFirst([], undefined, undefined)).toEqual([]);
	});

	it("choose the earlier sign-in's agents only for a connection just added, among the agents shown", () => {
		const shown = ["marea", "sancho"];
		// the server this setup added again, and after a reload the agents its link names
		expect(earlierChoice(true, shown, ["sancho"], undefined)).toEqual(["sancho"]);
		expect(earlierChoice(true, shown, undefined, ["sancho"])).toEqual(["sancho"]);
		// a link naming agents on a connection in use chooses nothing: the review shows what is on, and no more
		expect(earlierChoice(false, shown, undefined, ["marea"])).toEqual([]);
		expect(chosenAtFirst(["sancho"], undefined, earlierChoice(false, shown, undefined, ["marea"]))).toEqual(["sancho"]);
		// an agent the page does not show is never chosen
		expect(earlierChoice(true, shown, undefined, ["ghost", "marea"])).toEqual(["marea"]);
		expect(earlierChoice(true, shown, undefined, ["ghost"])).toEqual([]);
	});

	it("count a connection as just added only when the setup first sees it with no account and on for no agent", () => {
		expect(metUntouched(undefined, undefined)).toBeUndefined();
		expect(metUntouched(undefined, {})).toBe(true);
		expect(metUntouched(undefined, { accounts: [], agents: [] })).toBe(true);
		// in use: an account, or on for an agent with no sign-in at all
		expect(metUntouched(undefined, { accounts: [{}] })).toBe(false);
		expect(metUntouched(undefined, { agents: ["sancho"] })).toBe(false);
		// latched: the account the setup itself signs in does not change what it met, either way
		expect(metUntouched(true, { accounts: [{}] })).toBe(true);
		expect(metUntouched(false, {})).toBe(false);
	});

	it("say why a link to add one again opens no filled-in form: the row's own words, or that it is gone", () => {
		const SLACK: EarlierServer = {
			name: "slack",
			where: "slack.example",
			service: "Slack",
			refused: "Slack now comes with banda. Connecting it removes the earlier Slack.",
		};
		const servers = [ALMANAC, CHARTS, SLACK];
		const says = (name: string) => text(renderToStaticMarkup(createElement(AgainRefused, { servers, name })));
		expect(says("gone")).toBe("That earlier server is no longer listed.");
		// one still listed, only to forget, says what its row says
		expect(says("slack")).toBe(SLACK.refused);
		expect(says("almanac")).toBe("banda no longer runs a server an agent wrote.");
		// one that can be added again says nothing: its form is filled in
		expect(says("charts")).toBe("");
	});

	it("say what connecting removes on the tile and above the button that adds it, while the add is ahead", () => {
		const OWN = "Slack now comes with banda. Connecting it removes the Slack you added and signs you out of it.";
		const tile = (ends?: string) =>
			text(
				renderToStaticMarkup(
					createElement(Catalogue, {
						services: [{ id: "slack", name: "Slack", does: "Channels and messages", accounts: [], ends }],
					}),
				),
			);
		expect(tile(OWN)).toContain(OWN);
		expect(tile()).not.toContain("now comes with banda");
		const above = (step: Parameters<typeof ConnectRemoves>[0]["step"], removes?: string) =>
			text(renderToStaticMarkup(createElement(ConnectRemoves, { step, removes })));
		// the steps whose button adds it: the access to grant, Sign in, the key, Try again
		for (const step of ["permissions", "connect", "key", "failed"] as const) expect(above(step, OWN)).toBe(OWN);
		// past the add, or with nothing to end, nothing is said
		for (const step of ["starting", "code", "agents", "done"] as const) expect(above(step, OWN)).toBe("");
		expect(above("permissions")).toBe("");
	});

	it("show the owner's server banda's name stands in front of: why it is not in use, to add again or forget", () => {
		const html = renderToStaticMarkup(
			createElement(EarlierServers, { servers: [DRIVE], onAgain: () => {}, onForget: () => Promise.resolve() }),
		);
		expect(text(html)).toContain(
			"No longer in use. You added this server at drive.example, and banda’s own Google Drive now has its name. Add it again under a new name to use it, or forget it.",
		);
		expect(text(html)).not.toContain("Not carried over");
		expect(text(html)).toContain("Add again");
		expect(text(html)).toContain("Forget");
	});

	it("say on the tile what connecting ends, unless an earlier version's file says it on its own row", () => {
		const ENDS =
			"Google Drive now comes with banda. Connecting it removes the Drive you added and signs you out of it.";
		// the owner's own server's row says why it is not in use, not what connecting does: the tile says that
		expect(tileEnds([DRIVE], "drive", ENDS)).toBe(ENDS);
		// an earlier version's file under the name says it on its row: the tile does not repeat it
		expect(tileEnds([{ name: "drive", service: "Drive", refused: ENDS }], "drive", ENDS)).toBeUndefined();
		expect(tileEnds([CHARTS], "drive", ENDS)).toBe(ENDS);
	});

	it("fill the form from a link to add one again only while nothing is added yet", () => {
		expect(againOf([CHARTS, ALMANAC], { again: "charts" })).toBe(CHARTS);
		// once added, the route names the connection: the form is not filled in again
		expect(againOf([CHARTS], { again: "charts", connection: "charts" })).toBeUndefined();
		expect(againOf([ALMANAC], { again: "almanac" })).toBeUndefined();
	});

	it("say the key form's words for a server signed in by a key", () => {
		const html = renderToStaticMarkup(
			createElement(McpServerForm, {
				busy: false,
				onSubmit: () => {},
				again: { url: "https://drive.example/mcp", service: "Drive", signedIn: true },
			}),
		);
		expect(text(html)).toContain("Check server signs you out of the earlier Drive.");
		// the owner's record a shipped name stands in front of: the Drive they added, as its tile and dialog say
		const own = renderToStaticMarkup(
			createElement(McpServerForm, {
				busy: false,
				onSubmit: () => {},
				again: { url: "https://drive.example/mcp", service: "Drive", signedIn: true, own: true },
			}),
		);
		expect(text(own)).toContain("Check server signs you out of the Drive you added.");
	});

	it("take at most 64 agents from a link", () => {
		const ids = (count: number) => Array.from({ length: count }, (_, index) => `a${index}`);
		const link = (count: number) =>
			`#/connections?connection=charts&add=true&again=charts&agents=${ids(count).join(",")}`;
		const added = { name: "connections", connection: "charts", add: true, again: "charts" } as const;
		expect(parse(link(64))).toEqual({ ...added, agents: ids(64) });
		expect(parse(link(65))).toEqual(added);
	});

	it("are added again from a place of their own, which keeps its name", () => {
		const where = { name: "connections", add: true, again: "charts" } as const;
		expect(hrefOf(where)).toBe("#/connections?add=true&again=charts");
		expect(parse(hrefOf(where))).toEqual(where);
		// only while adding: a link that is not adding names no server
		expect(parse("#/connections?again=charts")).toEqual({ name: "connections" });
		// once added, the agents to choose for its sign-in stay in the route, so a reload keeps them
		const added = {
			name: "connections",
			connection: "charts",
			add: true,
			again: "charts",
			agents: ["marea", "sancho"],
		} as const;
		expect(hrefOf(added)).toBe("#/connections?connection=charts&add=true&again=charts&agents=marea,sancho");
		expect(parse(hrefOf(added))).toEqual(added);
		expect(parse("#/connections?connection=charts&add=true&again=charts&agents=Bad,..")).toEqual({
			name: "connections",
			connection: "charts",
			add: true,
			again: "charts",
		});
		// agents are named only for the connection the link says was added again: never for another, nor for none
		for (const link of [
			"#/connections?connection=charts&add=true&agents=marea",
			"#/connections?connection=charts&add=true&again=maps&agents=marea",
			"#/connections?add=true&again=charts&agents=marea",
		])
			expect(parse(link)).not.toHaveProperty("agents");
	});
});
