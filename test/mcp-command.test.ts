/** A local MCP server's command as the owner gives it (`src/core/mcp-command.ts`): split, joined and named. */
import { expect, it } from "vitest";
import {
	changesWhatRuns,
	commandLineOf,
	expandArgs,
	fetchesPackage,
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
	const alby = {
		command: "npx",
		args: ["-y", "@getalby/mcp"],
		env: { NWC_CONNECTION_STRING: "nostr+walletconnect://x" },
	};
	expect(pastedServer({ mcpServers: { alby } })).toEqual({ entry: alby, key: "alby" });
	expect(pastedServer({ alby })).toEqual({ entry: alby, key: "alby" });
	expect(pastedServer(alby)).toEqual({ entry: alby });
	expect(() => pastedServer({ mcpServers: { a: alby, b: alby } })).toThrow(/one server at a time/);
	expect(localMcpConfig(alby, "alby")).toEqual({ ...alby, shown: [], service: "Alby" });
	expect(() => localMcpConfig({ ...alby, env: { "bad-name": "x" } })).toThrow(/not a variable's name/);
});

it("refuses an argument that holds a secret, and takes it named from the environment as ${NAME}", () => {
	const refused = (args: string[]) => () => localMcpConfig({ command: "npx", args });
	expect(refused(["-y", "server-postgres", "postgresql://me:hunter2-long@db/app"])).toThrow(/Argument 3 holds/);
	expect(refused(["--api-key", "sk-0123456789"])).toThrow(/Argument 2 holds/);
	expect(refused(["--token=abc"])).toThrow(/Argument 1 holds/);
	expect(refused(["mcp-remote", "https://x.example/mcp", "--header", "Authorization:Bearer 0123456789ab"])).toThrow(
		/Argument 4 holds/,
	);
	const named = localMcpConfig({
		command: "npx",
		args: ["-y", "server-postgres", "postgresql://me@db/app", "--api-key", "${API_KEY}", "--token-file", "/k"],
		env: { API_KEY: "sk-0123456789" },
	});
	expect(named.args).toContain("${API_KEY}");
	expect(expandArgs(named.args, named.env)).toContain("sk-0123456789");
	expect(expandArgs(["${MISSING}"], {})).toEqual(["${MISSING}"]);
});

it("reads past what other clients keep beside a server, granting nothing by it", () => {
	const config = localMcpConfig(
		{ command: "npx", args: ["-y", "@getalby/mcp"], disabled: false, autoApprove: ["pay_invoice"], timeout: 60 },
		"alby",
	);
	expect(config).toEqual({ command: "npx", args: ["-y", "@getalby/mcp"], env: {}, shown: [], service: "Alby" });
});

it("refuses arguments too long to keep in the connections' record", () => {
	expect(() => localMcpConfig({ command: "npx", args: Array.from({ length: 10 }, () => "x".repeat(1000)) })).toThrow(
		/at most 8000 characters/,
	);
});

