/**
 * The composer sends a message only when there is one, and only once while it is on its way; picking a skill or an
 * agent writes its name in place of the word being typed, keeps the rest of the text, and puts the caret after it.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { applyMention, insertSkill, oneAtATime, sendable, skillChoices } from "./composer.ts";

const blank = fc.string({ unit: fc.constantFrom(" ", "\n", "\t"), maxLength: 4 });
const word = fc.string({ unit: fc.constantFrom(..."abc-1"), minLength: 1, maxLength: 6 });
const prose = fc
	.array(fc.oneof(word, fc.constantFrom(" ", "\n", "x y")), { maxLength: 4 })
	.map((parts) => parts.join(""));

describe("sending", () => {
	it("is on exactly when there are words that are not all blanks, or a file", () => {
		fc.assert(
			fc.property(fc.oneof(blank, prose), fc.nat(3), (text, files) => {
				expect(sendable(text, files)).toBe(text.trim() !== "" || files > 0);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("lets one send go at a time: a second submit before the first settles is refused", () => {
		fc.assert(
			fc.property(fc.array(fc.constantFrom("start", "done"), { maxLength: 20 }), (steps) => {
				const gate = oneAtATime();
				let busy = false;
				for (const step of steps)
					if (step === "start") {
						expect(gate.start()).toBe(!busy);
						busy = true;
					} else {
						gate.done();
						busy = false;
					}
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});

describe("picking from the composer's list", () => {
	it("writes /name in place of the /word at the caret, keeps the rest, and puts the caret after it", () => {
		fc.assert(
			fc.property(
				prose,
				fc.string({ unit: fc.constantFrom(..."ab-1"), maxLength: 4 }),
				word,
				prose,
				word,
				(head, typed, tail, rest, name) => {
					const before = head === "" || /\s$/.test(head) ? head : `${head} `;
					const after = ` ${rest}`;
					const text = `${before}/${typed}${tail}${after}`;
					const picked = insertSkill(text, before.length + 1 + typed.length, name);
					expect(picked).toEqual({ text: `${before}/${name} ${rest}`, caret: before.length + name.length + 2 });
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("writes @Name in place of the @word before the caret, keeps what follows, and puts the caret after it", () => {
		fc.assert(
			fc.property(prose, word, prose, fc.constantFrom("Ana", "Bo Lu", "Mara"), (head, typed, rest, name) => {
				const before = head === "" || /\s$/.test(head) ? head : `${head} `;
				const text = `${before}@${typed} ${rest}`;
				const picked = applyMention(text, before.length + 1 + typed.length, name);
				expect(picked).toEqual({ text: `${before}@${name} ${rest}`, caret: before.length + name.length + 2 });
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("does nothing where no /word or @word is being typed", () => {
		expect(insertSkill("no slash here", 5, "brief")).toBeUndefined();
		expect(applyMention("no at here", 5, "Ana")).toBeUndefined();
	});

	it("offers every skill whose name holds the query, the ones it starts first, then by name", () => {
		fc.assert(
			fc.property(
				fc.uniqueArray(word, { maxLength: 8 }),
				fc.string({ unit: fc.constantFrom(..."abc"), maxLength: 2 }),
				(names, query) => {
					const shown = skillChoices(
						names.map((name) => ({ name })),
						query,
					).map((skill) => skill.name);
					expect([...shown].sort()).toEqual(names.filter((name) => name.includes(query)).sort());
					const starts = shown.map((name) => name.startsWith(query));
					expect(starts).toEqual([...starts].sort((a, b) => Number(b) - Number(a)));
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});
});
