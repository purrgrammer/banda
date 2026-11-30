/**
 * A local MCP server as the owner gives it (DESIGN.md "Connections"): a command the daemon runs on this computer, its
 * arguments, and the environment it is given, the stdio shape every MCP client takes (`command`, `args`, `env`). A
 * value of `env` is a secret unless the owner says it is not (`shown`): a secret is kept as credentials are, never in
 * the store, and hidden from whatever the server answers; a shown value is part of the record, as the command is.
 * Pure, so the app's form reads a pasted configuration with the same rules the daemon checks it by.
 */

/** A local server's configuration, checked. */
export type LocalMcpConfig = {
	readonly command: string;
	readonly args: readonly string[];
	readonly env: { readonly [name: string]: string };
	/** The variables whose values are not secret, sorted: every other value of `env` is. */
	readonly shown: readonly string[];
	readonly service: string;
};

/**
 * How long a secret must be: what is hidden from a server's answers, its stderr and every error is found by exact
 * match, and a shorter value ("1234", "true") would hide text that is not it everywhere. One rule for every secret
 * banda keeps: a shorter value is not kept as a secret, and the owner says it is not one.
 */
export const SECRET_MIN = 8;

/**
 * Variables that change what runs rather than what the server reads: the program a name finds, the code an
 * interpreter loads first, the libraries the loader links, the registry a package comes from and the configuration
 * that names one, the program opened for a link, the proxy and the certificates a download trusts. Given to a command,
 * each would run code its command line does not say, so none is taken; banda's own are never the owner's to set.
 */
const RUNS_WHAT = new Set([
	"PATH",
	"HOME",
	"SHELL",
	"ENV",
	"BASH_ENV",
	"ZDOTDIR",
	"IFS",
	"PS4",
	"SHELLOPTS",
	"BASHOPTS",
	"PROMPT_COMMAND",
	"CDPATH",
	"NODE_OPTIONS",
	"NODE_PATH",
	"NODE_REPL_EXTERNAL_MODULE",
	"PYTHONPATH",
	"PYTHONHOME",
	"PYTHONSTARTUP",
	"PYTHONUSERBASE",
	"PYTHONEXECUTABLE",
	"PYTHONWARNINGS",
	"PYTHONPYCACHEPREFIX",
	"PERL5OPT",
	"PERL5LIB",
	"PERLLIB",
	"PERL5DB",
	"RUBYOPT",
	"RUBYLIB",
	"GEM_HOME",
	"GEM_PATH",
	"JAVA_TOOL_OPTIONS",
	"_JAVA_OPTIONS",
	"JDK_JAVA_OPTIONS",
	"GCONV_PATH",
	"GIT_SSH",
	"GIT_SSH_COMMAND",
	"GIT_EXEC_PATH",
	"GIT_ASKPASS",
	"SSH_ASKPASS",
	"EDITOR",
	"VISUAL",
	"PIP_INDEX_URL",
	"PIP_EXTRA_INDEX_URL",
	"PIP_CONFIG_FILE",
	"PIP_FIND_LINKS",
	"PIP_TRUSTED_HOST",
	"PIP_CERT",
	"REQUESTS_CA_BUNDLE",
	"UV_INDEX",
	"UV_INDEX_URL",
	"UV_EXTRA_INDEX_URL",
	"UV_DEFAULT_INDEX",
	"UV_CONFIG_FILE",
	"UV_FIND_LINKS",
	"UV_PYTHON",
	"UV_INSECURE_HOST",
	"UV_CACHE_DIR",
	"BUN_CONFIG_REGISTRY",
	"COREPACK_NPM_REGISTRY",
	"XDG_CONFIG_HOME",
	"XDG_DATA_HOME",
	"XDG_CACHE_HOME",
	"GIT_DIR",
	"GIT_TEMPLATE_DIR",
	"DOCKER_HOST",
	"BROWSER",
	"NODE_EXTRA_CA_CERTS",
	"NODE_TLS_REJECT_UNAUTHORIZED",
	"SSL_CERT_FILE",
	"SSL_CERT_DIR",
	"DENO_CERT",
	// the proxies a download goes through; a server's own (TELEGRAM_PROXY) reaches only its own traffic
	"HTTP_PROXY",
	"HTTPS_PROXY",
	"ALL_PROXY",
	"NO_PROXY",
]);
/**
 * Prefixes of the same: the dynamic loader's (Linux, macOS), npm's and yarn's configuration, git's configuration given
 * by variables (`GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_0`…), banda's own.
 */
