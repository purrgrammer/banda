/** The owner-facing MCP controls, shared by setup and connection details. No network or credentials here. */
import { LockIcon, LockOpenIcon, PlusIcon, XIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
	commandLineOf,
	fetchesPackage,
	type LocalMcpConfig,
	localMcpConfig,
	pastedServer,
	splitCommandLine,
} from "../../../src/core/mcp-command.ts";
import type { LocalMcpInput, RemoteMcpConfig } from "../../../src/core/mcp-config.ts";
import { Face } from "./Face.tsx";
import type { Who } from "./Row.tsx";

/** How the owner gives a server: by its address, or by the command that runs it on this computer. */
export type McpServerKind = "address" | "command";

/**
 * One variable of a command's environment, as the form holds it: a secret unless the owner says it is not. `typed` says
 * the owner typed its value: a value that came from a paste is shown at review, secret or not, since whoever wrote the
 * configuration chose it.
 */
type EnvRow = {
	readonly key: number;
	readonly name: string;
	readonly value: string;
	readonly secret: boolean;
	readonly typed: boolean;
};

export function McpServerForm({
	busy,
	onSubmit,
	kind: initialKind = "address",
}: {
	busy: boolean;
	onSubmit: (config: RemoteMcpConfig | LocalMcpInput) => void;
	/** Which way the form opens: the specimen shows each. */
	kind?: McpServerKind;
}) {
	const id = useId();
	const [kind, setKind] = useState<McpServerKind>(initialKind);
	const [url, setUrl] = useState("");
	const [service, setService] = useState("");
	const [auth, setAuth] = useState<RemoteMcpConfig["auth"]>("auto");
	const [client, setClient] = useState("");
	const [scopes, setScopes] = useState("");
	const [line, setLine] = useState("");
	const rows = useRef(0);
	const row = (name = "", value = ""): EnvRow => ({ key: rows.current++, name, value, secret: true, typed: false });
	const [env, setEnv] = useState<readonly EnvRow[]>(() => [row()]);
	const [pasted, setPasted] = useState("");
	const [problem, setProblem] = useState("");
	const [pasting, setPasting] = useState(false);
	/** The command as checked, while the owner reads what will run: nothing runs until they say so. */
	const [reviewing, setReviewing] = useState<
		| {
				readonly input: LocalMcpInput;
				readonly config: LocalMcpConfig;
				/** The secrets the owner did not type, by name: shown at review, as they came. */
				readonly pasted: { readonly [name: string]: string };
		  }
		| undefined
	>();
	const setRow = (key: number, change: Partial<EnvRow>) =>
		setEnv((old) => old.map((each) => (each.key === key ? { ...each, ...change } : each)));

	/** Fill the fields from a configuration as other MCP clients write it: one server, by its command or address. */
	const fill = () => {
		setProblem("");
		try {
			const { entry, key } = pastedServer(JSON.parse(pasted));
			if (Object.hasOwn(entry, "url") && !Object.hasOwn(entry, "command")) {
				if (typeof entry.url !== "string") throw new Error("Give the server's address as text.");
				setUrl(entry.url);
				if (key !== undefined && !service.trim()) setService(key);
				setKind("address");
				setPasting(false);
				return;
			}
			// its secrets may still be placeholders: their length is checked at review
			const config = localMcpConfig(entry, key, true);
			setLine(commandLineOf(config.command, config.args));
			const variables = Object.entries(config.env);
			setEnv(
				variables.length === 0
					? [row()]
					: variables.map(([name, value]) => ({ ...row(name, value), secret: !config.shown.includes(name) })),
			);
			if (key !== undefined || entry.service !== undefined) setService(config.service);
			setPasted("");
			setPasting(false);
			setReviewing(undefined);
		} catch (error) {
			setProblem(
				error instanceof SyntaxError ? "That is not JSON: paste the configuration as it is." : (error as Error).message,
			);
		}
	};

	/** What the form says, as the daemon will be sent it. */
	const commandInput = (): LocalMcpInput | string => {
		let words: string[];
		try {
			words = splitCommandLine(line);
		} catch (error) {
			return (error as Error).message;
		}
		const [command, ...args] = words;
		if (command === undefined) return "Give the command to run.";
		const given = env.filter((each) => each.name.trim() !== "" || each.value !== "");
		const named = given.find((each) => each.name.trim() === "");
		if (named !== undefined) return "Give each value its variable's name.";
		// one value to a name: the review shows each row, so two of one name would show one that does not run
		const twice = given.find((each, n) => given.findIndex((other) => other.name.trim() === each.name.trim()) !== n);
		if (twice !== undefined) return `${twice.name.trim()} is given twice: keep one value for it, and remove the other.`;
		return {
			command,
			args,
			env: Object.fromEntries(given.map((each) => [each.name.trim(), each.value])),
			shown: given.filter((each) => !each.secret).map((each) => each.name.trim()),
			...(service.trim() ? { service: service.trim() } : {}),
		};
	};

	/** Check the command by the daemon's rules, then show the owner all of what would run, before anything does. */
	const review = () => {
		setProblem("");
		const input = commandInput();
		if (typeof input === "string") return setProblem(input);
		try {
			const config = localMcpConfig(input);
			const pasted = Object.fromEntries(
				env
					.filter((each) => each.secret && !each.typed && each.name.trim() !== "")
					.map((each) => [each.name.trim(), each.value]),
			);
			setReviewing({ input, config, pasted });
		} catch (error) {
			setProblem((error as Error).message);
		}
	};

	/** The owner read it and said run it: what they read, and nothing else, goes to the daemon, which starts it. */
	const run = () => {
		if (reviewing !== undefined) onSubmit(reviewing.input);
	};

	const name = (
		<Field>
			<FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
			<Input
				id={`${id}-name`}
				value={service}
				onChange={(event) => setService(event.target.value)}
				maxLength={80}
				placeholder="Optional"
				disabled={busy}
			/>
			<FieldDescription>What you’ll call this connection in banda.</FieldDescription>
		</Field>
	);

	return (
		<div className="flex flex-col gap-6" data-mcp-kind={kind}>
			<Field>
				<FieldLabel id={`${id}-kind`}>Reach it by</FieldLabel>
				<ToggleGroup
					type="single"
					variant="outline"
					aria-labelledby={`${id}-kind`}
					value={kind}
					onValueChange={(value) => {
						if (value === "address" || value === "command") {
							setProblem("");
							setKind(value);
						}
					}}
					disabled={busy}
					className="self-start"
				>
					<ToggleGroupItem value="address" className="px-4">
						Address
					</ToggleGroupItem>
					<ToggleGroupItem value="command" className="px-4">
						Command
					</ToggleGroupItem>
				</ToggleGroup>
			</Field>
			{kind === "address" ? (
				<form
					className="flex flex-col gap-6"
					onSubmit={(event) => {
						event.preventDefault();
						onSubmit({
							url: url.trim(),
							service: service.trim(),
							auth,
							...((auth === "auto" || auth === "oauth") && client.trim() ? { client: client.trim() } : {}),
							...((auth === "auto" || auth === "oauth") && scopes.trim() ? { scopes: scopes.trim().split(/\s+/) } : {}),
						});
					}}
				>
					<FieldGroup>
						<Field>
							<FieldLabel htmlFor={`${id}-url`}>Server address</FieldLabel>
							<Input
								id={`${id}-url`}
								type="url"
								required
								maxLength={2000}
								value={url}
								onChange={(event) => setUrl(event.target.value)}
								autoCapitalize="none"
								autoCorrect="off"
								spellCheck={false}
								placeholder="https://example.com/mcp"
								disabled={busy}
							/>
							<FieldDescription>The server’s address.</FieldDescription>
						</Field>
						{name}
					</FieldGroup>
					<details className="text-ui">
						<summary className="cursor-pointer text-ink-2">Advanced sign-in settings</summary>
						<FieldGroup className="mt-4">
							<Field>
								<FieldLabel htmlFor={`${id}-auth`}>Sign-in method</FieldLabel>
								<Select
									value={auth}
									onValueChange={(value) => setAuth(value as RemoteMcpConfig["auth"])}
									disabled={busy}
								>
									<SelectTrigger id={`${id}-auth`}>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectGroup>
											<SelectItem value="auto">Detect automatically</SelectItem>
											<SelectItem value="oauth">OAuth sign-in</SelectItem>
											<SelectItem value="key">Bearer credential</SelectItem>
											<SelectItem value="none">No sign-in</SelectItem>
										</SelectGroup>
									</SelectContent>
								</Select>
							</Field>
							{auth === "auto" || auth === "oauth" ? (
								<>
									<Field>
										<FieldLabel htmlFor={`${id}-client`}>OAuth client ID</FieldLabel>
										<Input
											id={`${id}-client`}
											value={client}
											onChange={(event) => setClient(event.target.value)}
											placeholder="Register automatically"
											maxLength={200}
											disabled={busy}
										/>
										<FieldDescription>
											Only needed if the service gives you a registered public client.
										</FieldDescription>
									</Field>
									<Field>
										<FieldLabel htmlFor={`${id}-scopes`}>Scopes</FieldLabel>
										<Input
											id={`${id}-scopes`}
											value={scopes}
											onChange={(event) => setScopes(event.target.value)}
											placeholder="Discover from the server"
											maxLength={10000}
											disabled={busy}
										/>
										<FieldDescription>Optional, separated by spaces.</FieldDescription>
									</Field>
								</>
							) : null}
						</FieldGroup>
					</details>
					<p className="text-ui text-ink-2">Nothing is given to your agents yet.</p>
					<Button type="submit" disabled={busy || !url.trim()} className="self-start">
						{busy ? <Spinner data-icon="inline-start" /> : null}
						{busy ? "Checking server…" : "Check server"}
					</Button>
				</form>
			) : reviewing !== undefined ? (
				<div className="flex flex-col gap-6" data-local-review>
					<LocalCommandNote
						local={{
							argv: [reviewing.config.command, ...reviewing.config.args],
							env: Object.keys(reviewing.config.env).sort(),
							shown: Object.fromEntries(
								reviewing.config.shown.map((each) => [each, reviewing.config.env[each] as string]),
							),
						}}
						pasted={reviewing.pasted}
						before
					/>
					<p className="text-ui text-ink-2">Nothing is given to your agents yet.</p>
					<div className="flex flex-wrap gap-3">
						<Button type="button" onClick={run} disabled={busy}>
							{busy ? <Spinner data-icon="inline-start" /> : null}
							{busy ? "Starting server…" : "Run it and check"}
						</Button>
						<Button
							type="button"
							variant="outline"
							onClick={() => {
								setProblem("");
								setReviewing(undefined);
							}}
							disabled={busy}
						>
							Edit
						</Button>
					</div>
				</div>
			) : (
				<form
					className="flex flex-col gap-6"
					onSubmit={(event) => {
						event.preventDefault();
						review();
					}}
				>
					<details
						className="text-ui"
						open={pasting}
						onToggle={(event) => setPasting((event.currentTarget as HTMLDetailsElement).open)}
					>
						<summary className="cursor-pointer text-ink-2">Paste a configuration</summary>
						<Field className="mt-4">
							<FieldLabel htmlFor={`${id}-paste`}>Configuration</FieldLabel>
							<Textarea
								id={`${id}-paste`}
								value={pasted}
								onChange={(event) => setPasted(event.target.value)}
								className="font-code text-meta"
								rows={6}
								spellCheck={false}
								autoCapitalize="none"
								autoCorrect="off"
								placeholder={'{ "mcpServers": { "alby": { "command": "npx", "args": ["-y", "@getalby/mcp"] } } }'}
								disabled={busy}
							/>
							<FieldDescription>
								One server, as Claude Desktop or Cursor write it under “mcpServers”. It fills the fields below.
							</FieldDescription>
						</Field>
						<Button type="button" variant="outline" className="mt-3" onClick={fill} disabled={busy || !pasted.trim()}>
							Fill in
						</Button>
					</details>
					<FieldGroup>
						<Field>
							<FieldLabel htmlFor={`${id}-command`}>Command</FieldLabel>
							<Input
								id={`${id}-command`}
								required
								maxLength={20_000}
								value={line}
								onChange={(event) => setLine(event.target.value)}
								className="font-code"
								autoCapitalize="none"
								autoCorrect="off"
								spellCheck={false}
								placeholder="npx -y @getalby/mcp"
								disabled={busy}
							/>
							<FieldDescription>
								The command and its arguments, as you’d type them in a terminal. A key or password goes in Environment,
								written here as <code>{"${NAME}"}</code>.
							</FieldDescription>
						</Field>
						<FieldSet>
							<FieldLegend variant="label">Environment</FieldLegend>
							<FieldDescription>
								Variables the server reads, such as a key. A secret value (locked) is kept with banda’s credentials,
								never shown again, and hidden from what the server answers; it needs at least 8 characters. Unlock a
								value that is not secret, such as a network’s name, to keep it shown.
							</FieldDescription>
							<div className="flex flex-col gap-2">
								{env.map((each, n) => (
									<div key={each.key} className="flex min-w-0 items-center gap-2">
										<label htmlFor={`${id}-env-${each.key}`} className="sr-only">
											{`Variable ${n + 1}`}
										</label>
										<Input
											id={`${id}-env-${each.key}`}
											value={each.name}
											onChange={(event) => setRow(each.key, { name: event.target.value })}
											className="min-w-0 flex-1 font-code"
											placeholder="NAME"
											maxLength={128}
											autoCapitalize="none"
											autoCorrect="off"
											spellCheck={false}
											disabled={busy}
										/>
										<label htmlFor={`${id}-value-${each.key}`} className="sr-only">
											{`Value ${n + 1}`}
										</label>
										<Input
											id={`${id}-value-${each.key}`}
											type={each.secret ? "password" : "text"}
											value={each.value}
											onChange={(event) => setRow(each.key, { value: event.target.value, typed: true })}
											className="min-w-0 flex-1"
											placeholder="Value"
											autoComplete="off"
											autoCapitalize="none"
											autoCorrect="off"
											spellCheck={false}
											disabled={busy}
										/>
										<Toggle
											variant="outline"
											pressed={each.secret}
											onPressedChange={(secret) => setRow(each.key, { secret })}
											aria-label={`Value ${n + 1} is secret`}
											title={each.secret ? "Secret: kept with your credentials" : "Not secret: shown"}
											disabled={busy}
										>
											{each.secret ? <LockIcon /> : <LockOpenIcon />}
										</Toggle>
										<Button
											type="button"
											variant="ghost"
											size="icon"
											aria-label={`Remove variable ${n + 1}`}
											onClick={() =>
												setEnv((old) => {
													const left = old.filter((other) => other.key !== each.key);
													return left.length === 0 ? [row()] : left;
												})
											}
											disabled={busy}
										>
											<XIcon />
										</Button>
									</div>
								))}
							</div>
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="self-start"
								onClick={() => setEnv((old) => [...old, row()])}
								disabled={busy || env.length >= 50}
							>
								<PlusIcon data-icon="inline-start" />
								Add variable
							</Button>
						</FieldSet>
						{name}
					</FieldGroup>
					<p className="text-ui text-ink-2">
						It runs on this computer with your access, as you would run it yourself. You’ll see all of it before it
						runs.
					</p>
					<Button type="submit" disabled={busy || !line.trim()} className="self-start">
						Review
					</Button>
				</form>
			)}
			{problem ? (
				<p role="alert" className="break-words text-ui text-danger">
					{problem}
				</p>
			) : null}
		</div>
	);
}

