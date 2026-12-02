/** The face editor's choices: a generated shape stays offered, and custom colours never repeat or shadow the palette. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { COLORS, customColors, SHAPES, shapeChoices } from "./choices.ts";

const hex = fc
	.string({ unit: fc.constantFrom(..."0123456789abcdef"), minLength: 6, maxLength: 6 })
	.map((digits) => `#${digits}`);
const color = fc.oneof(hex, fc.constantFrom(...COLORS.map((one) => one.value)));

describe("the face editor's choices", () => {
	it("offers a shape that is none of the gallery's first, as the current one, and a gallery shape as it is", () => {
		const [first] = SHAPES;
		if (first === undefined) throw new Error("no gallery shapes");
		const generated = { ...first.definition, name: "A unique accepted shape" };
		expect(shapeChoices(generated, SHAPES).map((one) => one.name)).toEqual([
			"Current shape",
			...SHAPES.map((one) => one.name),
		]);
		for (const shape of SHAPES) expect(shapeChoices(shape.definition, SHAPES)).toEqual(SHAPES);
	});

	it("keeps custom colours once each, in order, never one of the palette", () => {
		fc.assert(
			fc.property(color, fc.array(color, { maxLength: 8 }), (initial, added) => {
				const kept = customColors(initial, added);
				expect(new Set(kept).size).toBe(kept.length);
				expect(kept.some((one) => COLORS.some((item) => item.value === one))).toBe(false);
				const expected = [...new Set([initial, ...added])].filter((one) => !COLORS.some((item) => item.value === one));
				expect(kept).toEqual(expected);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});
});
