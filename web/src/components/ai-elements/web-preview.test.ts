import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { WebPreviewBody } from "./web-preview.tsx";

afterEach(() => vi.unstubAllGlobals());

const frame = (props: Parameters<typeof WebPreviewBody>[0]) =>
	renderToStaticMarkup(createElement(WebPreviewBody, props));

// A page's frame is sandboxed by its attribute only where no service worker answers it (the phone's shell), since
// Chrome skips the worker for such a frame; there the attribute holds for whatever the page navigates its frame to.
it("frames a page sandboxed by its attribute only in the phone's shell, and a document always", () => {
	expect(frame({ page: "/page/a/1" })).not.toContain("sandbox");
	expect(frame({ document: "<p>a</p>" })).toContain('sandbox="allow-scripts"');
	vi.stubGlobal("Capacitor", { isNativePlatform: () => true, Plugins: { Banda: {} } });
	const shell = frame({ page: "/page/a/1" });
	// the attribute is set before the frame has anywhere to load, and never with the app's origin
	expect(shell).toMatch(/ sandbox="allow-scripts" [^>]*src="\/page\/a\/1"/);
	expect(shell).not.toContain("allow-same-origin");
});