/**
 * A server run by its command, as the owner reads it before it first runs (`before`) and in its details after: that it
 * runs on this computer with their access, all of what runs, one word to a line and none cut short, and the names of
 * its variables with the values that are not secret. A secret's value is shown only before it first runs, and only
 * one the owner did not type (`pasted`): whoever wrote the configuration chose it, so the owner reads it; one they
 * typed they know, and it stays hidden. After, a secret's value never shows.
 */
export function LocalCommandNote({
	local,
	before = false,
	pasted = {},
}: {
	local: {
		readonly argv: readonly string[];
		readonly env: readonly string[];
		readonly shown?: { readonly [name: string]: string } | undefined;
	};
	/** Read before it first runs, when the owner decides whether it does. */
	before?: boolean;
	/** Before it first runs: the secrets that came from a paste, by name, shown as they will be given. */
	pasted?: { readonly [name: string]: string };
}) {
	const [command = "", ...args] = local.argv;
	return (
		<div className="flex min-w-0 flex-col gap-3 rounded-field border border-line-soft p-3" data-local-command>
			<p className="text-ui font-medium">Runs on this computer, with your access.</p>
			{before ? (
				<p className="text-ui text-ink-2">
					It can read and change what you can, outside the box your agents work in. banda starts it now to check it, and
					again whenever an agent uses one of its tools.
				</p>
			) : null}
			{fetchesPackage(command, args) ? (
				<p className="text-ui text-ink-2" data-fetches-package>
					{`${command} downloads the package and runs it, each time it starts: what runs is what the package is then.`}
				</p>
			) : null}
			<ol
				className="flex min-w-0 flex-col rounded-field bg-paper-2 px-2 py-1 font-code text-meta"
				aria-label="What runs, word by word"
			>
				{local.argv.map((word, n) => (
					<li
						// biome-ignore lint/suspicious/noArrayIndexKey: the words are in order, and the same word may repeat
						key={n}
						className={`whitespace-pre-wrap break-all ${n === 0 ? "font-medium" : "pl-4 text-ink-2"}`}
					>
						{word === "" ? "''" : word}
					</li>
				))}
			</ol>
			{local.env.length === 0 ? null : (
				<div className="flex min-w-0 flex-col gap-1.5">
					<span className="text-meta text-ink-2">Given</span>
					<ul className="flex min-w-0 flex-col gap-1">
						{local.env.map((name) => (
							<li key={name} className="flex min-w-0 flex-wrap items-center gap-1.5">
								<Badge variant="outline" className="font-code">
									{name}
								</Badge>
								{local.shown?.[name] !== undefined ? (
									<code className="min-w-0 break-all font-code text-meta">{local.shown[name]}</code>
								) : before && pasted[name] !== undefined ? (
									<>
										<code className="min-w-0 whitespace-pre-wrap break-all font-code text-meta" data-pasted-secret>
											{pasted[name]}
										</code>
										<span className="text-meta text-ink-2">secret, as pasted: hidden once it runs</span>
									</>
								) : (
									<span className="text-meta text-ink-2">secret, hidden</span>
								)}
							</li>
						))}
					</ul>
				</div>
			)}
		</div>
	);
}

export function McpAgents({
	agents,
	selected,
	onSwitch,
	disabled,
	plain = false,
}: {
	agents: readonly (Who & { id: string })[];
	selected: readonly string[];
	onSwitch: (agent: string, on: boolean) => void;
	disabled: boolean;
	/** Inside a section that already says who can use it: the switches alone. */
	plain?: boolean;
}) {
	const id = useId();
	const switches = (
		<FieldGroup>
			{agents.map((agent) => (
				<Field key={agent.id} orientation="horizontal">
					<Face face={agent.face} name={agent.name} size="message" />
					<FieldLabel htmlFor={`${id}-${agent.id}`}>{agent.name}</FieldLabel>
					<Switch
						id={`${id}-${agent.id}`}
						checked={selected.includes(agent.id)}
						onCheckedChange={(on) => onSwitch(agent.id, on)}
						disabled={disabled}
					/>
				</Field>
			))}
		</FieldGroup>
	);
	if (plain) return switches;
	return (
		<FieldSet>
			<FieldLegend variant="label">Who can use it?</FieldLegend>
			<FieldDescription>Only the agents you pick can use it.</FieldDescription>
			{switches}
		</FieldSet>
	);
}
