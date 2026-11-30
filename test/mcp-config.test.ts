import { describe, expect, it } from "vitest";
import {
	connectionWord,
	hostWord,
	type LocalMcpConfig,
	mcpConfig,
	type RemoteMcpConfig,
	serviceOf,
} from "../src/core/mcp-config.ts";

const remote = (input: unknown) => mcpConfig(input) as RemoteMcpConfig;
const local = (input: unknown) => mcpConfig(input) as LocalMcpConfig;

it("normalizes remote MCP config: its scopes as a set, what the owner gave and nothing more", () => {
	const config = remote({
		url: " https://ernesto.example/mcp ",
		service: "Ernesto",
		client: "banda",
		scopes: ["mcp", "mcp"],
	});
	expect(config.scopes).toEqual(["mcp"]);
	expect(config).toMatchObject({ url: "https://ernesto.example/mcp", service: "Ernesto", client: "banda" });
});
for (const url of [
	"http://elsewhere.example/mcp",
	"https://user:password@example.com/mcp",
	"https://example.com/mcp#secret",
	"file:///etc/passwd",
])
	it(`refuses an unsafe endpoint shape: ${new URL(url).protocol}`, () => expect(() => mcpConfig({ url })).toThrow());
for (const extra of [
	{ headers: { Authorization: "Bearer private" } },
	{ command: "sh" },
	{ env: { TOKEN: "private" } },
	{ service: "Ernesto\nauth: none" },
	{ auth: "none", client: "app" },
])
	it("refuses unsupported, credential-bearing or ambiguous configuration", () =>
		expect(() => mcpConfig({ url: "https://example.com/mcp", ...extra })).toThrow());
it("allows local HTTP and leaves an explicit empty OAuth scope selection empty", () => {
	expect(remote({ url: "http://127.0.0.1:1234/mcp", scopes: [] }).scopes).toEqual([]);
});

it("names a server after its host's own word, never a generic part or a number", () => {
	expect(hostWord("https://ernesto.example.com/mcp")).toBe("ernesto");
	expect(hostWord("https://mcp.linear.app/sse")).toBe("linear");
	expect(hostWord("http://127.0.0.1:4100/mcp")).toBe("server");
	expect(serviceOf("https://ernesto.example.com/mcp")).toBe("Ernesto");
	expect(connectionWord("Ernesto test")).toBe("ernesto-test");
	expect(connectionWord("4chan")).toBe("s4chan");
	expect(mcpConfig({ url: "https://ernesto.example.com/mcp" }).service).toBe("Ernesto");
});

describe("a server given by its command", () => {
	const alby = {
		command: "npx",
		args: ["-y", "@getalby/mcp"],
		env: { NWC_CONNECTION_STRING: "nostr+walletconnect://x" },
	};

	it("reads one pasted the way other MCP clients write it, named for its key", () => {
		expect(mcpConfig({ mcpServers: { alby } })).toEqual({ ...alby, shown: [], service: "Alby" });
		expect(mcpConfig({ servers: { "My Wallet": { type: "stdio", ...alby } } })).toEqual({
			...alby,
			shown: [],
			service: "My Wallet",
		});
		expect(mcpConfig({ alby })).toEqual({ ...alby, shown: [], service: "Alby" });
	});

	it("reads one bare entry, named for the package it runs", () => {
		expect(mcpConfig(alby)).toEqual({ ...alby, shown: [], service: "Getalby" });
		expect(local({ command: "uvx", args: ["mcp-server-git", "--repository", "."] })).toMatchObject({
			args: ["mcp-server-git", "--repository", "."],
			env: {},
			service: "Git",
		});
		expect(local({ command: "node", args: ["/opt/servers/weather.js"] }).service).toBe("Weather");
		expect(local({ command: "/usr/local/bin/github-mcp-server", service: "Work GitHub" }).service).toBe("Work GitHub");
	});

	it("reads a pasted remote entry as a server by its address, named for its key", () => {
		expect(mcpConfig({ mcpServers: { linear: { type: "http", url: "https://mcp.linear.app/mcp" } } })).toMatchObject({
			url: "https://mcp.linear.app/mcp",
			service: "Linear",
		});
	});

	for (const [why, input] of [
		["two servers at once", { mcpServers: { alby, other: alby } }],
		["no server", { mcpServers: {} }],
		["an address beside the command", { ...alby, url: "https://example.com/mcp" }],
		["an empty command", { command: " " }],
		["a command of two lines", { command: "npx\nrm" }],
		["a key it does not take", { ...alby, cwd: "/tmp" }],
		["a transport that is not a command's", { ...alby, type: "sse" }],
		["arguments that are not words", { command: "npx", args: "-y @getalby/mcp" }],
		["too many arguments", { command: "npx", args: Array.from({ length: 101 }, () => "a") }],
		["a variable's name a shell would not take", { command: "npx", env: { "NWC-STRING": "x" } }],
		["a variable's name starting with a digit", { command: "npx", env: { "1TOKEN": "x" } }],
		["a value that is not text", { command: "npx", env: { TOKEN: 1 } }],
		[
			"too many variables",
			{ command: "npx", env: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`V${i}`, "x"])) },
		],
		["a value too long", { command: "npx", env: { TOKEN: "x".repeat(16_385) } }],
		["a secret too short to hide", { command: "npx", env: { TOKEN: "1234567" } }],
		["a variable that changes what runs", { command: "npx", env: { NODE_OPTIONS: "--require /tmp/x.js" } }],
		["an argument of two lines", { command: "npx", args: ["-y", "a\nb"] }],
		["a name of two lines", { command: "npx", service: "Alby\nauth: oauth" }],
		["the wrapper beside something else", { mcpServers: { alby }, extra: true }],
	] as const)
		it(`refuses ${why}`, () => expect(() => mcpConfig(input)).toThrow());
});
