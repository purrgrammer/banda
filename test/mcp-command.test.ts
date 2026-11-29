/** A local MCP server's command as the owner gives it (`src/core/mcp-command.ts`): split, joined and named. */
import { expect, it } from "vitest";
import {
	commandLineOf,
	localMcpConfig,
	pastedServer,
	serviceOfCommand,
	splitCommandLine,
} from "../src/core/mcp-command.ts";

it("splits a command line as a shell splits a simple one, and joins it back to the same words", () => {
	expect(splitCommandLine("npx -y @getalby/mcp")).toEqual(["npx", "-y", "@getalby/mcp"]);
	expect(splitCommandLine(`node "/My Servers/x.js" --name='a b' it\\'s ""`)).toEqual([
		"node",
		"/My Servers/x.js",
		"--name=a b",
		"it's",
		"",
	]);
	expect(splitCommandLine(`echo "a \\"quoted\\" \\$HOME"`)).toEqual(["echo", 'a "quoted" $HOME']);
	expect(splitCommandLine("  spaced   out  ")).toEqual(["spaced", "out"]);
	expect(() => splitCommandLine("npx 'open")).toThrow(/single quote/);
	for (const words of [
		["npx", "-y", "@getalby/mcp"],
		["node", "/My Servers/x.js", "it's", "", "$HOME", 'a"b'],
	]) {
		const [command, ...args] = words as [string, ...string[]];
		expect(splitCommandLine(commandLineOf(command, args))).toEqual(words);
	}
	expect(commandLineOf("npx", ["-y", "@getalby/mcp"])).toBe("npx -y @getalby/mcp");
});

it("names a server for the package or script its command runs", () => {
	expect(serviceOfCommand("npx", ["-y", "@getalby/mcp"])).toBe("Getalby");
	expect(serviceOfCommand("pnpm", ["dlx", "@modelcontextprotocol/server-filesystem"])).toBe("Filesystem");
	expect(serviceOfCommand("uvx", ["mcp-server-git"])).toBe("Git");
	expect(serviceOfCommand("node", ["/opt/servers/weather.js"])).toBe("Weather");
	expect(serviceOfCommand("/usr/local/bin/github-mcp-server", [])).toBe("Github");
	expect(serviceOfCommand("npx", ["-y"])).toBe("Npx");
});

it("finds the one server a pasted configuration names, and checks its command", () => {
	const alby = { command: "npx", args: ["-y", "@getalby/mcp"], env: { NWC_CONNECTION_STRING: "x" } };
	expect(pastedServer({ mcpServers: { alby } })).toEqual({ entry: alby, key: "alby" });
	expect(pastedServer({ alby })).toEqual({ entry: alby, key: "alby" });
	expect(pastedServer(alby)).toEqual({ entry: alby });
	expect(() => pastedServer({ mcpServers: { a: alby, b: alby } })).toThrow(/one server at a time/);
	expect(localMcpConfig(alby, "alby")).toEqual({ ...alby, service: "Alby" });
	expect(() => localMcpConfig({ ...alby, env: { "bad-name": "x" } })).toThrow(/not a variable's name/);
});
