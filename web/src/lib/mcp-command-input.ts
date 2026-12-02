/**
 * A command-run MCP server as the owner's form holds it, made into what the daemon is sent: the command, its arguments,
 * its environment (secret unless the owner says not), and the secrets the review shows because a paste, not the owner,
 * gave them. Pure: no DOM, so it is unit-tested.
 */
import { splitCommandLine } from "../../../src/core/mcp-command.ts";
import type { LocalMcpInput } from "../../../src/core/mcp-config.ts";

/**
 * One variable of a command's environment, as the form holds it: a secret unless the owner says it is not. `typed` says
 * the owner typed its value: a value that came from a paste is shown at review, secret or not, since whoever wrote the
 * configuration chose it.
 */
export type EnvRow = {
	readonly key: number;
	readonly name: string;
	readonly value: string;
	readonly secret: boolean;
	readonly typed: boolean;
};

/** What the form says, as the daemon will be sent it, or why it cannot be sent. */
export function commandInput(line: string, env: readonly EnvRow[], service: string): LocalMcpInput | string {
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
}

/** The secrets the owner did not type, by name: shown at review, as they came. A typed secret never is. */
export const pastedSecrets = (env: readonly EnvRow[]): { readonly [name: string]: string } =>
	Object.fromEntries(
		env
			.filter((each) => each.secret && !each.typed && each.name.trim() !== "")
			.map((each) => [each.name.trim(), each.value]),
	);
