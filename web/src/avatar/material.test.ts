/** A material's image is copied from inside its own edge, so a turned face never blends with the one drawn beside it. */
import fc from "fast-check";
import type { CanvasMaterial, MaterialImage } from "open-bot-avatar/dom";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { loadMaterial, withoutSeam } from "./material.ts";

const drawing = (image: MaterialImage | null): CanvasMaterial => ({ id: "fur", margin: 3, render: () => image });
const render = (material: CanvasMaterial) =>
	material.render(...([] as unknown as Parameters<CanvasMaterial["render"]>));

describe("a finish", () => {
	it("is one material for every face that asks for it, together or later", async () => {
		const together = await Promise.all([loadMaterial("fluffy"), loadMaterial("fluffy")]);
		expect(together[0]).toBe(together[1]);
		expect(await loadMaterial("fluffy")).toBe(together[0]);
	});
});

describe("a material without its seam", () => {
	it("leaves a pixel of the image's own around what is copied, and moves no pixel that stays", () => {
		fc.assert(
			fc.property(
				fc.integer({ min: 32, max: 1024 }),
				fc.nat(1000),
				fc.double({ min: 20, max: 60, noNaN: true }),
				(size, y, radius) => {
					const image = { canvas: {} as HTMLCanvasElement, x: 0, y, size, cx: 50, cy: 48, radius };
					const inner = render(withoutSeam(drawing(image)));
					if (inner === null) throw new Error("no image");
					expect([inner.x, inner.y, inner.x + inner.size, inner.y + inner.size]).toEqual([
						1,
						y + 1,
						size - 1,
						y + size - 1,
					]);
					// where the painter puts the first pixel kept, and how large each is, as before
					const pixel = (2 * radius) / size;
					expect((2 * inner.radius) / inner.size).toBeCloseTo(pixel, 9);
					expect(inner.cx - inner.radius).toBeCloseTo(50 - radius + pixel, 9);
				},
			),
			{ numRuns: pbtRuns(50) },
		);
	});

	it("stays the same finish, and still says when it cannot draw", () => {
		const material = withoutSeam(drawing(null));
		expect(material).toMatchObject({ id: "fur", margin: 3 });
		expect(render(material)).toBeNull();
	});
});
