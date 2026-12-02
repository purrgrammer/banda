/** When a text folds behind Read more: only when more than a line and a half would hide, so a button never reveals a line. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { folds, looksLong } from "./ReadMore.tsx";

describe("folds", () => {
	it("folds exactly when more than a line and a half runs past the fold", () => {
		fc.assert(
			fc.property(
				fc.integer({ min: 1, max: 20 }),
				fc.double({ min: 8, max: 40, noNaN: true }),
				fc.double({ min: 0, max: 2000, noNaN: true }),
				(lines, line, height) => {
					expect(folds(height, lines, line)).toBe(height > (lines + 1.5) * line + 1);
					// a line over the fold never folds
					expect(folds((lines + 1) * line, lines, line)).toBe(false);
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});
});

describe("looksLong", () => {
	it("guesses long by more lines than the fold and a half, or more characters than the limit", () => {
		fc.assert(
			fc.property(
				fc.array(fc.string({ maxLength: 20 }), { minLength: 1, maxLength: 12 }),
				fc.integer({ min: 1, max: 8 }),
				fc.integer({ min: 1, max: 200 }),
				(rows, lines, characters) => {
					const text = rows.join("\n");
					expect(looksLong(text, lines, characters)).toBe(rows.length > lines + 1.5 || text.length > characters);
					if (rows.length === lines + 1 && text.length <= characters)
						expect(looksLong(text, lines, characters)).toBe(false);
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});
});
