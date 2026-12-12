import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ConnectionIcon } from "./ConnectionIcon.tsx";

// Brave Search is known by Brave's own mark, as Gmail and Slack are by theirs: the file banda ships, never a
// stand-in glyph and never an address on Brave's servers.
it("draws Brave Search with the mark banda ships", () => {
	const drawn = renderToStaticMarkup(
		createElement(ConnectionIcon, { connection: "brave", url: "https://api.search.brave.com/res/v1/web/search" }),
	);
	expect(drawn).toContain('src="/connections/brave.svg"');
	expect(drawn).not.toContain("api.search.brave.com");
});
