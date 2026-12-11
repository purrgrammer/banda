/** A face on glass keeps its own hue, deepened, so its colour still says which agent it is; a grey stays grey. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { glassColor } from "./glass.ts";

const hsv = (hex: string) => {
	const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
	const most = Math.max(r, g, b);
	const spread = most - Math.min(r, g, b);
	const hue =
		spread === 0
			? 0
			: (60 * (most === r ? ((g - b) / spread + 6) % 6 : most === g ? (b - r) / spread + 2 : (r - g) / spread + 4)) %
				360;
	return { hue, saturation: most === 0 ? 0 : spread / most, value: most };
};

const colour = fc
	.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }))
	.map(([r, g, b]) => `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`);

describe("a face's colour on glass", () => {
	it("keeps the hue, deepens it to saturation 0.95 and value 0.9, and leaves a grey grey", () => {
		fc.assert(
			fc.property(colour, (hex) => {
				const out = glassColor(hex);
				expect(out).toMatch(/^#[0-9a-f]{6}$/);
				const before = hsv(hex);
				if (before.saturation < 0.05) {
					expect(out).toBe(hex.toLowerCase());
					return;
				}
				const after = hsv(out);
				// 8-bit rounding moves the hue a little, most where the colour is darkest
				const turn = Math.min(Math.abs(after.hue - before.hue), 360 - Math.abs(after.hue - before.hue));
				expect(turn).toBeLessThan(2.5);
				expect(after.saturation).toBeCloseTo(0.95, 1);
				expect(after.value).toBeCloseTo(0.9, 1);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("gives banda's palette colours that are plainly coloured", () => {
		for (const hex of ["#8a9cc7", "#e48c54", "#56a875", "#8b85d0", "#d4ae47", "#66a8a3", "#c9707b"])
			expect(hsv(glassColor(hex)).saturation).toBeGreaterThan(0.9);
	});
});
