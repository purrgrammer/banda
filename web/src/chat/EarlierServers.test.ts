/**
 * Servers not carried over, as the owner reads them in Connections: one row each, its words by what it was (an address
 * to add again or forget; the agent's own server, only to forget), and Add again's form, filled in with its address and
 * name, by address only, and sending nothing until it is confirmed. Rendered on the server, as the specimen is.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EarlierServer } from "../../../src/core/connections.ts";
import { hrefOf, parse } from "../app/where.ts";
import { EarlierServers } from "./EarlierServers.tsx";
import { McpServerForm } from "./McpConnection.tsx";

const CHARTS: EarlierServer = { name: "charts", url: "https://charts.example/mcp", service: "Charts" };
const ALMANAC: EarlierServer = { name: "almanac", service: "Almanac" };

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
			"Not carried over. An earlier version had this server at https://charts.example/mcp. It is off now: add it again to use it, or forget it.",
		);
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
				again: { url: CHARTS.url as string, service: "Charts" },
			}),
		);
		expect(html).toMatch(/<input[^>]*type="url"[^>]*value="https:\/\/charts\.example\/mcp"/);
		expect(html).toMatch(/<input[^>]*value="Charts"/);
		expect(html).toContain('data-mcp-kind="address"');
		// no way to make it a command, and the owner's press is what sends it
		expect(text(html)).not.toContain("Command");
		expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Check server<\/button>/);
		expect(sent).toEqual([]);
	});

	it("are added again from a place of their own, which keeps its name", () => {
		const where = { name: "connections", add: true, again: "charts" } as const;
		expect(hrefOf(where)).toBe("#/connections?add=true&again=charts");
		expect(parse(hrefOf(where))).toEqual(where);
		// only while adding: a link that is not adding names no server
		expect(parse("#/connections?again=charts")).toEqual({ name: "connections" });
	});
});
