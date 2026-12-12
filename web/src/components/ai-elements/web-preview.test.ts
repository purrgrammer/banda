import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { WebPreviewBody } from "./web-preview.tsx";

// A page's frame is sandboxed by its attribute only where no service worker answers it (the phone's shell), since
// Chrome skips the worker for such a frame; there the attribute holds for whatever the page navigates its frame to.
it("frames a page sandboxed by its attribute only where asked, and a document always", () => {
	const frame = (props: Parameters<typeof WebPreviewBody>[0]) =>
		renderToStaticMarkup(createElement(WebPreviewBody, props));
	expect(frame({ page: "/page/a/1" })).not.toContain("sandbox");
	expect(frame({ page: "/page/a/1", sandboxed: true })).toContain('sandbox="allow-scripts"');
	expect(frame({ page: "/page/a/1", sandboxed: true })).toContain('src="/page/a/1"');
	expect(frame({ document: "<p>a</p>" })).toContain('sandbox="allow-scripts"');
});