const RUNS_WHAT_PREFIX = ["LD_", "DYLD_", "NPM_CONFIG_", "YARN_", "GIT_CONFIG", "BANDA_"];

/** Whether variable `name` changes what runs, and is never given to a command: names are matched in any case. */
export function changesWhatRuns(name: string): boolean {
	const upper = name.toUpperCase();
	return RUNS_WHAT.has(upper) || RUNS_WHAT_PREFIX.some((prefix) => upper.startsWith(prefix));
}

/** How much a local server's configuration may hold. */
export const LOCAL_LIMITS = {
	command: 1000,
	args: 100,
	arg: 4000,
	/** All the arguments together: they are stored in the connections' doc, written at every commit. */
	argsBytes: 8000,
	env: 50,
	name: 128,
	value: 16_384,
} as const;

/** A flag whose next argument is a secret: `--api-key`, `--token`, `-password`. */
const SECRET_FLAG = /^--?[\w-]*(?:api[-_]?key|token|secret|password|passwd)$/i;
/** An argument that holds a secret itself: `--api-key=…`, a URL with a password, an Authorization value. */
const SECRET_ARG = [
	/^--?[\w-]*(?:api[-_]?key|token|secret|password|passwd)=(?!\$\{)./i,
	/^[a-z][a-z0-9+.-]*:\/\/[^/@\s:]*:[^/@\s$]+@/i,
	/\b(?:Bearer|Basic)\s+(?!\$\{)\S{8,}/,
];

/** `${NAME}` in an argument: the value of the server's variable NAME, put in when it starts. */
const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** `args` with each `${NAME}` that names one of `env`'s variables replaced by its value; any other kept as written. */
export function expandArgs(args: readonly string[], env: { readonly [name: string]: string }): string[] {
	return args.map((arg) =>
		arg.replace(REFERENCE, (whole, name: string) => (Object.hasOwn(env, name) ? (env[name] as string) : whole)),
	);
}

/**
 * The first argument that holds a secret, by its number (1 is the first), or undefined. A command's arguments are kept
 * in the store and shown on its connection, so a password, key or token belongs in its environment instead, whose
 * values are kept as credentials; most servers read one, and a database URL's password has its own (`PGPASSWORD`).
 */
export function secretArgument(args: readonly string[]): number | undefined {
	for (const [n, arg] of args.entries()) {
		if (SECRET_ARG.some((pattern) => pattern.test(arg))) return n + 1;
		const next = args[n + 1];
		if (SECRET_FLAG.test(arg) && next !== undefined && !next.startsWith("${")) return n + 2;
	}
	return undefined;
}

/** An environment variable's name, as a shell takes one. */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** What a single line may not hold: control and format characters, line and paragraph separators. */
const NOT_A_LINE = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

const isObject = (value: unknown): value is { readonly [key: string]: unknown } =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The one server a pasted configuration names, and the name it was given there: `{"mcpServers": {"alby": {…}}}` (or
 * VS Code's `servers`), `{"alby": {…}}`, or one bare entry. A configuration of more than one server is refused: each is
 * a connection the owner adds on its own.
 */
export function pastedServer(input: unknown): {
	readonly entry: { readonly [key: string]: unknown };
	readonly key?: string;
} {
	if (!isObject(input)) throw new Error("Give an MCP configuration.");
	const wrapper = Object.hasOwn(input, "mcpServers") ? "mcpServers" : Object.hasOwn(input, "servers") ? "servers" : "";
	if (wrapper !== "") {
		if (Object.keys(input).length !== 1) throw new Error(`Paste the "${wrapper}" object alone.`);
		return oneOf(input[wrapper]);
	}
	if (Object.hasOwn(input, "command") || Object.hasOwn(input, "url")) return { entry: input };
	const keys = Object.keys(input);
	if (keys.length === 1 && isObject(input[keys[0] as string])) {
		const inner = input[keys[0] as string] as { readonly [key: string]: unknown };
		if (Object.hasOwn(inner, "command") || Object.hasOwn(inner, "url")) return oneOf(input);
	}
	return { entry: input };
}

function oneOf(servers: unknown): { readonly entry: { readonly [key: string]: unknown }; readonly key: string } {
	if (!isObject(servers)) throw new Error("The configuration names no server.");
	const keys = Object.keys(servers);
	if (keys.length !== 1)
		throw new Error(
			keys.length === 0
				? "The configuration names no server."
				: `Paste one server at a time: this configuration names ${keys.length} (${keys.slice(0, 5).join(", ")}).`,
		);
	const key = keys[0] as string;
	const entry = servers[key];
	if (!isObject(entry)) throw new Error(`"${key}" is not a server's configuration.`);
	return { entry, key };
}

/** The keys a local server's entry may have: `type: "stdio"` is said by some clients, and means this. */
const LOCAL_KEYS = new Set(["command", "args", "env", "shown", "service", "type"]);
/**
 * Keys other clients keep beside a server (Cline's and Roo's `disabled` and `autoApprove`, a `timeout`), read past:
 * nothing a pasted configuration says switches a server on for an agent or lets a tool run without asking. A `cwd` is
 * refused, since it would change where the server runs.
 */
const IGNORED_KEYS = new Set(["disabled", "autoApprove", "alwaysAllow", "timeout", "description"]);

/**
 * A local server's entry, checked: what the daemon runs and the environment it gives it. `key` names it by default. A
 * `draft` is one pasted into the form, whose secrets the owner may still be typing: every rule but a secret's length.
 */
export function localMcpConfig(
	entry: { readonly [key: string]: unknown },
	key?: string,
	draft = false,
): LocalMcpConfig {
	if (Object.hasOwn(entry, "url")) throw new Error("Give a server's address or its command, not both.");
	const extra = Object.keys(entry).filter((each) => !LOCAL_KEYS.has(each) && !IGNORED_KEYS.has(each));
	if (extra.length > 0)
		throw new Error(
			`A server's command takes command, args and env; ${extra.map((each) => `"${each}"`).join(", ")} is not one.`,
		);
	if (entry.type !== undefined && entry.type !== "stdio")
		throw new Error(`"type": ${JSON.stringify(entry.type)} is not a command's: drop it, or give the server's address.`);
	const command = typeof entry.command === "string" ? entry.command.trim() : "";
	if (command === "" || command.length > LOCAL_LIMITS.command || NOT_A_LINE.test(command))
		throw new Error("Give the command to run: one line, such as npx.");
	const given = entry.args ?? [];
	if (
		!Array.isArray(given) ||
		given.length > LOCAL_LIMITS.args ||
		!given.every((arg) => typeof arg === "string" && arg.length <= LOCAL_LIMITS.arg)
	)
		throw new Error(`Give the arguments as a list of at most ${LOCAL_LIMITS.args} words.`);
	const args = given as string[];
	// what the owner reads before it runs is what runs: no argument may hide, move or break the text around it
	const unreadable = args.findIndex((arg) => NOT_A_LINE.test(arg));
	if (unreadable !== -1)
		throw new Error(
			`Argument ${unreadable + 1} holds a line break, a control or an invisible character: give each argument as plain text on one line.`,
		);
	if (new TextEncoder().encode(args.join("\0")).length > LOCAL_LIMITS.argsBytes)
		throw new Error(`Give arguments of at most ${LOCAL_LIMITS.argsBytes} characters in all.`);
	const secret = secretArgument(args);
	if (secret !== undefined)
		throw new Error(
			`Argument ${secret} holds a password, key or token. Put it in an environment variable and write \${ITS_NAME} in its place: banda keeps variables as credentials and never shows them.`,
		);
	const env = entry.env ?? {};
	if (!isObject(env)) throw new Error("Give the environment as names, each with its value.");
	const names = Object.keys(env);
	if (names.length > LOCAL_LIMITS.env) throw new Error(`Give at most ${LOCAL_LIMITS.env} environment variables.`);
	const shownGiven = entry.shown ?? [];
	if (!Array.isArray(shownGiven) || !shownGiven.every((each) => typeof each === "string" && Object.hasOwn(env, each)))
		throw new Error("Say which variables are not secret by their names, each one of the environment's.");
	const shown = new Set(shownGiven as string[]);
	for (const name of names) {
		if (name.length > LOCAL_LIMITS.name || !ENV_NAME.test(name))
			throw new Error(
				`"${name.slice(0, 40)}" is not a variable's name: letters, digits and underscores, not starting with a digit.`,
			);
		if (changesWhatRuns(name))
			throw new Error(
				`${name} changes what runs on this computer, not what the server reads, so banda does not give it to a command. Give only the server's own variables.`,
			);
		const value = env[name];
		if (typeof value !== "string" || value.length > LOCAL_LIMITS.value || value.includes("\0"))
			throw new Error(`Give ${name} a value of text.`);
		if (shown.has(name) && NOT_A_LINE.test(value))
			throw new Error(`${name}'s value is shown, so it is plain text on one line: say it is secret, or give it so.`);
		if (!draft && !shown.has(name) && value.length < SECRET_MIN)
			throw new Error(
				`${name}'s value is shorter than ${SECRET_MIN} characters, and a value that short cannot be a secret: banda could not hide it from what the server answers. Say it is not secret only if it is not: then it is kept in plain sight, and your agents can read it.`,
			);
	}
	const named = entry.service === undefined || entry.service === "" ? undefined : entry.service;
	if (
		named !== undefined &&
		(typeof named !== "string" || !named.trim() || named.length > 80 || NOT_A_LINE.test(named))
	)
		throw new Error("Give the connection a short, single-line name.");
	const service =
		(named as string | undefined)?.trim() ?? (key === undefined ? serviceOfCommand(command, args) : serviceOfKey(key));
	return {
		command,
		args: [...args],
		env: { ...(env as { [name: string]: string }) },
		shown: [...shown].sort(),
		service,
	};
}

/** A pasted server's own name as the owner reads it: "alby" is "Alby"; one they cased is theirs. */
export function serviceOfKey(key: string): string {
	const line = key.replace(NOT_A_LINE, "").trim().slice(0, 80);
	if (line === "") return "Server";
	return line === line.toLowerCase() ? line.charAt(0).toUpperCase() + line.slice(1) : line;
}

/** Commands that run a package by its name: the package names the server. */
const RUNNERS = new Set(["npx", "bunx", "pnpx", "uvx", "pipx"]);
/** Package managers whose first argument says they run a package. */
const MANAGERS: { readonly [manager: string]: ReadonlySet<string> } = {
	npm: new Set(["exec", "x"]),
	pnpm: new Set(["dlx", "exec"]),
	yarn: new Set(["dlx"]),
	bun: new Set(["x"]),
	pipx: new Set(["run"]),
	uv: new Set(["run", "tool"]),
};
/** Whether a command runs a package by its name, fetched as it starts: what runs is whatever the package is then. */
export function fetchesPackage(command: string, args: readonly string[]): boolean {
	const tool = baseName(command).replace(/\.(exe|cmd|bat)$/i, "");
	return RUNNERS.has(tool) || (args[0] !== undefined && MANAGERS[tool]?.has(args[0]) === true);
}

/** Interpreters: the script they run names the server. */
const INTERPRETERS = new Set(["node", "python", "python3", "deno", "bun", "ruby", "php"]);
/** Parts of a package's name that say it is a server, not whose. */
const GENERIC = new Set(["mcp", "server", "mcp-server", "cli", "stdio"]);

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The word a command names its server by: the package it runs, the script, else the command itself ("Getalby"). */
export function serviceOfCommand(command: string, args: readonly string[]): string {
	const tool = baseName(command).replace(/\.(exe|cmd|bat)$/i, "");
	let rest = [...args];
	const manager = MANAGERS[tool];
	if (manager !== undefined && rest[0] !== undefined && manager.has(rest[0])) rest = rest.slice(1);
	else if (!RUNNERS.has(tool) && !INTERPRETERS.has(tool)) return capitalised(wordOf(tool));
	// "uv tool run", "pipx run": the further verb
	if (rest[0] === "run") rest = rest.slice(1);
	const subject = rest.find((arg) => !arg.startsWith("-"));
	if (subject === undefined) return capitalised(wordOf(tool));
	return capitalised(
		INTERPRETERS.has(tool) ? wordOf(baseName(subject).replace(/\.[a-z]+$/i, "")) : packageWord(subject),
	);
}

/** "@getalby/mcp@1.2" is getalby's: its name, else its scope when the name says only that it is a server. */
function packageWord(spec: string): string {
	const scoped = /^@([^/]+)\/([^@]+)/.exec(spec);
	const [scope, name] =
		scoped === null
			? [undefined, spec.replace(/(.)@.*$/, "$1").replace(/[=<>].*$/, "")]
			: [scoped[1], scoped[2] as string];
	const word = wordOf(baseName(name ?? ""));
	return word === "" ? wordOf(scope ?? "") || "server" : word;
}

/** A name without the parts that only say it is an MCP server: "mcp-server-github" is "github". */
function wordOf(name: string): string {
	const trimmed = name
		.toLowerCase()
		.replace(/^(mcp-server-|server-|mcp-)/, "")
		.replace(/(-mcp-server|-mcp|-server)$/, "");
	return GENERIC.has(trimmed) ? "" : trimmed;
}

const capitalised = (word: string) => (word === "" ? "Server" : word.charAt(0).toUpperCase() + word.slice(1));

/**
 * The words of a command line, split as a shell splits a simple one: spaces between words, '…' taken as it is, "…"
 * with \" \\ \$ and \` escaped, a backslash outside quotes taking the next character. No expansion of any kind.
 */
export function splitCommandLine(line: string): string[] {
	const words: string[] = [];
	let word = "";
	let started = false;
	let quote: "'" | '"' | undefined;
	for (let i = 0; i < line.length; i++) {
		const char = line[i] as string;
		if (quote === "'") {
			if (char === "'") quote = undefined;
			else word += char;
			continue;
		}
		if (quote === '"') {
			if (char === '"') quote = undefined;
			else if (char === "\\" && i + 1 < line.length && '"\\$`'.includes(line[i + 1] as string)) word += line[++i];
			else word += char;
			continue;
		}
		if (/\s/.test(char)) {
			if (started) words.push(word);
			word = "";
			started = false;
			continue;
		}
		started = true;
		if (char === "'" || char === '"') quote = char;
		else if (char === "\\" && i + 1 < line.length) word += line[++i];
		else word += char;
	}
	if (quote !== undefined) throw new Error(`A ${quote === "'" ? "single" : "double"} quote is not closed.`);
	if (started) words.push(word);
	return words;
}

/** A command and its arguments as one line a shell, and `splitCommandLine`, reads back as them. */
export function commandLineOf(command: string, args: readonly string[]): string {
	return [command, ...args].map(quoted).join(" ");
}

const quoted = (word: string) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);