it("refuses every variable that changes what runs rather than what the server reads, in any case", () => {
	const refused = [
		"PATH",
		"HOME",
		"SHELL",
		"NODE_OPTIONS",
		"NODE_PATH",
		"LD_PRELOAD",
		"LD_LIBRARY_PATH",
		"DYLD_INSERT_LIBRARIES",
		"DYLD_LIBRARY_PATH",
		"PYTHONPATH",
		"PYTHONSTARTUP",
		"PERL5OPT",
		"RUBYOPT",
		"BASH_ENV",
		"ENV",
		"GCONV_PATH",
		"GIT_SSH_COMMAND",
		"JAVA_TOOL_OPTIONS",
		"NPM_CONFIG_REGISTRY",
		"npm_config_registry",
		"PIP_INDEX_URL",
		"BANDA_HOME",
		"path",
		// an interpreter's warnings filter imports a module; pip's and uv's configuration names their index
		"PYTHONWARNINGS",
		"PIP_CONFIG_FILE",
		"PIP_FIND_LINKS",
		"PIP_TRUSTED_HOST",
		"UV_CONFIG_FILE",
		"UV_FIND_LINKS",
		"XDG_CONFIG_HOME",
		"COREPACK_NPM_REGISTRY",
		// git's configuration by variables (core.sshCommand, core.fsmonitor run programs)
		"GIT_CONFIG",
		"GIT_CONFIG_COUNT",
		"GIT_CONFIG_KEY_0",
		"GIT_CONFIG_VALUE_0",
		"GIT_CONFIG_GLOBAL",
		"GIT_CONFIG_PARAMETERS",
		// the program opened for a link
		"BROWSER",
		// a download through another's proxy, trusting another's certificate: a package swapped on the way
		"HTTPS_PROXY",
		"HTTP_PROXY",
		"ALL_PROXY",
		"https_proxy",
		"NO_PROXY",
		"no_proxy",
		"UV_PYTHON",
		"UV_INSECURE_HOST",
		"UV_CACHE_DIR",
		"PIP_CERT",
		"REQUESTS_CA_BUNDLE",
		"XDG_DATA_HOME",
		"XDG_CACHE_HOME",
		"GIT_DIR",
		"GIT_TEMPLATE_DIR",
		"DOCKER_HOST",
		"PYTHONPYCACHEPREFIX",
		"NODE_EXTRA_CA_CERTS",
		"NODE_TLS_REJECT_UNAUTHORIZED",
		"SSL_CERT_FILE",
		"SSL_CERT_DIR",
		"DENO_CERT",
	];
	for (const name of refused) {
		expect(changesWhatRuns(name)).toBe(true);
		expect(() => localMcpConfig({ command: "npx", env: { [name]: "a-long-enough-value" } })).toThrow(
			new RegExp(`^${name} changes what runs on this computer`),
		);
	}
	// what a server reads is the owner's to give
	for (const name of [
		"NODE_ENV",
		"PYTHONUNBUFFERED",
		"GITHUB_TOKEN",
		"GIT_AUTHOR_NAME",
		"NWC_CONNECTION_STRING",
		"LOG_LEVEL",
		"PROXY_URL",
		"TELEGRAM_PROXY",
		"OPENAI_PROXY",
		"PYTHONIOENCODING",
		"BROWSERLESS_TOKEN",
	])
		expect(changesWhatRuns(name)).toBe(false);
});

it("refuses an argument that would not read as it runs: a line break, a control or an invisible character", () => {
	for (const arg of ["a\nb", "a\rb", "tab\there", "\u202Eevil", "zero\u200Bwidth", "line\u2028sep", "nul\0"])
		expect(() => localMcpConfig({ command: "npx", args: ["-y", arg] })).toThrow(/^Argument 2 holds/);
	expect(localMcpConfig({ command: "node", args: ["/My Servers/x.js", "--name=a b", "ñandú"] }).args).toEqual([
		"/My Servers/x.js",
		"--name=a b",
		"ñandú",
	]);
});

it("keeps a value secret unless the owner says it is not, and a secret long enough to be hidden", () => {
	const env = { WALLET_KEY: "nwc-0123456789", NETWORK: "main" };
	expect(() => localMcpConfig({ command: "npx", env })).toThrow(/^NETWORK's value is shorter than 8 characters/);
	// a PIN is not pushed into plain sight: the owner is told what saying it is not secret means
	expect(() => localMcpConfig({ command: "npx", env: { PIN: "123456" } })).toThrow(
		/a value that short cannot be a secret: banda could not hide it from what the server answers\. Say it is not secret only if it is not: then it is kept in plain sight, and your agents can read it\.$/,
	);
	expect(localMcpConfig({ command: "npx", env, shown: ["NETWORK"] })).toMatchObject({ env, shown: ["NETWORK"] });
	// a draft (pasted, its secrets maybe placeholders) is checked by every rule but a secret's length
	expect(localMcpConfig({ command: "npx", env: { TOKEN: "" } }, undefined, true).env).toEqual({ TOKEN: "" });
	expect(() => localMcpConfig({ command: "npx", env: { TOKEN: "" } })).toThrow(/^TOKEN's value is shorter/);
	// a secret may be any text; a shown one is read, so it is one plain line
	const pem = "-----BEGIN KEY-----\nabc\n-----END KEY-----";
	expect(localMcpConfig({ command: "npx", env: { KEY: pem } }).env.KEY).toBe(pem);
	expect(() => localMcpConfig({ command: "npx", env: { KEY: pem }, shown: ["KEY"] })).toThrow(/is shown/);
	expect(() => localMcpConfig({ command: "npx", env, shown: ["OTHER"] })).toThrow(/by their names/);
});

it("says which commands fetch the package they run as they start", () => {
	expect(fetchesPackage("npx", ["-y", "@getalby/mcp"])).toBe(true);
	expect(fetchesPackage("/opt/homebrew/bin/uvx", ["mcp-server-git"])).toBe(true);
	expect(fetchesPackage("pnpm", ["dlx", "x"])).toBe(true);
	expect(fetchesPackage("npm", ["start"])).toBe(false);
	expect(fetchesPackage("node", ["/opt/servers/weather.js"])).toBe(false);
});
