/**
 * A command-run server's form, as the daemon is sent it: what the owner wrote runs, a variable named twice is refused
 * (the review would show one value that does not run), and a secret the owner typed is never shown back.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { commandLineOf } from "../../../src/core/mcp-command.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { commandInput, type EnvRow, pastedSecrets } from "./mcp-command-input.ts";

const word = fc.string({ minLength: 1, maxLength: 12 }).filter((text) => text.trim() !== "" && !text.includes("\0"));
const name = fc.constantFrom("TOKEN", "API_KEY", "HOME_DIR", "MODE", " TOKEN ");
const row = fc.record({
	key: fc.nat(),
	name,
	value: fc.string({ maxLength: 8 }),
	secret: fc.boolean(),
	typed: fc.boolean(),
});

describe("a command-run server's form", () => {
	it("sends the command and arguments as written, each variable once, and shows only the ones not secret", () => {
		fc.assert(
			fc.property(
				word,
				fc.array(word, { maxLength: 4 }),
				fc.uniqueArray(row, { selector: (each) => each.name.trim(), maxLength: 4 }),
				fc.string({ maxLength: 6 }),
				(command, args, env, service) => {
					const input = commandInput(commandLineOf(command, args), env, service);
					if (typeof input === "string") throw new Error(input);
					expect(input.command).toBe(command);
					expect(input.args).toEqual(args);
					expect(Object.keys(input.env ?? {}).sort()).toEqual(env.map((each) => each.name.trim()).sort());
					expect([...(input.shown ?? [])].sort()).toEqual(
						env
							.filter((each) => !each.secret)
							.map((each) => each.name.trim())
							.sort(),
					);
					expect(input.service).toBe(service.trim() || undefined);
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("refuses a variable given twice, however it is spaced", () => {
		fc.assert(
			fc.property(word, row, row, (command, one, other) => {
				const env: EnvRow[] = [one, { ...other, name: ` ${one.name.trim()}  ` }];
				expect(commandInput(commandLineOf(command, []), env, "")).toBe(
					`${one.name.trim()} is given twice: keep one value for it, and remove the other.`,
				);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("never shows back a secret the owner typed, nor one not secret; shows each pasted secret as it came", () => {
		fc.assert(
			fc.property(fc.array(row, { maxLength: 6 }), (env) => {
				const shown = pastedSecrets(env);
				for (const each of env) {
					const key = each.name.trim();
					const pasted = env.filter((other) => other.name.trim() === key && other.secret && !other.typed);
					if (pasted.length === 0) expect(Object.hasOwn(shown, key)).toBe(false);
					else expect(shown[key]).toBe(pasted.at(-1)?.value);
				}
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
