import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { folds, looksLong, READ_MORE_REM, ReadMore } from "./ReadMore.tsx";

describe("folds", () => {
	it("folds only content taller than the fold, at the root's font size", () => {
		expect(folds(192, READ_MORE_REM, 16)).toBe(false);
		expect(folds(193, READ_MORE_REM, 16)).toBe(false); // a pixel of rounding never folds
		expect(folds(194, READ_MORE_REM, 16)).toBe(true);
		// a larger root font (the owner's setting) makes the fold taller in px, never fewer lines
		expect(folds(194, READ_MORE_REM, 20)).toBe(false);
	});
});

describe("looksLong", () => {
	it("guesses by lines or by characters", () => {
		expect(looksLong("one\ntwo\nthree", 3, 240)).toBe(false);
		expect(looksLong("one\ntwo\nthree\nfour", 3, 240)).toBe(true);
		expect(looksLong("a".repeat(241), 3, 240)).toBe(true);
	});
});

describe("ReadMore", () => {
	const render = (long: boolean) =>
		renderToStaticMarkup(createElement(ReadMore, { long, rem: 6 }, createElement("p", null, "The whole text.")));

	it("folds a long text behind Read more, collapsed and pointing at what it controls", () => {
		const html = render(true);
		expect(html).toContain('data-read-more="folded"');
		expect(html).toContain("max-height:6rem");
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
		expect(html).toContain('data-read-more=""');
		expect(html).toContain("The whole text.");
	});
});
