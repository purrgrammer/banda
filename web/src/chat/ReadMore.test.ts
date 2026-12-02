import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { foldHeight, folds, looksLong, ReadMore } from "./ReadMore.tsx";

describe("folds", () => {
	it("folds only when more than a line and a half runs past the fold", () => {
		// 8 lines of 22.4px: the fold at 179.2px, folding only past 179.2 + 33.6 + 1 = 213.8
		expect(folds(179.2 * 1.1, 8, 22.4)).toBe(false); // one line over: shown whole, no button for a line
		expect(folds(213.7, 8, 22.4)).toBe(false);
		expect(folds(214, 8, 22.4)).toBe(true);
	});
});

describe("foldHeight", () => {
	it("counts a fold in lines of the type's line-height token", () => {
		expect(foldHeight(6, "body")).toBe("calc(6 * var(--text-body--line-height))");
		expect(foldHeight(3, "ui")).toBe("calc(3 * var(--text-ui--line-height))");
	});
});

describe("looksLong", () => {
	it("guesses by lines or by characters", () => {
		expect(looksLong("one\ntwo\nthree\nfour", 3, 240)).toBe(false); // a line over is shown whole
		expect(looksLong("one\ntwo\nthree\nfour\nfive", 3, 240)).toBe(true);
		expect(looksLong("a".repeat(241), 3, 240)).toBe(true);
	});
});

describe("ReadMore", () => {
	const render = (long: boolean) =>
		renderToStaticMarkup(createElement(ReadMore, { long, lines: 6 }, createElement("p", null, "The whole text.")));

	it("folds a long text behind Read more, collapsed and pointing at what it controls", () => {
		const html = render(true);
		expect(html).toContain('data-read-more="folded"');
		expect(html).toContain("max-height:calc(6 * var(--text-body--line-height))");
		expect(html).toContain("Read more");
		expect(html).toContain('aria-expanded="false"');
		const controls = html.match(/aria-controls="([^"]+)"/)?.[1];
		expect(controls).toBeDefined();
		expect(html).toContain(`id="${controls}"`);
		// folded, never cut: every word is in the page
		expect(html).toContain("The whole text.");
	});

	it("shows a short text with no button and no fade", () => {
		const html = render(false);
		expect(html).not.toContain("Read more");
		expect(html).not.toContain("mask-image");
		expect(html).not.toContain("max-height"); // nothing clips a text that is shown whole
		expect(html).toContain('data-read-more=""');
		expect(html).toContain("The whole text.");
	});
});
